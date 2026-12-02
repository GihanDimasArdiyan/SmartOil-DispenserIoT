#!/bin/sh
set -e

if [ -z "$MQTT_USER" ] || [ -z "$MQTT_PASS" ]; then
  echo "ERROR: Variabel MQTT_USER dan MQTT_PASS wajib diisi di Railway!"
  exit 1
fi

rm -f /mosquitto/config/passwd
mosquitto_passwd -b -c /mosquitto/config/passwd "$MQTT_USER" "$MQTT_PASS"
chown mosquitto:mosquitto /mosquitto/config/passwd
chmod 600 /mosquitto/config/passwd

exec /usr/sbin/mosquitto -c /mosquitto/config/mosquitto.conf