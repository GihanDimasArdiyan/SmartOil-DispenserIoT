import asyncio
import csv
import io
import logging
import os
from contextlib import asynccontextmanager
from pathlib import Path
from typing import Any, Optional

from fastapi import FastAPI, HTTPException, Query, Request, Response, WebSocket, WebSocketDisconnect
from fastapi.exceptions import RequestValidationError
from fastapi.responses import FileResponse, JSONResponse, RedirectResponse, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field

from .auth import (
    SessionAuthMiddleware,
    clear_failed_logins,
    clear_session_cookie,
    create_session_token,
    extract_session_from_headers,
    get_client_ip,
    is_auth_enabled,
    is_rate_limited,
    record_failed_login,
    sanitize_next_url,
    set_session_cookie,
    verify_credentials,
)
from .database import fetch_events, fetch_sessions, fetch_summary, init_db
from .mqtt_worker import MqttBridge

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s [%(levelname)s] %(name)s: %(message)s",
)

# Deteksi path frontend otomatis (kompatibel dengan Railway, Docker lokal, & run lokal)
BASE_DIR = Path(__file__).resolve().parent.parent
FRONTEND_DIR = (
    Path(os.environ["FRONTEND_DIR"])
    if os.getenv("FRONTEND_DIR")
    else (
        BASE_DIR / "frontend"
        if (BASE_DIR / "frontend").exists()
        else BASE_DIR.parent / "frontend"
    )
)


class ConnectionManager:
    def __init__(self) -> None:
        self.clients: set[WebSocket] = set()

    async def connect(self, ws: WebSocket) -> None:
        await ws.accept()
        self.clients.add(ws)

    def disconnect(self, ws: WebSocket) -> None:
        self.clients.discard(ws)

    async def broadcast(self, message: dict[str, Any]) -> None:
        dead: list[WebSocket] = []
        for ws in list(self.clients):
            try:
                await ws.send_json(message)
            except Exception:
                dead.append(ws)
        for ws in dead:
            self.disconnect(ws)


ws_manager = ConnectionManager()
mqtt_bridge = MqttBridge()


@asynccontextmanager
async def lifespan(app: FastAPI):
    init_db()
    loop = asyncio.get_running_loop()
    mqtt_bridge.start(loop, ws_manager.broadcast)
    yield
    mqtt_bridge.stop()


app = FastAPI(title="Smart Oil Dispenser API", version="1.1.0", lifespan=lifespan)
app.add_middleware(SessionAuthMiddleware)


# ================= FORMAT ERROR SERAGAM =================
@app.exception_handler(HTTPException)
async def http_exception_handler(request: Request, exc: HTTPException):
    return JSONResponse(
        status_code=exc.status_code,
        content={"code": f"HTTP_{exc.status_code}", "message": str(exc.detail), "details": None},
    )


@app.exception_handler(RequestValidationError)
async def validation_exception_handler(request: Request, exc: RequestValidationError):
    return JSONResponse(
        status_code=422,
        content={"code": "VALIDATION_ERROR", "message": "Input tidak valid.", "details": exc.errors()},
    )


# ================= SKEMA REQUEST =================
class LoginRequest(BaseModel):
    username: str = Field(..., min_length=1, max_length=64)
    password: str = Field(..., min_length=1, max_length=128)
    remember: bool = False
    next: Optional[str] = None


class StartCommand(BaseModel):
    target: int = Field(..., ge=1, le=5000)


class TargetCommand(BaseModel):
    value: int = Field(..., ge=0, le=5000)


class CalibrateActualCommand(BaseModel):
    actual_ml: float = Field(..., gt=0, le=5000)


class ManualDebitCommand(BaseModel):
    value: float = Field(..., ge=1.0, le=200.0)


def _send_mqtt_or_503(payload: dict[str, Any]) -> dict[str, Any]:
    if not mqtt_bridge.broker_connected:
        raise HTTPException(status_code=503, detail="Broker MQTT sedang tidak terhubung.")
    if not mqtt_bridge.device_online:
        raise HTTPException(status_code=503, detail="Perangkat ESP32 sedang offline.")
    if not mqtt_bridge.publish_command(payload):
        raise HTTPException(status_code=502, detail="Gagal mengirim perintah ke broker MQTT.")
    return {"ok": True, "command": payload}


# ================= HEALTHCHECK (RAILWAY) =================
@app.get("/health")
def health_check():
    return {
        "status": "ok",
        "broker_connected": mqtt_bridge.broker_connected,
        "device_online": mqtt_bridge.device_online,
    }


# ================= ENDPOINT AUTENTIKASI =================
@app.get("/api/auth/me")
def auth_me(request: Request):
    if not is_auth_enabled():
        return {"authenticated": True, "username": "local", "auth_enabled": False}
    session = extract_session_from_headers(request.headers.raw)
    if session:
        return {"authenticated": True, "username": session.get("u", ""), "auth_enabled": True}
    return {"authenticated": False, "username": None, "auth_enabled": True}


@app.post("/api/auth/login")
def auth_login(body: LoginRequest, request: Request, response: Response):
    if not is_auth_enabled():
        return {"ok": True, "redirect": sanitize_next_url(body.next)}

    client_ip = get_client_ip(request)
    limited, retry_after = is_rate_limited(client_ip)
    if limited:
        return JSONResponse(
            status_code=429,
            content={
                "code": "RATE_LIMITED",
                "message": f"Terlalu banyak percobaan login. Coba lagi dalam {retry_after} detik.",
                "details": {"retry_after": retry_after},
            },
        )

    if not verify_credentials(body.username, body.password):
        record_failed_login(client_ip)
        return JSONResponse(
            status_code=401,
            content={
                "code": "AUTH_INVALID_CREDENTIALS",
                "message": "Username atau password salah.",
                "details": None,
            },
        )

    clear_failed_logins(client_ip)
    token, ttl = create_session_token(body.username.strip(), remember=body.remember)
    set_session_cookie(response, request, token, ttl)
    return {"ok": True, "redirect": sanitize_next_url(body.next)}


@app.post("/api/auth/logout")
def auth_logout(request: Request, response: Response):
    clear_session_cookie(response, request)
    return {"ok": True, "redirect": "/login"}


@app.get("/logout")
def logout_redirect(request: Request):
    resp = RedirectResponse(url="/login", status_code=302)
    clear_session_cookie(resp, request)
    return resp


# ================= ENDPOINT STATUS & KONTROL =================
@app.get("/api/state")
def get_state():
    return {
        "broker_connected": mqtt_bridge.broker_connected,
        "online": mqtt_bridge.device_online,
        "data": mqtt_bridge.latest_state,
    }


@app.post("/api/commands/start")
def cmd_start(body: StartCommand):
    return _send_mqtt_or_503({"cmd": "start", "target": body.target})


@app.post("/api/commands/stop")
def cmd_stop():
    if not mqtt_bridge.broker_connected:
        raise HTTPException(status_code=503, detail="Broker MQTT sedang tidak terhubung.")
    mqtt_bridge.publish_command({"cmd": "stop"})
    return {"ok": True, "command": {"cmd": "stop"}}


@app.post("/api/commands/target")
def cmd_set_target(body: TargetCommand):
    return _send_mqtt_or_503({"cmd": "set_target", "value": body.value})


@app.post("/api/commands/calibrate-actual")
def cmd_calibrate_actual(body: CalibrateActualCommand):
    return _send_mqtt_or_503({"cmd": "calibrate_actual", "actual_ml": body.actual_ml})


@app.post("/api/commands/debit")
def cmd_set_debit(body: ManualDebitCommand):
    return _send_mqtt_or_503({"cmd": "set_mlps", "value": body.value})


# ================= ENDPOINT LAPORAN & RIWAYAT =================
@app.get("/api/summary")
def get_summary():
    return fetch_summary()


@app.get("/api/sessions")
def get_sessions(
    limit: int = Query(50, ge=1, le=500),
    status: Optional[str] = Query(None),
):
    return {"items": fetch_sessions(limit=limit, status=status)}


@app.get("/api/events")
def get_events(limit: int = Query(40, ge=1, le=200)):
    return {"items": fetch_events(limit=limit)}


@app.get("/api/reports/export.csv")
def export_csv(status: Optional[str] = Query(None)):
    rows = fetch_sessions(limit=5000, status=status)
    buf = io.StringIO()
    writer = csv.writer(buf)
    writer.writerow(
        ["ID", "Waktu", "Device", "Target (mL)", "Aktual (mL)", "Durasi (ms)", "Debit (mL/s)", "Status"]
    )
    for r in rows:
        writer.writerow([
            r["id"],
            r["created_at"],
            r["device_id"],
            r["target_ml"],
            r["actual_ml"],
            r["duration_ms"],
            r["debit_mlps"],
            r["status"],
        ])
    buf.seek(0)
    return StreamingResponse(
        iter([buf.getvalue()]),
        media_type="text/csv",
        headers={"Content-Disposition": "attachment; filename=laporan-smart-oil.csv"},
    )


# ================= WEBSOCKET REAL-TIME =================
@app.websocket("/ws")
async def websocket_endpoint(ws: WebSocket):
    await ws_manager.connect(ws)
    try:
        await ws.send_json({
            "type": "state",
            "online": mqtt_bridge.device_online,
            "data": mqtt_bridge.latest_state,
        })
        while True:
            await ws.receive_text()
    except WebSocketDisconnect:
        ws_manager.disconnect(ws)


# ================= SERVE HALAMAN FRONTEND =================
if FRONTEND_DIR.exists():
    app.mount("/static", StaticFiles(directory=str(FRONTEND_DIR)), name="static")

    @app.get("/")
    def serve_landing():
        landing_file = FRONTEND_DIR / "landing.html"
        if landing_file.exists():
            return FileResponse(str(landing_file))
        return RedirectResponse(url="/dashboard", status_code=302)

    @app.get("/login")
    def serve_login(request: Request, next: Optional[str] = Query(None)):
        target = sanitize_next_url(next)
        if not is_auth_enabled():
            return RedirectResponse(url=target, status_code=302)
        if extract_session_from_headers(request.headers.raw) is not None:
            return RedirectResponse(url=target, status_code=302)
        return FileResponse(str(FRONTEND_DIR / "login.html"))

    @app.get("/dashboard")
    def serve_dashboard():
        return FileResponse(str(FRONTEND_DIR / "index.html"))