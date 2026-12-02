import base64
import hashlib
import hmac
import json
import os
import secrets
import time
from collections import defaultdict, deque
from http.cookies import SimpleCookie
from typing import Optional
from urllib.parse import quote

from fastapi import Request, Response

SESSION_COOKIE_NAME = "smartoil_session"
DEFAULT_SESSION_TTL = 60 * 60 * 12        # 12 jam
REMEMBER_SESSION_TTL = 60 * 60 * 24 * 7   # 7 hari

# Batas percobaan login gagal per IP (anti brute-force sederhana)
RATE_LIMIT_MAX_ATTEMPTS = 8
RATE_LIMIT_WINDOW_SEC = 300
_failed_attempts: dict[str, deque[float]] = defaultdict(deque)


def get_auth_credentials() -> tuple[str, str]:
    user = os.getenv("DASHBOARD_USER", "").strip()
    pwd = os.getenv("DASHBOARD_PASS", "").strip()
    return user, pwd


def is_auth_enabled() -> bool:
    user, pwd = get_auth_credentials()
    return bool(user and pwd)


def _get_signing_key() -> bytes:
    custom_secret = os.getenv("SESSION_SECRET", "").strip()
    if custom_secret:
        return hashlib.sha256(custom_secret.encode("utf-8")).digest()
    user, pwd = get_auth_credentials()
    seed = f"smartoil-session-v1:{user}:{pwd}"
    return hashlib.sha256(seed.encode("utf-8")).digest()


def _b64url_encode(data: bytes) -> str:
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def _b64url_decode(text: str) -> bytes:
    padding = "=" * (-len(text) % 4)
    return base64.urlsafe_b64decode((text + padding).encode("ascii"))


def verify_credentials(username: str, password: str) -> bool:
    expected_user, expected_pwd = get_auth_credentials()
    if not expected_user or not expected_pwd:
        return True
    return secrets.compare_digest(username.strip(), expected_user) and secrets.compare_digest(
        password, expected_pwd
    )


def create_session_token(username: str, remember: bool = False) -> tuple[str, int]:
    ttl = REMEMBER_SESSION_TTL if remember else DEFAULT_SESSION_TTL
    payload = {
        "u": username,
        "exp": int(time.time()) + ttl,
        "n": secrets.token_hex(8),
    }
    raw_payload = json.dumps(payload, separators=(",", ":")).encode("utf-8")
    encoded_payload = _b64url_encode(raw_payload)
    sig = hmac.new(_get_signing_key(), encoded_payload.encode("ascii"), hashlib.sha256).digest()
    encoded_sig = _b64url_encode(sig)
    return f"{encoded_payload}.{encoded_sig}", ttl


def verify_session_token(token: Optional[str]) -> Optional[dict]:
    if not token or "." not in token:
        return None
    try:
        encoded_payload, encoded_sig = token.split(".", 1)
        expected_sig = hmac.new(
            _get_signing_key(), encoded_payload.encode("ascii"), hashlib.sha256
        ).digest()
        provided_sig = _b64url_decode(encoded_sig)
        if not hmac.compare_digest(provided_sig, expected_sig):
            return None

        payload = json.loads(_b64url_decode(encoded_payload).decode("utf-8"))
        if int(payload.get("exp", 0)) < int(time.time()):
            return None

        expected_user, _ = get_auth_credentials()
        if expected_user and not secrets.compare_digest(str(payload.get("u", "")), expected_user):
            return None
        return payload
    except Exception:
        return None


def extract_session_from_headers(headers) -> Optional[dict]:
    cookie_header = None
    for k, v in headers:
        if k.lower() == b"cookie":
            cookie_header = v.decode("latin1")
            break
    if not cookie_header:
        return None

    jar = SimpleCookie()
    try:
        jar.load(cookie_header)
    except Exception:
        return None

    morsel = jar.get(SESSION_COOKIE_NAME)
    if not morsel:
        return None
    return verify_session_token(morsel.value)


def get_client_ip(request: Request) -> str:
    forwarded = request.headers.get("x-forwarded-for", "")
    if forwarded:
        return forwarded.split(",")[0].strip()
    return request.client.host if request.client else "unknown"


def is_rate_limited(ip: str) -> tuple[bool, int]:
    now = time.time()
    bucket = _failed_attempts[ip]
    while bucket and (now - bucket[0]) > RATE_LIMIT_WINDOW_SEC:
        bucket.popleft()
    if len(bucket) >= RATE_LIMIT_MAX_ATTEMPTS:
        retry_after = max(1, int(RATE_LIMIT_WINDOW_SEC - (now - bucket[0])))
        return True, retry_after
    return False, 0


def record_failed_login(ip: str) -> None:
    _failed_attempts[ip].append(time.time())


def clear_failed_logins(ip: str) -> None:
    _failed_attempts.pop(ip, None)


def is_https_request(request: Request) -> bool:
    proto = request.headers.get("x-forwarded-proto", "").lower()
    return proto == "https" or request.url.scheme == "https"


def set_session_cookie(response: Response, request: Request, token: str, ttl: int) -> None:
    response.set_cookie(
        key=SESSION_COOKIE_NAME,
        value=token,
        max_age=ttl,
        httponly=True,
        samesite="lax",
        secure=is_https_request(request),
        path="/",
    )


def clear_session_cookie(response: Response, request: Request) -> None:
    response.delete_cookie(
        key=SESSION_COOKIE_NAME,
        path="/",
        httponly=True,
        samesite="lax",
        secure=is_https_request(request),
    )


def sanitize_next_url(next_url: Optional[str]) -> str:
    if not next_url:
        return "/dashboard"
    if next_url.startswith("/") and not next_url.startswith("//") and not next_url.startswith("/\\"):
        return next_url
    return "/dashboard"


class SessionAuthMiddleware:
    """Proteksi berbasis Signed Session Cookie untuk dashboard, API, dan WebSocket."""

    PUBLIC_EXACT_PATHS = {
        "/",
        "/login",
        "/logout",
        "/health",
        "/api/auth/login",
        "/api/auth/logout",
        "/api/auth/me",
    }

    def __init__(self, app):
        self.app = app

    def _is_public_path(self, path: str) -> bool:
        if path in self.PUBLIC_EXACT_PATHS:
            return True
        if path.startswith("/static/"):
            # Blokir akses langsung ke file HTML dashboard via /static/index.html
            if path.lower().rstrip("/") == "/static/index.html":
                return False
            return True
        return False

    async def __call__(self, scope, receive, send):
        scope_type = scope["type"]
        if scope_type not in ("http", "websocket"):
            await self.app(scope, receive, send)
            return

        if not is_auth_enabled():
            await self.app(scope, receive, send)
            return

        path = scope.get("path", "")
        if self._is_public_path(path):
            await self.app(scope, receive, send)
            return

        session = extract_session_from_headers(scope.get("headers", []))
        if session is not None:
            await self.app(scope, receive, send)
            return

        if scope_type == "websocket":
            await send({"type": "websocket.close", "code": 1008})
            return

        # Untuk request API, kembalikan JSON 401 seragam
        if path.startswith("/api/"):
            body = (
                b'{"code":"HTTP_401","message":"Sesi tidak valid atau telah berakhir. '
                b'Silakan login kembali.","details":null}'
            )
            await send(
                {
                    "type": "http.response.start",
                    "status": 401,
                    "headers": [(b"content-type", b"application/json")],
                }
            )
            await send({"type": "http.response.body", "body": body})
            return

        # Untuk request halaman HTML (seperti /dashboard), redirect ke /login
        next_param = quote(path or "/dashboard", safe="/")
        location = f"/login?next={next_param}".encode("ascii")
        await send(
            {
                "type": "http.response.start",
                "status": 302,
                "headers": [(b"location", location)],
            }
        )
        await send({"type": "http.response.body", "body": b""})