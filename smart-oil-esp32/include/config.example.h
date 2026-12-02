#pragma once
#include <cstdint>

// Salin file ini menjadi "include/config.h" lalu isi kredensial aslimu.
// Jangan pernah mengunggah "include/config.h" ke repository publik.

// ================= KONFIGURASI WI-FI =================
constexpr const char* WIFI_SSID = "NAMA_WIFI_KAMU";
constexpr const char* WIFI_PASS = "PASSWORD_WIFI_KAMU";

// ================= KONFIGURASI MQTT (RAILWAY / LOKAL) =================
constexpr const char* MQTT_HOST = "nama-proxy.proxy.rlwy.net";
constexpr uint16_t    MQTT_PORT = 1883; // Ganti dengan port TCP Proxy Railway jika produksi

constexpr const char* MQTT_USER = "smartoil_esp32";
constexpr const char* MQTT_PASS = "PASSWORD_MQTT_KAMU";
constexpr const char* DEVICE_ID = "dispenser-01";