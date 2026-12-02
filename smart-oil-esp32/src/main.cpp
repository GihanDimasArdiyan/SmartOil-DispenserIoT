#include <Arduino.h>
#include <WiFi.h>
#include <Wire.h>
#include <LiquidCrystal_I2C.h>
#include <Keypad.h>
#include <Preferences.h>
#include <PubSubClient.h>
#include <ArduinoJson.h>
#include "config.h"

// ================= PIN =================
const int RELAY_PIN  = 23;
const int SENSOR_PIN = 4;

LiquidCrystal_I2C lcd(0x27, 16, 2);
Preferences prefs;
WiFiClient wifiClient;
PubSubClient mqtt(wifiClient);

// ================= TOPIK MQTT =================
String TOPIC_AVAIL = String("smartoil/") + DEVICE_ID + "/availability";
String TOPIC_STATE = String("smartoil/") + DEVICE_ID + "/state";
String TOPIC_EVENT = String("smartoil/") + DEVICE_ID + "/event";
String TOPIC_CMD   = String("smartoil/") + DEVICE_ID + "/cmd";

// ================= PARAMETER =================
float ML_PER_SEC = 13.75f;

const unsigned long MIN_PULSE_US        = 3000;
const unsigned long NO_FLOW_TIMEOUT     = 5000;
const unsigned long DONE_TIMEOUT        = 15000;
const unsigned long CAL_MSG_TIMEOUT     = 2000;
const unsigned long MQTT_RETRY_INTERVAL = 5000;

const long MAX_TARGET_ML = 5000;

// ================= FLOWMETER (PROTEKSI) =================
volatile unsigned long pulseCount        = 0;
volatile unsigned long lastInterruptTime = 0;
volatile bool countingEnabled            = false;

void IRAM_ATTR pulseCounter() {
  if (!countingEnabled) return;
  unsigned long now = micros();
  if (now - lastInterruptTime > MIN_PULSE_US) {
    pulseCount++;
    lastInterruptTime = now;
  }
}

unsigned long bacaPulsa() {
  noInterrupts();
  unsigned long p = pulseCount;
  interrupts();
  return p;
}

void resetPulsa() {
  noInterrupts();
  pulseCount = 0;
  lastInterruptTime = micros();
  interrupts();
}

// ================= KEYPAD =================
const byte ROWS = 4, COLS = 4;

char keys[ROWS][COLS] = {
  {'1', '2', '3', 'A'},
  {'4', '5', '6', 'B'},
  {'7', '8', '9', 'C'},
  {'*', '0', '#', 'D'}
};

byte rowPins[ROWS] = {13, 12, 14, 27};
byte colPins[COLS] = {26, 25, 33, 32};

Keypad keypad = Keypad(makeKeymap(keys), rowPins, colPins, ROWS, COLS);

// ================= STATE =================
enum State {
  S_INPUT,
  S_RUN,
  S_DONE,
  S_CAL,
  S_CAL_MSG
};

State state       = S_INPUT;
String inputBuf   = "";
String statusText = "SIAP";

unsigned long targetVolume      = 0;
unsigned long durasiMs          = 0;
unsigned long tMulai            = 0;
unsigned long lamaJalanMs       = 0;
unsigned long lastLcdUpdate     = 0;
unsigned long lastMqttStateSend = 0;
unsigned long lastMqttTry       = 0;
unsigned long lastPulseSeen     = 0;
unsigned long lastPulseSnapshot = 0;
unsigned long tDone             = 0;
unsigned long tCalMsg           = 0;

float volumeTerakhir = 0.0f;
bool bolehKalibrasi  = false;

// ================= ANTREAN PERINTAH MQTT =================
bool reqStart     = false;
bool reqStop      = false;
bool reqSetTarget = false;
bool reqCalActual = false;
bool reqSetDebit  = false;

long cmdTargetVal     = 0;
float cmdCalActualVal = 0.0f;
float cmdDebitVal     = 0.0f;

// ================= RELAY =================
void matikanRelay() {
  pinMode(RELAY_PIN, INPUT);
}

void nyalakanRelay() {
  pinMode(RELAY_PIN, OUTPUT);
  digitalWrite(RELAY_PIN, HIGH);
}

// ================= LCD HELPER =================
void lcdBaris(int row, const String& teks) {
  String s = teks;
  while (s.length() < 16) s += ' ';
  if (s.length() > 16) s = s.substring(0, 16);
  lcd.setCursor(0, row);
  lcd.print(s);
}

void tampilInput() {
  lcdBaris(0, "SMART OIL");
  lcdBaris(1, "Target: " + inputBuf + (inputBuf.length() ? " mL" : ""));
}

void tampilCal() {
  lcdBaris(0, "Isi mL asli:");
  lcdBaris(1, inputBuf + (inputBuf.length() ? " mL #=OK" : " #=OK"));
}

const char* namaState(State s) {
  switch (s) {
    case S_INPUT:   return "INPUT";
    case S_RUN:     return "RUN";
    case S_DONE:    return "DONE";
    case S_CAL:     return "CAL";
    case S_CAL_MSG: return "CAL_MSG";
    default:        return "INPUT";
  }
}

// ================= PUBLISH MQTT =================
void publishState() {
  if (!mqtt.connected()) return;

  JsonDocument doc;
  doc["device_id"]  = DEVICE_ID;
  doc["state"]      = namaState(state);
  doc["pump"]       = (state == S_RUN);
  doc["target"]     = (state == S_INPUT) ? inputBuf.toInt() : (long)targetVolume;
  doc["volume"]     = roundf(volumeTerakhir * 10.0f) / 10.0f;
  doc["mlps"]       = roundf(ML_PER_SEC * 100.0f) / 100.0f;
  doc["canCal"]     = bolehKalibrasi;
  doc["lastRunMs"]  = lamaJalanMs;
  doc["statusText"] = statusText;
  doc["ip"]         = WiFi.isConnected() ? WiFi.localIP().toString() : "Offline";

  char buf[384];
  size_t n = serializeJson(doc, buf, sizeof(buf));
  mqtt.publish(TOPIC_STATE.c_str(), (const uint8_t*)buf, n, true);
}

void publishEvent(
  const char* kode,
  const String& pesan,
  long targetMl = 0,
  float actualMl = 0.0f,
  unsigned long durMs = 0,
  float oldMlps = 0.0f,
  const char* source = ""
) {
  Serial.println("========== EVENT LOG ==========");
  Serial.println(kode);
  Serial.println(pesan);
  Serial.println("===============================");

  if (!mqtt.connected()) {
    Serial.println("MQTT offline, event tidak terkirim.");
    return;
  }

  JsonDocument doc;
  doc["device_id"]   = DEVICE_ID;
  doc["code"]        = kode;
  doc["msg"]         = pesan;
  doc["target_ml"]   = targetMl;
  doc["actual_ml"]   = roundf(actualMl * 10.0f) / 10.0f;
  doc["duration_ms"] = durMs;
  doc["mlps"]        = roundf(ML_PER_SEC * 100.0f) / 100.0f;
  doc["old_mlps"]    = roundf(oldMlps * 100.0f) / 100.0f;
  doc["source"]      = source;
  doc["uptime"]      = millis() / 1000;

  char buf[448];
  size_t n = serializeJson(doc, buf, sizeof(buf));
  mqtt.publish(TOPIC_EVENT.c_str(), (const uint8_t*)buf, n, false);
}

// ================= KONTROL PROSES =================
void keIdle() {
  state          = S_INPUT;
  inputBuf       = "";
  targetVolume   = 0;
  volumeTerakhir = 0.0f;
  statusText     = "SIAP";
  tampilInput();
  publishState();
}

bool prosesDigit(char key) {
  if (key >= '0' && key <= '9' && inputBuf.length() < 5) {
    inputBuf += key;
    return true;
  }
  if (key == '*' && inputBuf.length() > 0) {
    inputBuf.remove(inputBuf.length() - 1);
    return true;
  }
  return false;
}

void mulaiPengisian(long target) {
  if (target <= 0) return;
  if (target > MAX_TARGET_ML) target = MAX_TARGET_ML;

  targetVolume   = (unsigned long)target;
  inputBuf       = String(targetVolume);
  volumeTerakhir = 0.0f;
  bolehKalibrasi = false;
  statusText     = "MENGISI";

  durasiMs = (unsigned long)((targetVolume / ML_PER_SEC) * 1000.0f);

  resetPulsa();
  lastPulseSeen     = millis();
  lastPulseSnapshot = 0;
  countingEnabled   = true;

  tMulai            = millis();
  lastLcdUpdate     = tMulai;
  lastMqttStateSend = tMulai;
  state             = S_RUN;

  nyalakanRelay();

  Serial.printf(
    "MULAI target=%lu mL durasi=%lu ms debit=%.2f mL/s\n",
    targetVolume, durasiMs, ML_PER_SEC
  );

  lcdBaris(0, "Target: " + String(targetVolume) + " mL");
  lcdBaris(1, "Proses: 0 mL");

  publishState();
  publishEvent(
    "pengisian_mulai",
    "Pengisian dimulai. Target: " + String(targetVolume) + " mL",
    targetVolume, 0.0f, 0
  );
}

void hentikanPompa(const char* pesan, bool utuh) {
  matikanRelay();
  countingEnabled = false;

  lamaJalanMs    = millis() - tMulai;
  bolehKalibrasi = utuh;
  statusText     = pesan;

  unsigned long p = bacaPulsa();
  Serial.printf("%s | waktu=%lu ms | pulsa=%lu\n", pesan, lamaJalanMs, p);

  if (utuh) {
    volumeTerakhir = (float)targetVolume;
  } else {
    volumeTerakhir = (lamaJalanMs / 1000.0f) * ML_PER_SEC;
  }

  lcdBaris(0, pesan);
  lcdBaris(1, "Volume: " + String(volumeTerakhir, 0) + " mL");

  tDone = millis();
  state = S_DONE;

  publishState();

  if (utuh) {
    publishEvent(
      "pengisian_selesai",
      "Pengisian berhasil. Target: " + String(targetVolume) +
      " mL, Estimasi: " + String(volumeTerakhir, 1) + " mL",
      targetVolume, volumeTerakhir, lamaJalanMs
    );
  } else if (String(pesan) == "TIDAK ADA ALIRAN") {
    publishEvent(
      "gangguan_aliran",
      "Gangguan aliran. Target: " + String(targetVolume) +
      " mL, Estimasi: " + String(volumeTerakhir, 1) + " mL",
      targetVolume, volumeTerakhir, lamaJalanMs
    );
  } else {
    publishEvent(
      "pengisian_batal",
      "Pengisian dibatalkan. Target: " + String(targetVolume) +
      " mL, Estimasi: " + String(volumeTerakhir, 1) + " mL",
      targetVolume, volumeTerakhir, lamaJalanMs
    );
  }
}

void simpanDebitBaru(float baru, const char* sumber) {
  float lama = ML_PER_SEC;

  if (baru >= 1.0f && baru <= 200.0f) {
    ML_PER_SEC = baru;
    prefs.putFloat("mlps", ML_PER_SEC);
    bolehKalibrasi = false;
    statusText = "KALIBRASI OK";

    Serial.printf("KALIBRASI BARU (%s): %.4f mL/s\n", sumber, ML_PER_SEC);

    lcdBaris(0, "Kalibrasi OK");
    lcdBaris(1, String(ML_PER_SEC, 2) + " mL/s");

    publishEvent(
      "kalibrasi_ok",
      "Kalibrasi (" + String(sumber) + ") disimpan: " + String(ML_PER_SEC, 2) + " mL/s",
      0, 0.0f, 0, lama, sumber
    );
  } else {
    statusText = "KALIBRASI GAGAL";
    lcdBaris(0, "Nilai tdk valid");
    lcdBaris(1, "Coba ulang");
  }

  tCalMsg = millis();
  state   = S_CAL_MSG;
  publishState();
}

// ================= MQTT CALLBACK & RECONNECT =================
void mqttCallback(char* topic, byte* payload, unsigned int length) {
  if (String(topic) != TOPIC_CMD) return;

  JsonDocument doc;
  if (deserializeJson(doc, payload, length) != DeserializationError::Ok) {
    return;
  }

  const char* cmd = doc["cmd"] | "";

  if (strcmp(cmd, "stop") == 0) {
    reqStop = true;
  } else if (strcmp(cmd, "start") == 0) {
    cmdTargetVal = doc["target"] | 0;
    reqStart = true;
  } else if (strcmp(cmd, "set_target") == 0) {
    cmdTargetVal = doc["value"] | 0;
    reqSetTarget = true;
  } else if (strcmp(cmd, "calibrate_actual") == 0) {
    cmdCalActualVal = doc["actual_ml"] | 0.0f;
    reqCalActual = true;
  } else if (strcmp(cmd, "set_mlps") == 0) {
    cmdDebitVal = doc["value"] | 0.0f;
    reqSetDebit = true;
  }
}

void mqttTick() {
  if (mqtt.connected()) {
    mqtt.loop();
    return;
  }

  // Jangan blokir proses pengisian saat pompa sedang berjalan
  if (state == S_RUN) return;
  if (WiFi.status() != WL_CONNECTED) return;
  if (millis() - lastMqttTry < MQTT_RETRY_INTERVAL) return;

  lastMqttTry = millis();
  String clientId = String("esp32-") + DEVICE_ID + "-" + String((uint32_t)ESP.getEfuseMac(), HEX);

  bool ok;
  if (strlen(MQTT_USER) > 0) {
    ok = mqtt.connect(
      clientId.c_str(), MQTT_USER, MQTT_PASS,
      TOPIC_AVAIL.c_str(), 1, true, "offline"
    );
  } else {
    ok = mqtt.connect(
      clientId.c_str(),
      TOPIC_AVAIL.c_str(), 1, true, "offline"
    );
  }

  if (ok) {
    Serial.println("MQTT terhubung ke broker.");
    mqtt.publish(TOPIC_AVAIL.c_str(), "online", true);
    mqtt.subscribe(TOPIC_CMD.c_str(), 1);
    publishState();
  } else {
    Serial.printf("MQTT gagal konek, rc=%d\n", mqtt.state());
  }
}

// ================= SETUP =================
void setup() {
  Serial.begin(115200);
  matikanRelay();

  Wire.begin(21, 22);
  lcd.init();
  lcd.backlight();

  prefs.begin("oil", false);
  ML_PER_SEC = prefs.getFloat("mlps", 13.75f);
  Serial.printf("ML_PER_SEC = %.4f mL/s\n", ML_PER_SEC);

  pinMode(SENSOR_PIN, INPUT_PULLUP);
  attachInterrupt(digitalPinToInterrupt(SENSOR_PIN), pulseCounter, RISING);

  keypad.setDebounceTime(50);

  WiFi.mode(WIFI_STA);
  WiFi.setAutoReconnect(true);
  WiFi.begin(WIFI_SSID, WIFI_PASS);

  mqtt.setServer(MQTT_HOST, MQTT_PORT);
  mqtt.setBufferSize(512);
  mqtt.setKeepAlive(15);
  mqtt.setCallback(mqttCallback);

  keIdle();
}

// ================= LOOP =================
void loop() {
  mqttTick();

  // ================= PROSES PERINTAH MQTT =================
  if (reqStop) {
    reqStop = false;
    if (state == S_RUN) {
      hentikanPompa("DIBATALKAN", false);
    } else if (state != S_INPUT) {
      keIdle();
    }
  }

  if (reqSetTarget) {
    reqSetTarget = false;
    if (state == S_INPUT) {
      long v = constrain(cmdTargetVal, 0L, MAX_TARGET_ML);
      inputBuf = (v > 0) ? String(v) : "";
      tampilInput();
      publishState();
    }
  }

  if (reqStart) {
    reqStart = false;
    if (state == S_INPUT || state == S_DONE) {
      long t = (cmdTargetVal > 0) ? cmdTargetVal : inputBuf.toInt();
      if (t > 0) {
        mulaiPengisian(t);
      }
    }
  }

  if (reqCalActual) {
    reqCalActual = false;
    if (state != S_RUN && bolehKalibrasi && lamaJalanMs > 0) {
      float baru = cmdCalActualVal / (lamaJalanMs / 1000.0f);
      simpanDebitBaru(baru, "Web Ukur");
    }
  }

  if (reqSetDebit) {
    reqSetDebit = false;
    if (state != S_RUN) {
      simpanDebitBaru(cmdDebitVal, "Web Manual");
    }
  }

  // ================= KEYPAD =================
  char key = keypad.getKey();

  if (key == 'C') {
    if (state == S_RUN) {
      hentikanPompa("DIBATALKAN", false);
    } else {
      keIdle();
    }
    return;
  }

  // ================= STATE MACHINE =================
  switch (state) {
    case S_INPUT:
      if (key) {
        if (prosesDigit(key)) {
          tampilInput();
          publishState();
        } else if (
          key == '#' &&
          inputBuf.toInt() > 0 &&
          inputBuf.toInt() <= MAX_TARGET_ML
        ) {
          mulaiPengisian(inputBuf.toInt());
        }
      }
      break;

    case S_RUN: {
      unsigned long elapsed = millis() - tMulai;
      volumeTerakhir = (elapsed / 1000.0f) * ML_PER_SEC;

      if (elapsed >= durasiMs) {
        hentikanPompa("SELESAI", true);
        break;
      }

      unsigned long pulsa = bacaPulsa();
      if (pulsa != lastPulseSnapshot) {
        lastPulseSnapshot = pulsa;
        lastPulseSeen = millis();
      } else if (millis() - lastPulseSeen > NO_FLOW_TIMEOUT) {
        hentikanPompa("TIDAK ADA ALIRAN", false);
        break;
      }

      if (millis() - lastLcdUpdate >= 200) {
        lastLcdUpdate = millis();
        lcdBaris(1, "Proses: " + String((int)volumeTerakhir) + " mL");
      }

      if (millis() - lastMqttStateSend >= 400) {
        lastMqttStateSend = millis();
        publishState();
      }
      break;
    }

    case S_DONE:
      if (key == 'A' && bolehKalibrasi) {
        inputBuf = "";
        state = S_CAL;
        tampilCal();
        publishState();
      } else if (key || (millis() - tDone > DONE_TIMEOUT)) {
        keIdle();
      }
      break;

    case S_CAL:
      if (key) {
        if (prosesDigit(key)) {
          tampilCal();
        } else if (key == '#' && inputBuf.toInt() > 0 && lamaJalanMs > 0) {
          float mlAsli = inputBuf.toFloat();
          float baru = mlAsli / (lamaJalanMs / 1000.0f);
          simpanDebitBaru(baru, "Keypad");
        }
      }
      break;

    case S_CAL_MSG:
      if (millis() - tCalMsg >= CAL_MSG_TIMEOUT) {
        keIdle();
      }
      break;
  }
}