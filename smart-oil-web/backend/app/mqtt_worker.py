import asyncio
import json
import logging
import os
import secrets
import threading
import time
from typing import Any, Callable, Coroutine, Optional

import paho.mqtt.client as mqtt

from .database import save_calibration, save_event, save_session

logger = logging.getLogger("smartoil.mqtt")

MQTT_HOST = os.getenv("MQTT_HOST", "mosquitto")
MQTT_PORT = int(os.getenv("MQTT_PORT", "1883"))
MQTT_USER = os.getenv("MQTT_USER", "").strip()
MQTT_PASS = os.getenv("MQTT_PASS", "").strip()
DEVICE_ID = os.getenv("DEVICE_ID", "dispenser-01")

# Batas waktu (detik) untuk memverifikasi status "online" yang berasal dari retained message
RETAINED_ONLINE_GRACE_SEC = 15.0

TOPIC_AVAIL = f"smartoil/{DEVICE_ID}/availability"
TOPIC_STATE = f"smartoil/{DEVICE_ID}/state"
TOPIC_EVENT = f"smartoil/{DEVICE_ID}/event"
TOPIC_CMD = f"smartoil/{DEVICE_ID}/cmd"

EVENT_TO_SESSION_STATUS = {
    "pengisian_selesai": "SELESAI",
    "gangguan_aliran": "TIDAK_ADA_ALIRAN",
    "pengisian_batal": "DIBATALKAN",
}


class MqttBridge:
    def __init__(self) -> None:
        self.client = mqtt.Client(
            callback_api_version=mqtt.CallbackAPIVersion.VERSION2,
            client_id=f"smartoil-backend-{DEVICE_ID}-{secrets.token_hex(3)}",
        )
        if MQTT_USER:
            self.client.username_pw_set(MQTT_USER, MQTT_PASS)

        self.client.on_connect = self._on_connect
        self.client.on_disconnect = self._on_disconnect
        self.client.on_message = self._on_message

        self.loop: Optional[asyncio.AbstractEventLoop] = None
        self.broadcaster: Optional[Callable[[dict[str, Any]], Coroutine[Any, Any, None]]] = None

        self.broker_connected: bool = False
        self.device_online: bool = False
        self._last_live_seen: float = 0.0
        self._verify_timer: Optional[threading.Timer] = None
        self._lock = threading.Lock()

        self.latest_state: dict[str, Any] = {
            "device_id": DEVICE_ID,
            "state": "INPUT",
            "pump": False,
            "target": 0,
            "volume": 0.0,
            "mlps": 13.75,
            "canCal": False,
            "lastRunMs": 0,
            "statusText": "MENUNGGU PERANGKAT",
            "ip": "-",
        }

    def start(
        self,
        loop: asyncio.AbstractEventLoop,
        broadcaster: Callable[[dict[str, Any]], Coroutine[Any, Any, None]],
    ) -> None:
        self.loop = loop
        self.broadcaster = broadcaster
        self.client.reconnect_delay_set(min_delay=1, max_delay=10)
        self.client.connect_async(MQTT_HOST, MQTT_PORT, keepalive=30)
        self.client.loop_start()

    def stop(self) -> None:
        self._cancel_verify_timer()
        self.client.loop_stop()
        self.client.disconnect()

    def _cancel_verify_timer(self) -> None:
        with self._lock:
            if self._verify_timer is not None:
                self._verify_timer.cancel()
                self._verify_timer = None

    def _schedule_retained_verify(self) -> None:
        self._cancel_verify_timer()
        snapshot_seen = self._last_live_seen

        def _expire_stale_online() -> None:
            with self._lock:
                # Jika belum ada pesan live baru setelah pesan retained "online" diterima,
                # anggap perangkat sebenarnya offline.
                if self.device_online and self._last_live_seen == snapshot_seen:
                    self.device_online = False
                    logger.info(
                        "Status retained 'online' tidak terkonfirmasi paket live dalam %.0fs -> ESP32 Offline",
                        RETAINED_ONLINE_GRACE_SEC,
                    )
                    self._emit_ws({"type": "availability", "online": False})

        timer = threading.Timer(RETAINED_ONLINE_GRACE_SEC, _expire_stale_online)
        timer.daemon = True
        with self._lock:
            self._verify_timer = timer
        timer.start()

    def _emit_ws(self, payload: dict[str, Any]) -> None:
        if self.loop and self.broadcaster:
            asyncio.run_coroutine_threadsafe(self.broadcaster(payload), self.loop)

    def _on_connect(self, client, userdata, flags, reason_code, properties) -> None:
        if getattr(reason_code, "is_failure", False):
            self.broker_connected = False
            logger.error("Koneksi MQTT ditolak broker (reason=%s)", reason_code)
            return

        self.broker_connected = True
        logger.info("Terhubung ke broker MQTT %s:%s", MQTT_HOST, MQTT_PORT)
        client.subscribe([(TOPIC_AVAIL, 1), (TOPIC_STATE, 0), (TOPIC_EVENT, 1)])

    def _on_disconnect(self, client, userdata, disconnect_flags, reason_code, properties) -> None:
        self.broker_connected = False
        self._cancel_verify_timer()
        logger.warning("Terputus dari broker MQTT (reason=%s)", reason_code)

    def _on_message(self, client, userdata, msg: mqtt.MQTTMessage) -> None:
        topic = msg.topic
        is_retained = bool(msg.retain)
        raw = msg.payload.decode("utf-8", errors="replace").strip()

        if topic == TOPIC_AVAIL:
            online_flag = raw.lower() == "online"
            if not is_retained:
                self._cancel_verify_timer()
                self._last_live_seen = time.monotonic()
                self.device_online = online_flag
            else:
                if online_flag:
                    # Tandai online sementara, tetapi wajib terkonfirmasi paket live
                    self.device_online = True
                    self._schedule_retained_verify()
                else:
                    self._cancel_verify_timer()
                    self.device_online = False

            self._emit_ws({"type": "availability", "online": self.device_online})
            return

        try:
            data = json.loads(raw)
        except json.JSONDecodeError:
            logger.warning("Payload JSON tidak valid pada topik %s", topic)
            return

        if topic == TOPIC_STATE:
            self.latest_state = data
            if not is_retained:
                # Hanya paket state langsung (bukan retained lama) yang menandakan ESP32 aktif
                self._cancel_verify_timer()
                self._last_live_seen = time.monotonic()
                self.device_online = True

            self._emit_ws({"type": "state", "online": self.device_online, "data": data})

        elif topic == TOPIC_EVENT:
            # Abaikan event retained lama agar tidak menduplikasi catatan sesi di database
            if is_retained:
                return

            self._cancel_verify_timer()
            self._last_live_seen = time.monotonic()

            code = str(data.get("code", "unknown"))
            message = str(data.get("msg", ""))
            uptime = int(data.get("uptime", 0))
            dev_id = str(data.get("device_id", DEVICE_ID))

            try:
                save_event(dev_id, code, message, uptime)

                if code in EVENT_TO_SESSION_STATUS:
                    save_session(
                        device_id=dev_id,
                        target_ml=int(data.get("target_ml", 0)),
                        actual_ml=float(data.get("actual_ml", 0.0)),
                        duration_ms=int(data.get("duration_ms", 0)),
                        debit_mlps=float(data.get("mlps", 13.75)),
                        status=EVENT_TO_SESSION_STATUS[code],
                    )
                elif code == "kalibrasi_ok":
                    save_calibration(
                        device_id=dev_id,
                        old_mlps=float(data.get("old_mlps", 0.0)),
                        new_mlps=float(data.get("mlps", 0.0)),
                        source=str(data.get("source", "Unknown")),
                    )
            except Exception as exc:
                logger.exception("Gagal menyimpan event ke MySQL: %s", exc)

            self._emit_ws({"type": "event", "data": data})

    def publish_command(self, payload: dict[str, Any]) -> bool:
        if not self.broker_connected:
            return False
        info = self.client.publish(TOPIC_CMD, json.dumps(payload), qos=1, retain=False)
        return info.rc == mqtt.MQTT_ERR_SUCCESS