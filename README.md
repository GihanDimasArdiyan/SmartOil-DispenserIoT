# SmartOil — DispenserIoT

### Sistem Monitoring, Kalibrasi & Kontrol Dispenser Oil Berbasis IoT

![ESP32](https://img.shields.io/badge/ESP32-E7352C?style=for-the-badge&logo=espressif&logoColor=white)
![C++](https://img.shields.io/badge/C++-00599C?style=for-the-badge&logo=cplusplus&logoColor=white)
![PlatformIO](https://img.shields.io/badge/PlatformIO-FF7F00?style=for-the-badge&logo=platformio&logoColor=white)
![Python](https://img.shields.io/badge/Python-3776AB?style=for-the-badge&logo=python&logoColor=white)
![FastAPI](https://img.shields.io/badge/FastAPI-009688?style=for-the-badge&logo=fastapi&logoColor=white)
![Mosquitto MQTT](https://img.shields.io/badge/Mosquitto_MQTT-3C5280?style=for-the-badge&logo=eclipsemosquitto&logoColor=white)
![MySQL](https://img.shields.io/badge/MySQL-4479A1?style=for-the-badge&logo=mysql&logoColor=white)
![HTML5](https://img.shields.io/badge/HTML5-E34F26?style=for-the-badge&logo=html5&logoColor=white)
![Tailwind CSS](https://img.shields.io/badge/Tailwind_CSS-06B6D4?style=for-the-badge&logo=tailwindcss&logoColor=white)
![JavaScript](https://img.shields.io/badge/JavaScript-F7DF1E?style=for-the-badge&logo=javascript&logoColor=black)
![Docker](https://img.shields.io/badge/Docker-2496ED?style=for-the-badge&logo=docker&logoColor=white)
![Railway](https://img.shields.io/badge/Railway-0B0D0E?style=for-the-badge&logo=railway&logoColor=white)

**SmartOil (DispenserIoT)** adalah sistem kendali dan pemantauan dispenser oli berbasis _Internet of Things_ (IoT) yang menghubungkan mikrokontroler **ESP32** dengan dashboard web secara _real-time_ melalui **MQTT** dan **WebSocket**. Operator dapat menentukan target pengisian secara presisi, mengkalibrasi debit pompa, serta memantau riwayat transaksi oli yang tersimpan otomatis di database **MySQL**.

---

## Fitur Utama

- **Kontrol Pengisian Real-Time & Stop Darurat:** Input target volume **1 – 5.000 mL**, preset cepat (`250 mL`, `500 mL`, `1 L`, `2 L`), estimasi durasi otomatis, dan tombol **STOP DARURAT**.
- **Kalibrasi Debit Dinamis (NVS ESP32):** Mendukung kalibrasi otomatis dari volume aktual gelas ukur maupun input debit manual (`1.0 – 200.0 mL/s`) yang tersimpan permanen di perangkat.
- **Deteksi Status Online Akurat:** Menggunakan _MQTT Last Will and Testament (LWT)_ dan verifikasi paket _live_ agar status `ESP32 Online / Offline` selalu akurat.
- **Analitik & Laporan CSV:** Menampilkan ringkasan volume harian/kumulatif, statistik status (`Selesai`, `Dibatalkan`, `Gangguan`), grafik perbandingan _Aktual vs Target_, log aktivitas MQTT, dan ekspor file `.csv`.
- **Keamanan Akses Operator:** Dilindungi halaman `/login` dengan _Signed Session Cookie_ (`HttpOnly`, HMAC-SHA256) dan _rate limiting_ untuk mencegah kontrol pompa tanpa izin.

---

## Arsitektur Singkat

```text
[ESP32 Dispenser] <-- MQTT (Mosquitto) --> [FastAPI Backend] <--> [MySQL 8.0]
                                                   │
                                      REST API & WebSocket (/ws)
                                                   │
                                         [Web Dashboard & Login]
```

| Topik MQTT                          | Arah           | Fungsi                                                                 |
| :---------------------------------- | :------------- | :--------------------------------------------------------------------- |
| `smartoil/{DEVICE_ID}/availability` | ESP32 → Server | Status koneksi (`online` / `offline` via LWT)                          |
| `smartoil/{DEVICE_ID}/state`        | ESP32 → Server | Telemetri volume, target, debit, status pompa, dan IP                  |
| `smartoil/{DEVICE_ID}/event`        | ESP32 → Server | Event selesai, batal, gangguan aliran, dan kalibrasi                   |
| `smartoil/{DEVICE_ID}/cmd`          | Server → ESP32 | Perintah `start`, `stop`, `set_target`, `calibrate_actual`, `set_mlps` |

---

## Struktur Repositori

```text
.
├── smart-oil-firmware/          # Firmware ESP32 (PlatformIO)
│   ├── include/
│   │   └── config.example.h     # Template Wi-Fi & MQTT (salin ke config.h)
│   ├── src/                     # Kode utama mikrokontroler
│   └── platformio.ini
│
└── smart-oil-web/               # Backend, Broker & Dashboard Web
    ├── backend/app/             # FastAPI (main.py, auth.py, mqtt_worker.py, database.py)
    ├── frontend/                # Dashboard & Login modular (HTML, CSS, JS)
    ├── mosquitto/config/        # Konfigurasi broker Mosquitto
    ├── .env.example             # Template environment lokal (salin ke .env)
    └── docker-compose.yml       # Orkestrasi Mosquitto, MySQL & FastAPI
```

---

## Cara Menjalankan

### 1. Web Dashboard & Broker (Lokal dengan Docker)

```bash
cd smart-oil-web
cp .env.example .env
# Edit file .env lalu sesuaikan kredensial DB dan login dashboard
docker compose up -d --build
```

Buka browser dan akses **`http://localhost:8000`**.

### 2. Firmware ESP32 (PlatformIO)

1. Masuk ke `smart-oil-firmware/include/`, lalu salin `config.example.h` menjadi `config.h`.
2. Isi kredensial `WIFI_SSID`, `WIFI_PASS`, `MQTT_HOST`, `MQTT_PORT`, `MQTT_USER`, `MQTT_PASS`, dan `DEVICE_ID` di dalam `config.h`.
3. Buka folder `smart-oil-firmware` di **VS Code (PlatformIO)**, lalu lakukan **Build & Upload** ke ESP32.

---

<p align="center">
  <b>SmartOil © 2026 — DispenserIoT</b><br>
  ESP32 • MQTT • FastAPI • MySQL • Docker
</p>
