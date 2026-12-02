import os
import time
from contextlib import contextmanager
from typing import Any, Optional

import pymysql
from pymysql.cursors import DictCursor

DB_CONFIG = {
    "host": os.getenv("DB_HOST") or os.getenv("MYSQLHOST", "mysql"),
    "port": int(os.getenv("DB_PORT") or os.getenv("MYSQLPORT", "3306")),
    "user": os.getenv("DB_USER") or os.getenv("MYSQLUSER", "oiluser"),
    "password": (
        os.getenv("DB_PASS")
        or os.getenv("DB_PASSWORD")
        or os.getenv("MYSQLPASSWORD", "oilpassword")
    ),
    "database": os.getenv("DB_NAME") or os.getenv("MYSQLDATABASE", "smart_oil"),
    "charset": "utf8mb4",
    "cursorclass": DictCursor,
    "autocommit": False,
    "connect_timeout": 10,
}


@contextmanager
def get_conn():
    conn = pymysql.connect(**DB_CONFIG)
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def init_db(retries: int = 15, delay_sec: float = 2.0) -> None:
    last_err: Optional[Exception] = None
    for _ in range(retries):
        try:
            with get_conn() as conn:
                with conn.cursor() as cur:
                    cur.execute(
                        """
                        CREATE TABLE IF NOT EXISTS dispense_sessions (
                            id BIGINT AUTO_INCREMENT PRIMARY KEY,
                            device_id VARCHAR(64) NOT NULL,
                            target_ml INT NOT NULL,
                            actual_ml DECIMAL(8,1) NOT NULL,
                            duration_ms INT UNSIGNED NOT NULL,
                            debit_mlps DECIMAL(6,2) NOT NULL,
                            status ENUM('SELESAI', 'TIDAK_ADA_ALIRAN', 'DIBATALKAN') NOT NULL,
                            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                            INDEX idx_sessions_device_created (device_id, created_at),
                            INDEX idx_sessions_status (status)
                        ) ENGINE=InnoDB
                        """
                    )
                    cur.execute(
                        """
                        CREATE TABLE IF NOT EXISTS event_logs (
                            id BIGINT AUTO_INCREMENT PRIMARY KEY,
                            device_id VARCHAR(64) NOT NULL,
                            event_code VARCHAR(50) NOT NULL,
                            message TEXT NOT NULL,
                            uptime_sec INT UNSIGNED DEFAULT 0,
                            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                            INDEX idx_events_created (created_at),
                            INDEX idx_events_code (event_code)
                        ) ENGINE=InnoDB
                        """
                    )
                    cur.execute(
                        """
                        CREATE TABLE IF NOT EXISTS calibration_logs (
                            id BIGINT AUTO_INCREMENT PRIMARY KEY,
                            device_id VARCHAR(64) NOT NULL,
                            old_mlps DECIMAL(6,2) NOT NULL,
                            new_mlps DECIMAL(6,2) NOT NULL,
                            source VARCHAR(32) NOT NULL,
                            created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                            INDEX idx_cal_created (created_at)
                        ) ENGINE=InnoDB
                        """
                    )
            return
        except Exception as exc:
            last_err = exc
            time.sleep(delay_sec)
    raise RuntimeError(f"Gagal inisialisasi MySQL: {last_err}")


def save_event(device_id: str, event_code: str, message: str, uptime_sec: int) -> None:
    with get_conn() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                INSERT INTO event_logs (device_id, event_code, message, uptime_sec)
                VALUES (%s, %s, %s, %s)
                """,
                (device_id, event_code, message, max(0, int(uptime_sec))),
            )


def save_session(
    device_id: str,
    target_ml: int,
    actual_ml: float,
    duration_ms: int,
    debit_mlps: float,
    status: str,
) -> None:
    with get_conn() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                INSERT INTO dispense_sessions
                    (device_id, target_ml, actual_ml, duration_ms, debit_mlps, status)
                VALUES (%s, %s, %s, %s, %s, %s)
                """,
                (
                    device_id,
                    int(target_ml),
                    round(float(actual_ml), 1),
                    max(0, int(duration_ms)),
                    round(float(debit_mlps), 2),
                    status,
                ),
            )


def save_calibration(
    device_id: str, old_mlps: float, new_mlps: float, source: str
) -> None:
    with get_conn() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                INSERT INTO calibration_logs (device_id, old_mlps, new_mlps, source)
                VALUES (%s, %s, %s, %s)
                """,
                (
                    device_id,
                    round(float(old_mlps), 2),
                    round(float(new_mlps), 2),
                    source[:32],
                ),
            )


def fetch_sessions(limit: int = 50, status: Optional[str] = None) -> list[dict[str, Any]]:
    with get_conn() as conn:
        with conn.cursor() as cur:
            if status in ("SELESAI", "TIDAK_ADA_ALIRAN", "DIBATALKAN"):
                cur.execute(
                    """
                    SELECT id, device_id, target_ml, actual_ml, duration_ms,
                           debit_mlps, status, created_at
                    FROM dispense_sessions
                    WHERE status = %s
                    ORDER BY created_at DESC
                    LIMIT %s
                    """,
                    (status, limit),
                )
            else:
                cur.execute(
                    """
                    SELECT id, device_id, target_ml, actual_ml, duration_ms,
                           debit_mlps, status, created_at
                    FROM dispense_sessions
                    ORDER BY created_at DESC
                    LIMIT %s
                    """,
                    (limit,),
                )
            rows = cur.fetchall()
    for r in rows:
        r["actual_ml"] = float(r["actual_ml"])
        r["debit_mlps"] = float(r["debit_mlps"])
        r["created_at"] = r["created_at"].isoformat()
    return rows


def fetch_events(limit: int = 40) -> list[dict[str, Any]]:
    with get_conn() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT id, device_id, event_code, message, uptime_sec, created_at
                FROM event_logs
                ORDER BY created_at DESC
                LIMIT %s
                """,
                (limit,),
            )
            rows = cur.fetchall()
    for r in rows:
        r["created_at"] = r["created_at"].isoformat()
    return rows


def fetch_summary() -> dict[str, Any]:
    with get_conn() as conn:
        with conn.cursor() as cur:
            cur.execute(
                """
                SELECT
                    COUNT(*) AS total_sessions,
                    COALESCE(SUM(actual_ml), 0) AS total_ml,
                    COALESCE(SUM(CASE WHEN status = 'SELESAI' THEN 1 ELSE 0 END), 0) AS success_count,
                    COALESCE(SUM(CASE WHEN status = 'TIDAK_ADA_ALIRAN' THEN 1 ELSE 0 END), 0) AS fault_count
                FROM dispense_sessions
                WHERE DATE(created_at) = CURDATE()
                """
            )
            today = cur.fetchone() or {}
            cur.execute(
                """
                SELECT
                    COUNT(*) AS total_sessions,
                    COALESCE(SUM(actual_ml), 0) AS total_ml
                FROM dispense_sessions
                """
            )
            all_time = cur.fetchone() or {}

    return {
        "today_sessions": int(today.get("total_sessions") or 0),
        "today_ml": round(float(today.get("total_ml") or 0), 1),
        "today_success": int(today.get("success_count") or 0),
        "today_faults": int(today.get("fault_count") or 0),
        "all_time_sessions": int(all_time.get("total_sessions") or 0),
        "all_time_ml": round(float(all_time.get("total_ml") or 0), 1),
    }