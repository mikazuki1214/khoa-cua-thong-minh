/*
 * KHOA CUA THONG MINH - ESP32 (ban khong dung Blynk)
 *
 * Cloud tu lam mien phi:
 *   - MQTT (EMQX Serverless): nhan lenh tu app/web, gui trang thai realtime
 *   - HTTP (server Node.js tren Render): gui lich su su kien, co hang doi khi mat mang
 *
 * Thu vien can cai (Arduino IDE / PlatformIO):
 *   - MFRC522, Keypad, LiquidCrystal I2C, ESP32Servo, Adafruit Fingerprint Sensor Library
 *   - WiFiManager (tzapu), PubSubClient (knolleary), ArduinoJson (bblanchon, v6)
 *
 * Cau hinh MQTT/server trong config.h
 */

#include "config.h"

#include <Wire.h>
#include <SPI.h>
#include <MFRC522.h>
#include <Keypad.h>
#include <LiquidCrystal_I2C.h>
#include <ESP32Servo.h>
#include <Adafruit_Fingerprint.h>
#include <Preferences.h>
#include <WiFi.h>
#include <WiFiManager.h>
#include <WiFiClientSecure.h>
#include <HTTPClient.h>
#include <PubSubClient.h>
#include <ArduinoJson.h>
#include <esp_wifi.h>
#include <time.h>
#include <stdlib.h>
#include <string.h>

// ================= CHÂN KẾT NỐI =================

#define LCD_SDA             5
#define LCD_SCL             18
#define LCD_ADDRESS         0x27

#define SERVO_PIN           16
#define BUZZER_PIN          17

#define RELAY_SERVO_PIN     15
#define RELAY_SERVO_ON      HIGH
#define RELAY_SERVO_OFF     LOW

#define RELAY_READERS_PIN   2
#define RELAY_ON            HIGH
#define RELAY_OFF           LOW

#define DOOR_PIN            4
#define PIR_PIN             35

#define RFID_SS             23
#define RFID_SCK            22
#define RFID_MOSI           21
#define RFID_RST            19
#define RFID_MISO           36

#define FINGER_RX           39
#define FINGER_TX           0

// ================= KEYPAD =================

const byte ROWS = 4;
const byte COLS = 4;

char keys[ROWS][COLS] = {
  {'1', '2', '3', 'A'},
  {'4', '5', '6', 'B'},
  {'7', '8', '9', 'C'},
  {'*', '0', '#', 'D'}
};

byte rowPins[ROWS] = {32, 33, 25, 26};
byte colPins[COLS] = {27, 14, 12, 13};

Keypad keypad = Keypad(makeKeymap(keys), rowPins, colPins, ROWS, COLS);

// ================= THIẾT BỊ =================

LiquidCrystal_I2C lcd(LCD_ADDRESS, 16, 2);
MFRC522 rfid(RFID_SS, RFID_RST);
HardwareSerial fingerSerial(2);
Adafruit_Fingerprint finger(&fingerSerial);
Preferences preferences;
Servo lockServo;
WiFiManager wifiManager;

WiFiClientSecure mqttNet;
PubSubClient mqtt(mqttNet);
WiFiClientSecure httpNet;

// ================= CÀI ĐẶT =================

char doorPinCode[9] = "1234";
char adminPinCode[9] = "5678";
char pendingNewPin[9] = "";

const char WIFI_SETUP_SSID[] = "KhoaCua-CaiDat";
const char WIFI_SETUP_PASS[] = "12345678";

const int LOCK_ANGLE = 0;
const int UNLOCK_ANGLE = 90;

const unsigned long AUTO_LOCK_MS              = 10000UL;
const unsigned long DOOR_WARNING_MS           = 10000UL;
const byte PIN_FAIL_LIMIT                     = 5;
const unsigned long PIN_LOCKOUT_MS            = 30000UL;
const unsigned long WARNING_REPEAT_MS         = 3000UL;
const unsigned long READER_IDLE_MS            = 0UL;
const unsigned long READER_START_MS           = 1500UL;
const unsigned long DOOR_DEBOUNCE_MS          = 40UL;
const unsigned long SERVO_POWER_SETTLE_MS     = 1000UL;
const unsigned long SERVO_MOVE_MS             = 3000UL;
const unsigned long RELOCK_AFTER_CLOSE_MS     = 1000UL;
const unsigned long ADMIN_MENU_TIMEOUT_MS     = 60000UL;
const unsigned long WIFI_PORTAL_TIMEOUT_MS    = 300000UL;
const unsigned long WIFI_FALLBACK_MS          = 30000UL;
const unsigned long WIFI_RETRY_MS             = 10000UL;
const unsigned long MQTT_RETRY_MS             = 10000UL;
const unsigned long STATE_PUBLISH_MIN_MS      = 1500UL;
const unsigned long STATE_HEARTBEAT_MS        = 60000UL;
const unsigned long EVENT_UPLOAD_RETRY_MS     = 20000UL;
const unsigned long EVENT_UPLOAD_BACKOFF_MS   = 60000UL;

// ================= MQTT TOPIC =================

String topicBase;
String topicCmd, topicResp, topicState, topicOnline, topicEvent;

// ================= TRẠNG THÁI =================

struct SavedCard {
  byte length;
  byte uid[10];
  bool enabled;
  char name[17];
};

const byte MAX_CARDS = 100;
SavedCard savedCards[MAX_CARDS];
byte savedCardCount = 0;

struct FingerInfo {
  bool known;
  bool enabled;
  char name[17];
};
FingerInfo fingerCache[128];

byte pinFailCount = 0;
unsigned long pinLockoutUntil = 0;

char inputCode[12] = "";
byte inputLength = 0;

bool adminMenuActive = false;
unsigned long adminMenuLastActionAt = 0;
char pendingCardAction = 0;

bool waitingFingerprintAddId = false;
bool waitingFingerprintDeleteId = false;
char fingerprintIdInput[4] = "";
byte fingerprintIdLength = 0;

char pinChangeTarget = 0;
byte pinChangeStage = 0;

bool readersPowered = false;
bool readersInitialized = false;
bool fingerprintReady = false;
bool fingerSerialStarted = false;
bool fingerprintBlockReported = false;

unsigned long readerStartAt = 0;
unsigned long lastActivityAt = 0;
unsigned long lastFingerprintPollAt = 0;
unsigned long lastFingerprintVerifyAt = 0;

bool rawDoorOpen = false;
bool stableDoorOpen = false;
unsigned long doorRawChangedAt = 0;

bool accessCycleActive = false;
bool doorOpenedDuringCycle = false;
unsigned long unlockStartedAt = 0;

bool relockPending = false;
unsigned long relockAt = 0;

bool doorWarningActive = false;
unsigned long doorOpenedAt = 0;
unsigned long lastWarningAt = 0;

bool servoAttached = false;
bool servoPowerOn = false;
bool servoCommandPending = false;
bool servoMovePendingDetach = false;
bool servoUnlocked = false;
int servoTargetAngle = LOCK_ANGLE;
unsigned long servoPowerReadyAt = 0;
unsigned long servoDetachAt = 0;

bool buzzerStopPending = false;
unsigned long buzzerStopAt = 0;

bool fingerprintEnrollActive = false;
byte fingerprintEnrollStage = 0;
uint8_t fingerprintEnrollId = 1;
unsigned long fingerprintEnrollStartedAt = 0;
bool fingerprintTouchLatched = false;

bool lcdBacklightOn = false;
bool pirWasHigh = false;

bool wifiPortalActive = false;
bool wifiWasConnected = false;
unsigned long wifiStartedAt = 0;
unsigned long wifiPortalStartedAt = 0;
unsigned long lastWiFiRetryAt = 0;
unsigned long lastMqttRetryAt = 0;

char lastStatus[64] = "Dang khoi dong";
bool stateDirty = true;
unsigned long lastStatePublishAt = 0;
unsigned long lastStateHeartbeatAt = 0;
bool bootEventSent = false;

bool remoteFingerprintTaskPending = false;
bool remoteFingerprintTaskAdd = false;
uint8_t remoteFingerprintTaskId = 0;

bool remoteRestartPending = false;
unsigned long remoteRestartAt = 0;

// ================= HÀNG ĐỢI LỊCH SỬ =================

struct HistoryEvent {
  char uid[48];
  unsigned long long ts;
  char type[20];
  char method[48];
  char detail[96];
};

const byte EVENT_QUEUE_SIZE = 64;
HistoryEvent eventQueue[EVENT_QUEUE_SIZE];
byte eventQueueHead = 0;
byte eventQueueCount = 0;
unsigned long eventSeq = 0;
char bootId[12] = "";
unsigned long lastEventUploadAt = 0;
unsigned long eventUploadBackoffUntil = 0;

// ================= KHAI BÁO HÀM =================

bool isDoorOpen();
void unlockDoor(const char *method);
void lockDoorNow();
void setStatus(const char *statusText);
void markStateDirty();
void publishStateNow();
void publishResp(const char *id, bool ok, const char *msg);
void setAdminStatus(const char *message);
void queueHistoryEvent(const char *type, const char *method, const char *detail);
void serviceEventUpload();
void startWiFiPortal();
void showMessage(const char *line1, const char *line2 = "");
void wakeDisplay();
void showAdminMenu();
void serviceAdminMenuTimeout();
void deleteFingerprint(uint8_t id);
void startFingerprintEnroll(uint8_t id);
void powerReadersOn();
void executeRemoteCommand(const char *id, const char *cmd, JsonObjectConst args);
void serviceRemoteFingerprintTask();
void serviceWiFiAndCloud();
void serviceRemoteRestart();
void serviceFingerprintEnroll();
void serviceFingerprintScan();
void serviceRfid();
void updateDoorSensor();
void serviceDoorTimers();
void serviceMotionSensor();
void serviceServo();
void serviceBuzzer();
void serviceKeypad();

// ================= TIỆN ÍCH THỜI GIAN / CHUỖI =================

unsigned long long nowEpochMs() {
  time_t t = time(nullptr);
  if (t > 1700000000) return (unsigned long long)t * 1000ULL;
  return 0;
}

String cardUIDToString(const SavedCard &card);

// ================= MQTT =================

void mqttCallback(char *topic, byte *payload, unsigned int length) {
  if (String(topic) != topicCmd) return;

  StaticJsonDocument<1024> doc;
  if (deserializeJson(doc, payload, length)) return;

  const char *id = doc["id"] | "";
  const char *cmd = doc["cmd"] | "";
  JsonObjectConst args = doc["args"].as<JsonObjectConst>();

  executeRemoteCommand(id, cmd, args);
}

bool connectMqtt() {
  String clientId = String("esp32-") + DEVICE_ID + "-" + String((uint32_t)esp_random(), HEX);

  bool ok = mqtt.connect(
    clientId.c_str(), MQTT_USER, MQTT_PASS,
    topicOnline.c_str(), 1, true, "0"
  );

  if (ok) {
    Serial.println("Da ket noi MQTT broker");
    mqtt.subscribe(topicCmd.c_str(), 1);
    mqtt.publish(topicOnline.c_str(), "1", true);
    publishStateNow();

    if (!bootEventSent) {
      bootEventSent = true;
      queueHistoryEvent("boot", "", WiFi.localIP().toString().c_str());
    }
  } else {
    Serial.print("MQTT that bai, rc=");
    Serial.println(mqtt.state());
  }
  return ok;
}

void publishResp(const char *id, bool ok, const char *msg) {
  if (!mqtt.connected()) return;
  StaticJsonDocument<256> doc;
  doc["id"] = id;
  doc["ok"] = ok;
  doc["msg"] = msg;
  char buf[256];
  size_t n = serializeJson(doc, buf, sizeof(buf));
  mqtt.publish(topicResp.c_str(), (const uint8_t *)buf, n, false);
}

void setAdminStatus(const char *message) {
  Serial.println(message);
  publishResp("status", true, message);
}

void markStateDirty() {
  stateDirty = true;
}

void setStatus(const char *statusText) {
  strlcpy(lastStatus, statusText, sizeof(lastStatus));
  markStateDirty();
}

void publishStateNow() {
  if (!mqtt.connected()) return;

  DynamicJsonDocument doc(24576);
  doc["door"] = stableDoorOpen ? "open" : "closed";
  doc["locked"] = !servoUnlocked;
  doc["status"] = lastStatus;
  doc["ip"] = WiFi.localIP().toString();
  doc["rssi"] = WiFi.RSSI();
  doc["uptime"] = millis() / 1000;

  JsonArray cards = doc.createNestedArray("cards");
  for (byte i = 0; i < savedCardCount; i++) {
    JsonObject c = cards.createNestedObject();
    c["uid"] = cardUIDToString(savedCards[i]);
    c["name"] = savedCards[i].name;
    c["enabled"] = savedCards[i].enabled;
  }

  JsonArray fingers = doc.createNestedArray("fingers");
  for (uint8_t id = 1; id <= 127; id++) {
    if (!fingerCache[id].known) continue;

    JsonObject f = fingers.createNestedObject();
    f["id"] = id;
    f["name"] = fingerCache[id].name;
    f["enabled"] = fingerCache[id].enabled;
  }

  JsonObject enroll = doc.createNestedObject("enroll");
  enroll["active"] = fingerprintEnrollActive;
  enroll["id"] = fingerprintEnrollId;
  enroll["stage"] = fingerprintEnrollStage;

  // Buffer tĩnh để không tràn stack của loop task (8KB)
  static char buf[20480];
  size_t n = serializeJson(doc, buf, sizeof(buf));
  if (n > 0 && n < sizeof(buf)) {
    mqtt.publish(topicState.c_str(), (const uint8_t *)buf, n, true);
  }
  stateDirty = false;
  lastStatePublishAt = millis();
}

// ================= LỊCH SỬ SỰ KIỆN =================

void queueHistoryEvent(const char *type, const char *method, const char *detail) {
  HistoryEvent &e = eventQueue[(eventQueueHead + eventQueueCount) % EVENT_QUEUE_SIZE];

  if (eventQueueCount == EVENT_QUEUE_SIZE) {
    eventQueueHead = (eventQueueHead + 1) % EVENT_QUEUE_SIZE;
    eventQueueCount--;
    Serial.println("Hang doi lich su day, bo su kien cu nhat");
  }

  snprintf(e.uid, sizeof(e.uid), "%s-%lu", bootId, eventSeq++);
  e.ts = nowEpochMs();
  strlcpy(e.type, type, sizeof(e.type));
  strlcpy(e.method, method ? method : "", sizeof(e.method));
  strlcpy(e.detail, detail ? detail : "", sizeof(e.detail));
  eventQueueCount++;

  if (mqtt.connected()) {
    StaticJsonDocument<384> doc;
    doc["uid"] = e.uid;
    doc["ts"] = e.ts;
    doc["type"] = e.type;
    doc["method"] = e.method;
    doc["detail"] = e.detail;
    char buf[384];
    size_t n = serializeJson(doc, buf, sizeof(buf));
    mqtt.publish(topicEvent.c_str(), (const uint8_t *)buf, n, false);
  }
}

void serviceEventUpload() {
  if (eventQueueCount == 0) return;
  if (WiFi.status() != WL_CONNECTED) return;

  unsigned long now = millis();
  if ((long)(now - eventUploadBackoffUntil) < 0) return;
  if (now - lastEventUploadAt < EVENT_UPLOAD_RETRY_MS) return;

  // Không chặn loop khi cửa/servo/vân tay đang bận
  if (accessCycleActive || servoCommandPending || servoMovePendingDetach ||
      fingerprintEnrollActive || remoteFingerprintTaskPending) {
    return;
  }

  lastEventUploadAt = now;

  byte batch = eventQueueCount > 16 ? 16 : eventQueueCount;

  DynamicJsonDocument doc(6144);
  JsonArray arr = doc.createNestedArray("events");
  for (byte i = 0; i < batch; i++) {
    HistoryEvent &e = eventQueue[(eventQueueHead + i) % EVENT_QUEUE_SIZE];
    JsonObject o = arr.createNestedObject();
    o["uid"] = e.uid;
    o["ts"] = e.ts;
    o["type"] = e.type;
    o["method"] = e.method;
    o["detail"] = e.detail;
  }

  String body;
  serializeJson(doc, body);

  httpNet.setInsecure();
  HTTPClient http;
  http.setTimeout(3000);
  http.setConnectTimeout(3000);

  String url = String(SERVER_URL) + "/api/device/events";
  if (!http.begin(httpNet, url)) {
    eventUploadBackoffUntil = now + EVENT_UPLOAD_BACKOFF_MS;
    return;
  }

  http.addHeader("Content-Type", "application/json");
  http.addHeader("x-device-key", DEVICE_KEY);

  int code = http.POST(body);
  http.end();

  if (code == 200) {
    eventQueueHead = (eventQueueHead + batch) % EVENT_QUEUE_SIZE;
    eventQueueCount -= batch;
    Serial.printf("Da gui %u su kien lich su (con %u)\n", batch, eventQueueCount);
  } else {
    Serial.printf("Gui lich su loi HTTP %d, se thu lai\n", code);
    eventUploadBackoffUntil = now + EVENT_UPLOAD_BACKOFF_MS;
  }
}

// ================= LỆNH TỪ XA =================

bool parseCardUID(const String &text, byte *uid, byte &length);
bool parseFingerprintId(const String &text, uint8_t &id);
bool validNumericPin(const String &pin);
void queueRemoteFingerprintTask(bool adding, uint8_t id);

void executeRemoteCommand(const char *id, const char *cmd, JsonObjectConst args) {
  String command(cmd);
  Serial.print("Lenh tu app: ");
  Serial.println(command);

  byte cardUid[10];
  byte cardLength = 0;
  uint8_t fingerId = 0;
  int cardIndex = -1;
  char key[8];

  if (command == "unlock") {
    if (accessCycleActive) {
      publishResp(id, false, "Chu kỳ mở trước chưa kết thúc");
    } else {
      unlockDoor("App");
      publishResp(id, true, "Đã mở khóa");
    }
    return;
  }

  if (command == "lock") {
    if (isDoorOpen()) {
      publishResp(id, false, "Không thể khóa: cửa đang mở");
    } else {
      lockDoorNow();
      publishResp(id, true, "Đã khóa");
    }
    return;
  }

  if (command == "sync") {
    publishStateNow();
    publishResp(id, true, "Đã đồng bộ trạng thái");
    return;
  }

  if (command == "restart") {
    if (isDoorOpen() || accessCycleActive) {
      publishResp(id, false, "Không restart: cửa đang mở/chưa khóa");
    } else {
      remoteRestartPending = true;
      remoteRestartAt = millis() + 1500UL;
      publishResp(id, true, "ESP32 sẽ restart sau 1.5 giây");
    }
    return;
  }

  if (command == "wifi_portal") {
    startWiFiPortal();
    publishResp(id, true, "Đã mở cổng WiFi cài đặt (KhoaCua-CaiDat)");
    return;
  }

  if (command == "card_add") {
    if (pendingCardAction != 0) {
      publishResp(id, false, "Đang chờ thao tác thẻ khác");
    } else {
      pendingCardAction = 'A';
      lastActivityAt = millis();
      powerReadersOn();
      publishResp(id, true, "Đưa thẻ mới vào đầu đọc RC522");
    }
    return;
  }

  if (command == "card_remove" || command == "card_enable" || command == "card_name") {
    String uidText = args["uid"] | "";
    if (!parseCardUID(uidText, cardUid, cardLength)) {
      publishResp(id, false, "UID không hợp lệ");
      return;
    }
    cardIndex = findCard(cardUid, cardLength);
    if (cardIndex < 0) {
      publishResp(id, false, "Không tìm thấy thẻ");
      return;
    }

    if (command == "card_remove") {
      removeCard(cardUid, cardLength);
      queueHistoryEvent("card_removed", "App", uidText.c_str());
      publishResp(id, true, "Đã xóa thẻ");
    } else if (command == "card_enable") {
      savedCards[cardIndex].enabled = args["enabled"] | false;
      saveCards();
      publishResp(id, true, savedCards[cardIndex].enabled ? "Đã bật thẻ" : "Đã tắt thẻ");
    } else {
      String name = args["name"] | "";
      if (name.length() == 0 || name.length() > 16) {
        publishResp(id, false, "Tên cần 1-16 ký tự");
        return;
      }
      name.toCharArray(savedCards[cardIndex].name, sizeof(savedCards[cardIndex].name));
      saveCards();
      publishResp(id, true, "Đã lưu tên thẻ");
    }
    markStateDirty();
    return;
  }

  if (command == "fp_add" || command == "fp_remove" ||
      command == "fp_enable" || command == "fp_name") {
    String idText = String((int)(args["id"] | 0));
    if (!parseFingerprintId(idText, fingerId)) {
      publishResp(id, false, "ID vân tay phải từ 1 đến 127");
      return;
    }

    if (command == "fp_add" || command == "fp_remove") {
      queueRemoteFingerprintTask(command == "fp_add", fingerId);
      publishResp(id, true,
        command == "fp_add"
          ? "Đặt ngón tay lên cảm biến 2 lần để thêm"
          : "Đang xóa vân tay...");
    } else if (command == "fp_enable") {
      snprintf(key, sizeof(key), "fk%u", fingerId);
      preferences.putBool(key, true);
      snprintf(key, sizeof(key), "fe%u", fingerId);
      preferences.putBool(key, args["enabled"] | false);
      fingerCache[fingerId].known = true;
      fingerCache[fingerId].enabled = args["enabled"] | false;
      publishResp(id, true, args["enabled"] ? "Đã bật vân tay" : "Đã tắt vân tay");
    } else {
      String name = args["name"] | "";
      if (name.length() == 0 || name.length() > 16) {
        publishResp(id, false, "Tên cần 1-16 ký tự");
        return;
      }
      snprintf(key, sizeof(key), "fk%u", fingerId);
      preferences.putBool(key, true);
      snprintf(key, sizeof(key), "fn%u", fingerId);
      preferences.putString(key, name);
      fingerCache[fingerId].known = true;
      name.toCharArray(fingerCache[fingerId].name, sizeof(fingerCache[fingerId].name));
      publishResp(id, true, "Đã lưu tên vân tay");
    }
    markStateDirty();
    return;
  }

  if (command == "pin_door" || command == "pin_admin") {
    String pin = args["pin"] | "";
    String confirm = args["confirm"] | "";

    if (!validNumericPin(pin) || pin != confirm) {
      publishResp(id, false, "PIN sai định dạng hoặc không khớp");
      return;
    }
    if (command == "pin_admin") {
      String oldPin = args["oldPin"] | "";
      if (oldPin != adminPinCode) {
        publishResp(id, false, "Sai PIN admin hiện tại");
        return;
      }
    }
    if ((command == "pin_door" && pin.equals(adminPinCode)) ||
        (command == "pin_admin" && pin.equals(doorPinCode))) {
      publishResp(id, false, "PIN mới phải khác PIN còn lại");
      return;
    }

    if (command == "pin_door") {
      pin.toCharArray(doorPinCode, sizeof(doorPinCode));
      preferences.putString("doorPin", doorPinCode);
      queueHistoryEvent("pin_changed", "App", "PIN cửa");
      publishResp(id, true, "Đã đổi PIN cửa");
    } else {
      pin.toCharArray(adminPinCode, sizeof(adminPinCode));
      preferences.putString("adminPin", adminPinCode);
      queueHistoryEvent("pin_changed", "App", "PIN admin");
      publishResp(id, true, "Đã đổi PIN admin");
    }
    return;
  }

  publishResp(id, false, "Lệnh không hỗ trợ");
}

void queueRemoteFingerprintTask(bool adding, uint8_t id) {
  remoteFingerprintTaskPending = true;
  remoteFingerprintTaskAdd = adding;
  remoteFingerprintTaskId = id;
  lastActivityAt = millis();
  powerReadersOn();

  setAdminStatus(adding
    ? (String("Chờ AS608 sẵn sàng, thêm ID ") + id).c_str()
    : (String("Chờ AS608 sẵn sàng, xóa ID ") + id).c_str());
}

void serviceRemoteFingerprintTask() {
  if (!remoteFingerprintTaskPending) return;

  if (!readersPowered) powerReadersOn();
  if (!readersInitialized || !fingerprintReady) return;

  bool adding = remoteFingerprintTaskAdd;
  uint8_t id = remoteFingerprintTaskId;
  remoteFingerprintTaskPending = false;

  if (adding) startFingerprintEnroll(id);
  else deleteFingerprint(id);
}

// ================= WIFI + CLOUD =================

void serviceWiFiAndCloud() {
  unsigned long now = millis();

  if (wifiPortalActive) {
    wifiManager.process();

    if (now - wifiPortalStartedAt >= WIFI_PORTAL_TIMEOUT_MS) {
      wifiManager.stopConfigPortal();
      wifiPortalActive = false;
      Serial.println("Da dong cong cai dat WiFi");
    }
  }

  if (WiFi.status() == WL_CONNECTED) {
    if (!wifiWasConnected) {
      wifiWasConnected = true;
      Serial.print("Da ket noi WiFi. IP: ");
      Serial.println(WiFi.localIP());
      configTime(7 * 3600, 0, "pool.ntp.org", "time.google.com");
      markStateDirty();
    }

    if (!mqtt.connected() && now - lastMqttRetryAt >= MQTT_RETRY_MS) {
      lastMqttRetryAt = now;
      Serial.println("Dang thu ket noi MQTT...");
      connectMqtt();
    }

    if (mqtt.connected()) {
      mqtt.loop();

      if (now - lastStateHeartbeatAt >= STATE_HEARTBEAT_MS) {
        lastStateHeartbeatAt = now;
        markStateDirty();
      }

      if (stateDirty && now - lastStatePublishAt >= STATE_PUBLISH_MIN_MS) {
        publishStateNow();
      }
    }

    serviceEventUpload();
    return;
  }

  if (wifiWasConnected) {
    wifiWasConnected = false;
    Serial.println("WiFi mat ket noi");
  }

  if (mqtt.connected()) mqtt.disconnect();

  if (!wifiPortalActive && now - wifiStartedAt >= WIFI_FALLBACK_MS) {
    startWiFiPortal();
  }

  if (!wifiPortalActive && now - lastWiFiRetryAt >= WIFI_RETRY_MS) {
    lastWiFiRetryAt = now;
    WiFi.reconnect();
  }
}

void startWiFiPortal() {
  if (wifiPortalActive) return;

  wifiManager.setConfigPortalBlocking(false);
  wifiManager.setConfigPortalTimeout(300);

  Serial.println("Dang mo WiFi cai dat");
  Serial.print("Ten WiFi cai dat: ");
  Serial.println(WIFI_SETUP_SSID);
  Serial.println("Neu trang khong tu hien, mo 192.168.4.1");

  wifiManager.startConfigPortal(WIFI_SETUP_SSID, WIFI_SETUP_PASS);
  wifiPortalActive = true;
  wifiPortalStartedAt = millis();
}

// ================= LCD VÀ BUZZER =================

void wakeDisplay() {


  if (readersPowered && !lcdBacklightOn) {
    lcd.backlight();
    lcdBacklightOn = true;
  }
}

void showMessage(const char *line1, const char *line2) {
  lcd.setCursor(0, 0);
  lcd.print("                ");
  lcd.setCursor(0, 0);
  lcd.print(line1);

  lcd.setCursor(0, 1);
  lcd.print("                ");
  lcd.setCursor(0, 1);
  lcd.print(line2);



  if (readersPowered && !lcdBacklightOn) {
    lcd.backlight();
    lcdBacklightOn = true;
  }
}

void showAdminMenu() {
  wakeDisplay();
  lcd.setCursor(0, 0);
  lcd.print("A:Them the B:Xoa ");
  lcd.setCursor(0, 1);
  lcd.print("C:ThemVT D:XoaVT");

}

void playToneTimed(unsigned int frequency, unsigned long duration) {
  noTone(BUZZER_PIN);
  tone(BUZZER_PIN, frequency);
  buzzerStopAt = millis() + duration;
  buzzerStopPending = true;
}

void serviceBuzzer() {
  if (buzzerStopPending &&
      (long)(millis() - buzzerStopAt) >= 0) {
    noTone(BUZZER_PIN);
    digitalWrite(BUZZER_PIN, LOW);
    buzzerStopPending = false;
  }
}

void beepGood()  { playToneTimed(3000, 220); }
void beepBad()   { playToneTimed(2200, 500); }
void beepShort() { playToneTimed(3200, 120); }
void soundDoorOpen() { playToneTimed(2800, 300); }

bool isDoorOpen() {
  return stableDoorOpen;
}

// ================= PIN VÀ RFID =================

void loadPins() {
  String savedDoorPin = preferences.getString("doorPin", "1234");
  String savedAdminPin = preferences.getString("adminPin", "5678");

  if (savedDoorPin.length() >= 4 && savedDoorPin.length() <= 8) {
    savedDoorPin.toCharArray(doorPinCode, sizeof(doorPinCode));
  }

  if (savedAdminPin.length() >= 4 && savedAdminPin.length() <= 8) {
    savedAdminPin.toCharArray(adminPinCode, sizeof(adminPinCode));
  }
}

void loadCards() {
  preferences.begin("doorlock", false);

  savedCardCount = preferences.getUChar("cardCount", 0);
  if (savedCardCount > MAX_CARDS) savedCardCount = 0;

  size_t blobSize = (size_t)savedCardCount * sizeof(SavedCard);
  if (blobSize > 0 &&
      preferences.getBytesLength("cardsBlob") == blobSize &&
      preferences.getBytes("cardsBlob", savedCards, blobSize) == blobSize) {
    return;
  }

  // Di trú từ định dạng cũ (mỗi thẻ 4 khóa NVS) sang blob
  for (byte i = 0; i < savedCardCount; i++) {
    char lengthKey[8], uidKey[8], enabledKey[8], nameKey[8];

    snprintf(lengthKey, sizeof(lengthKey), "card%u", i);
    snprintf(uidKey, sizeof(uidKey), "uid%u", i);
    snprintf(enabledKey, sizeof(enabledKey), "ce%u", i);
    snprintf(nameKey, sizeof(nameKey), "cn%u", i);

    savedCards[i].length = preferences.getUChar(lengthKey, 0);
    if (savedCards[i].length > 10) savedCards[i].length = 0;

    preferences.getBytes(uidKey, savedCards[i].uid, 10);
    savedCards[i].enabled = preferences.getBool(enabledKey, true);

    String cardName = preferences.getString(nameKey, "");
    cardName.toCharArray(savedCards[i].name, sizeof(savedCards[i].name));

    preferences.remove(lengthKey);
    preferences.remove(uidKey);
    preferences.remove(enabledKey);
    preferences.remove(nameKey);
  }

  if (savedCardCount > 0) saveCards();
}

void saveCards() {
  preferences.putUChar("cardCount", savedCardCount);
  preferences.putBytes("cardsBlob", savedCards,
                       (size_t)savedCardCount * sizeof(SavedCard));
}

void loadFingerCache() {
  for (uint8_t id = 1; id <= 127; id++) {
    char knownKey[8], enabledKey[8], nameKey[8];
    snprintf(knownKey, sizeof(knownKey), "fk%u", id);
    snprintf(enabledKey, sizeof(enabledKey), "fe%u", id);
    snprintf(nameKey, sizeof(nameKey), "fn%u", id);

    fingerCache[id].known = preferences.getBool(knownKey, false);
    fingerCache[id].enabled = preferences.getBool(enabledKey, true);
    String name = preferences.getString(nameKey, "");
    name.toCharArray(fingerCache[id].name, sizeof(fingerCache[id].name));
  }
}

int findCard(const byte *uid, byte length) {
  for (byte i = 0; i < savedCardCount; i++) {
    if (savedCards[i].length != length) continue;

    bool same = true;
    for (byte j = 0; j < length; j++) {
      if (savedCards[i].uid[j] != uid[j]) {
        same = false;
        break;
      }
    }
    if (same) return i;
  }
  return -1;
}

bool parseCardUID(const String &text, byte *uid, byte &length) {
  byte nibbleCount = 0;
  byte byteCount = 0;
  memset(uid, 0, 10);

  for (unsigned int i = 0; i < text.length(); i++) {
    char c = text[i];
    if (c == ':' || c == '-' || c == ' ' || c == '\t') continue;

    int value = -1;
    if (c >= '0' && c <= '9') value = c - '0';
    else if (c >= 'A' && c <= 'F') value = c - 'A' + 10;
    else if (c >= 'a' && c <= 'f') value = c - 'a' + 10;
    else return false;

    if ((nibbleCount & 1) == 0) {
      if (byteCount >= 10) return false;
      uid[byteCount] = (byte)(value << 4);
    } else {
      uid[byteCount] |= (byte)value;
      byteCount++;
    }
    nibbleCount++;
  }

  if (nibbleCount == 0 || (nibbleCount & 1) || byteCount == 0) {
    return false;
  }

  length = byteCount;
  return true;
}

String cardUIDToString(const SavedCard &card) {
  String output;

  for (byte i = 0; i < card.length; i++) {
    if (card.uid[i] < 0x10) output += '0';
    output += String(card.uid[i], HEX);
    if (i + 1 < card.length) output += ':';
  }

  output.toUpperCase();
  return output;
}

bool addCard(const byte *uid, byte length) {
  if (length == 0 || length > 10 || savedCardCount >= MAX_CARDS) return false;
  if (findCard(uid, length) >= 0) return false;

  SavedCard &card = savedCards[savedCardCount];
  card.length = length;
  memset(card.uid, 0, sizeof(card.uid));
  memcpy(card.uid, uid, length);
  card.enabled = true;
  card.name[0] = '\0';

  savedCardCount++;
  saveCards();
  return true;
}

bool removeCard(const byte *uid, byte length) {
  int index = findCard(uid, length);
  if (index < 0) return false;

  for (byte i = index; i + 1 < savedCardCount; i++) {
    savedCards[i] = savedCards[i + 1];
  }

  savedCardCount--;
  memset(&savedCards[savedCardCount], 0, sizeof(SavedCard));
  saveCards();
  return true;
}

bool parseFingerprintId(const String &text, uint8_t &id) {
  if (text.length() == 0 || text.length() > 3) return false;

  for (unsigned int i = 0; i < text.length(); i++) {
    if (text[i] < '0' || text[i] > '9') return false;
  }

  int value = text.toInt();
  if (value < 1 || value > 127) return false;
  id = (uint8_t)value;
  return true;
}

bool validNumericPin(const String &pin) {
  if (pin.length() < 4 || pin.length() > 8) return false;

  for (unsigned int i = 0; i < pin.length(); i++) {
    if (pin[i] < '0' || pin[i] > '9') return false;
  }
  return true;
}

// ================= ĐẦU ĐỌC =================

void powerReadersOn() {
  if (readersPowered) return;

  digitalWrite(RELAY_READERS_PIN, RELAY_ON);
  lcd.backlight();
  lcdBacklightOn = true;


  readersPowered = true;
  readersInitialized = false;
  fingerprintReady = false;
  fingerprintTouchLatched = false;
  fingerprintBlockReported = false;

  readerStartAt = millis() + READER_START_MS;
  lastActivityAt = millis();
  Serial.println("Bat nguon dau doc");
}

void powerReadersOff() {
  if (!readersPowered) return;

  if (fingerSerialStarted) {
    fingerSerial.end();
    fingerSerialStarted = false;
  }

  digitalWrite(RELAY_READERS_PIN, RELAY_OFF);
  lcd.noBacklight();
  lcdBacklightOn = false;

  readersPowered = false;
  readersInitialized = false;
  fingerprintReady = false;
  fingerprintTouchLatched = false;
  fingerprintBlockReported = false;

  Serial.println("Tat nguon dau doc");
}

void initializeReadersWhenReady() {
  if (!readersPowered) return;

  unsigned long now = millis();
  if ((long)(now - readerStartAt) < 0) return;

  if (!readersInitialized) {
    SPI.begin(RFID_SCK, RFID_MISO, RFID_MOSI, RFID_SS);
    rfid.PCD_Init();

    fingerSerial.begin(57600, SERIAL_8N1, FINGER_RX, FINGER_TX);
    fingerSerialStarted = true;
    finger.begin(57600);

    readersInitialized = true;
    lastFingerprintVerifyAt = 0;
    Serial.println("RC522 da khoi tao");
  }

  if (!fingerprintReady &&
      (lastFingerprintVerifyAt == 0 ||
       now - lastFingerprintVerifyAt >= 1000UL)) {
    lastFingerprintVerifyAt = now;
    fingerprintReady = finger.verifyPassword();

    if (fingerprintReady) Serial.println("AS608 san sang");
    else Serial.println("AS608 chua san sang, se thu lai");
  }
}

// ================= SERVO =================

void moveServoTo(int angle) {
  servoTargetAngle = constrain(angle, 0, 180);
  servoUnlocked = (servoTargetAngle == UNLOCK_ANGLE);

  digitalWrite(RELAY_SERVO_PIN, RELAY_SERVO_ON);
  Serial.println("RELAY SERVO ON - GPIO15 HIGH");

  if (!servoPowerOn) {
    servoPowerOn = true;
    servoPowerReadyAt = millis() + SERVO_POWER_SETTLE_MS;
    servoCommandPending = true;
  } else if (servoAttached) {
    lockServo.write(servoTargetAngle);
    servoCommandPending = false;
    servoMovePendingDetach = true;
    servoDetachAt = millis() + SERVO_MOVE_MS;
  } else {
    servoCommandPending = true;
  }
}

void serviceServo() {
  unsigned long now = millis();

  if (servoCommandPending &&
      servoPowerOn &&
      (long)(now - servoPowerReadyAt) >= 0) {
    lockServo.setPeriodHertz(50);

    if (!servoAttached) {
      lockServo.attach(SERVO_PIN, 500, 2400);
      servoAttached = lockServo.attached();

      Serial.print("Servo attached: ");
      Serial.println(servoAttached ? "YES" : "NO");
    }

    if (!servoAttached) {
      servoCommandPending = false;
      servoMovePendingDetach = false;
      digitalWrite(RELAY_SERVO_PIN, RELAY_SERVO_OFF);
      servoPowerOn = false;
      Serial.println("Loi attach servo");
      return;
    }

    lockServo.write(servoTargetAngle);
    servoCommandPending = false;
    servoMovePendingDetach = true;
    servoDetachAt = now + SERVO_MOVE_MS;

    Serial.print("Servo write angle: ");
    Serial.println(servoTargetAngle);
  }

  if (servoMovePendingDetach &&
      (long)(now - servoDetachAt) >= 0) {
    if (servoAttached) {
      lockServo.detach();
      servoAttached = false;
    }

    servoMovePendingDetach = false;
    digitalWrite(RELAY_SERVO_PIN, RELAY_SERVO_OFF);
    servoPowerOn = false;
    Serial.println("Da detach servo va tat relay servo");
  }
}

// ================= MỞ / KHÓA CỬA =================

void unlockDoor(const char *method) {
  if (accessCycleActive) {
    Serial.println("Bo qua mo khoa: chu ky mo truoc chua ket thuc");
    return;
  }

  relockPending = false;
  wakeDisplay();
  lastActivityAt = millis();

  moveServoTo(UNLOCK_ANGLE);

  accessCycleActive = true;
  doorOpenedDuringCycle = isDoorOpen();
  unlockStartedAt = millis();

  if (doorOpenedDuringCycle) {
    doorOpenedAt = millis();
  }

  fingerprintTouchLatched = true;

  Serial.print("Mo khoa bang: ");
  Serial.println(method);

  showMessage("XAC THUC DUNG", method);
  beepGood();
  queueHistoryEvent("unlock", method, "");
  setStatus("Da mo khoa");
}

void lockDoorNow() {
  if (isDoorOpen()) {
    Serial.println("Khong khoa: cua dang mo");
    return;
  }

  relockPending = false;
  moveServoTo(LOCK_ANGLE);

  accessCycleActive = false;
  doorOpenedDuringCycle = false;
  doorWarningActive = false;

  Serial.println("Cua dong - da khoa");
  queueHistoryEvent("lock", "", "Servo đã khóa chốt");
  setStatus("Da khoa");

  if (adminMenuActive) showAdminMenu();
  else showMessage("Cua da dong", "Da khoa chot");
}

// ================= CẢM BIẾN CỬA =================

void updateDoorSensor() {
  bool newRawDoorOpen = digitalRead(DOOR_PIN) == HIGH;

  if (newRawDoorOpen != rawDoorOpen) {
    rawDoorOpen = newRawDoorOpen;
    doorRawChangedAt = millis();
  }

  if (rawDoorOpen != stableDoorOpen &&
      millis() - doorRawChangedAt >= DOOR_DEBOUNCE_MS) {
    stableDoorOpen = rawDoorOpen;
    wakeDisplay();

    if (stableDoorOpen) {
      Serial.println("Cam bien xac nhan cua MO");
      relockPending = false;
      soundDoorOpen();
      doorOpenedAt = millis();
      doorWarningActive = false;
      showMessage("CUA DANG MO", "Dong cua sau khi vao");

      if (accessCycleActive) {
        doorOpenedDuringCycle = true;
      }

      queueHistoryEvent("door_open", "", "Cảm biến cửa");
      setStatus("Cua dang mo");
    } else {
      Serial.println("Cam bien xac nhan cua DONG");
      doorWarningActive = false;
      beepShort();

      queueHistoryEvent("door_close", "", "Cảm biến cửa");
      setStatus("Cua da dong");

      if (accessCycleActive && doorOpenedDuringCycle) {
        relockPending = true;

        unsigned long afterClose = millis() + RELOCK_AFTER_CLOSE_MS;
        unsigned long afterServo = unlockStartedAt + SERVO_MOVE_MS;

        relockAt = (long)(afterClose - afterServo) > 0
          ? afterClose : afterServo;
      } else if (adminMenuActive) {
        showAdminMenu();
      } else {
        showMessage("Cua dang dong", "San sang");
      }
    }
  }
}

void serviceDoorTimers() {
  unsigned long now = millis();

  if (relockPending && !isDoorOpen() &&
      (long)(now - relockAt) >= 0) {
    relockPending = false;
    lockDoorNow();
    return;
  }

  if (isDoorOpen()) {
    if (now - doorOpenedAt >= DOOR_WARNING_MS &&
        (!doorWarningActive ||
         now - lastWarningAt >= WARNING_REPEAT_MS)) {
      bool firstWarning = !doorWarningActive;
      doorWarningActive = true;
      lastWarningAt = now;

      wakeDisplay();
      playToneTimed(3000, 700);
      Serial.println("CANH BAO: cua mo qua 10 giay");
      showMessage("CANH BAO!", "Cua mo qua lau");

      if (firstWarning) {
        queueHistoryEvent("warning", "", "Cửa mở quá 10 giây");
      }
    }
    return;
  }

  if (accessCycleActive && !doorOpenedDuringCycle &&
      now - unlockStartedAt >= AUTO_LOCK_MS) {
    lockDoorNow();
  }
}

// ================= RFID =================

bool readRfidCard(byte *uid, byte &length) {
  if (!rfid.PICC_IsNewCardPresent()) return false;
  if (!rfid.PICC_ReadCardSerial()) return false;

  length = rfid.uid.size;
  if (length > 10) length = 10;

  memcpy(uid, rfid.uid.uidByte, length);
  rfid.PICC_HaltA();
  rfid.PCD_StopCrypto1();
  return true;
}

void serviceRfid() {
  if (!readersInitialized) return;

  byte uid[10];
  byte length = 0;
  if (!readRfidCard(uid, length)) return;

  lastActivityAt = millis();

  SavedCard scanned;
  scanned.length = length;
  memset(scanned.uid, 0, sizeof(scanned.uid));
  memcpy(scanned.uid, uid, length);
  String uidText = cardUIDToString(scanned);

  Serial.print("The RFID: ");
  Serial.println(uidText);

  if (pendingCardAction == 'A') {
    bool ok = addCard(uid, length);

    if (ok) {
      showMessage("Da them the RFID", "The da duoc luu");
      beepGood();
      queueHistoryEvent("card_added", adminMenuActive ? "Keypad" : "App", uidText.c_str());
      setAdminStatus("Đã thêm thẻ RFID");
    } else {
      showMessage("Khong them duoc", "The trung/bo nho day");
      beepBad();
      setAdminStatus("Thêm thẻ thất bại (trùng/đầy)");
    }

    pendingCardAction = 0;
    markStateDirty();
    return;
  }

  if (pendingCardAction == 'B') {
    bool ok = removeCard(uid, length);

    if (ok) {
      showMessage("Da xoa the RFID", "The da duoc xoa");
      beepGood();
      queueHistoryEvent("card_removed", "Keypad", uidText.c_str());
      setAdminStatus("Đã xóa thẻ RFID");
    } else {
      showMessage("Khong tim thay the", "Khong xoa duoc");
      beepBad();
      setAdminStatus("Không tìm thấy thẻ");
    }

    pendingCardAction = 0;
    markStateDirty();
    return;
  }

  int index = findCard(uid, length);

  if (index >= 0 && savedCards[index].enabled) {
    String method = "RFID";
    if (savedCards[index].name[0]) {
      method += String(" - ") + savedCards[index].name;
    }
    unlockDoor(method.c_str());
  } else if (index >= 0) {
    showMessage("The da bi tat", "Tu choi truy cap");
    beepBad();
    queueHistoryEvent("denied", "RFID", (uidText + " (đã tắt)").c_str());
    setStatus("The RFID da bi tat");
  } else {
    showMessage("The khong hop le", "Tu choi truy cap");
    beepBad();
    queueHistoryEvent("denied", "RFID", uidText.c_str());
    setStatus("Tu choi truy cap");
  }
}

// ================= VÂN TAY =================

void startFingerprintEnroll(uint8_t id) {
  if (!fingerprintReady) {
    showMessage("AS608 chua san sang", "Kiem tra ket noi");
    beepBad();
    setAdminStatus("AS608 chưa sẵn sàng");
    return;
  }

  fingerprintEnrollId = id;
  fingerprintEnrollStage = 0;
  fingerprintEnrollStartedAt = millis();
  fingerprintEnrollActive = true;

  showMessage("Them van tay", "Dat ngon tay lan 1");
  setAdminStatus((String("Đang thêm vân tay ID ") + id + " — đặt ngón tay lần 1").c_str());
  markStateDirty();
}

void serviceFingerprintEnroll() {
  if (!fingerprintEnrollActive || !fingerprintReady) return;

  if (millis() - fingerprintEnrollStartedAt > 30000UL) {
    fingerprintEnrollActive = false;
    beepBad();
    setAdminStatus("Hết thời gian thêm vân tay");
    markStateDirty();

    if (adminMenuActive) showAdminMenu();
    else showMessage("Het thoi gian", "Hay thu lai");
    return;
  }

  uint8_t result = finger.getImage();

  if (fingerprintEnrollStage == 0) {
    if (result != FINGERPRINT_OK) return;

    result = finger.image2Tz(1);
    if (result != FINGERPRINT_OK) {
      showMessage("Doc loi lan 1", "Dat lai ngon tay");
      return;
    }

    fingerprintEnrollStage = 1;
    showMessage("Da doc lan 1", "Nha ngon tay");
    setAdminStatus("Đã đọc lần 1 — nhấc ngón tay");
    markStateDirty();
    return;
  }

  if (fingerprintEnrollStage == 1) {
    if (result == FINGERPRINT_NOFINGER) {
      fingerprintEnrollStage = 2;
      showMessage("Dat lai ngon tay", "Lan thu 2");
      setAdminStatus("Đặt lại ngón tay lần 2");
      markStateDirty();
    }
    return;
  }

  if (fingerprintEnrollStage == 2) {
    if (result != FINGERPRINT_OK) return;

    result = finger.image2Tz(2);
    if (result != FINGERPRINT_OK) {
      showMessage("Doc loi lan 2", "Thu lai");
      fingerprintEnrollStage = 0;
      markStateDirty();
      return;
    }

    result = finger.createModel();
    if (result != FINGERPRINT_OK) {
      fingerprintEnrollActive = false;
      beepBad();
      setAdminStatus("Vân tay không khớp khi ghi danh");
      markStateDirty();

      if (adminMenuActive) showAdminMenu();
      else showMessage("Van tay khong khop", "Thu lai tu dau");
      return;
    }

    result = finger.storeModel(fingerprintEnrollId);
    fingerprintEnrollActive = false;

    if (result == FINGERPRINT_OK) {
      char knownKey[8], enabledKey[8], nameKey[8];
      snprintf(knownKey, sizeof(knownKey), "fk%u", fingerprintEnrollId);
      snprintf(enabledKey, sizeof(enabledKey), "fe%u", fingerprintEnrollId);
      snprintf(nameKey, sizeof(nameKey), "fn%u", fingerprintEnrollId);

      preferences.putBool(knownKey, true);
      preferences.putBool(enabledKey, true);

      fingerCache[fingerprintEnrollId].known = true;
      fingerCache[fingerprintEnrollId].enabled = true;
      String fingerName = preferences.getString(nameKey, "");
      fingerName.toCharArray(fingerCache[fingerprintEnrollId].name,
                             sizeof(fingerCache[fingerprintEnrollId].name));

      beepGood();
      queueHistoryEvent("fp_added", adminMenuActive ? "Keypad" : "App",
                        (String("ID ") + fingerprintEnrollId).c_str());
      setAdminStatus((String("Đã thêm vân tay ID ") + fingerprintEnrollId).c_str());
      markStateDirty();

      if (adminMenuActive) showAdminMenu();
      else showMessage("Da them van tay", "Da luu thanh cong");
    } else {
      beepBad();
      setAdminStatus((String("Lỗi lưu vân tay: ") + result).c_str());
      markStateDirty();

      if (adminMenuActive) showAdminMenu();
      else showMessage("Luu van tay loi", "Thu lai thao tac");
    }
  }
}

void serviceFingerprintScan() {
  if (!readersPowered || !readersInitialized || !fingerprintReady) return;

  if (fingerprintEnrollActive || adminMenuActive ||
      waitingFingerprintAddId || waitingFingerprintDeleteId) {
    return;
  }

  unsigned long now = millis();
  if (now - lastFingerprintPollAt < 120UL) return;
  lastFingerprintPollAt = now;

  uint8_t result = finger.getImage();

  if (result == FINGERPRINT_NOFINGER) {
    fingerprintTouchLatched = false;
    fingerprintBlockReported = false;
    return;
  }

  if (result != FINGERPRINT_OK) return;

  lastActivityAt = now;
  if (fingerprintTouchLatched) return;

  if (accessCycleActive) {
    fingerprintTouchLatched = true;
    if (!fingerprintBlockReported) {
      Serial.println("Bo qua van tay: chu ky cua truoc chua ket thuc");
      fingerprintBlockReported = true;
    }
    return;
  }

  fingerprintTouchLatched = true;

  result = finger.image2Tz();
  if (result != FINGERPRINT_OK) {
    showMessage("Khong doc duoc", "Nha tay, thu lai");
    beepBad();
    return;
  }

  result = finger.fingerSearch();

  if (result == FINGERPRINT_OK) {
    if (finger.fingerID > 127 || !fingerCache[finger.fingerID].enabled) {
      showMessage("Van tay da bi tat", "Tu choi truy cap");
      beepBad();
      queueHistoryEvent("denied", "Vân tay",
                        (String("ID ") + finger.fingerID + " (đã tắt)").c_str());
      setStatus("Van tay da bi tat");
      return;
    }

    String method = "Van tay";
    String name = fingerCache[finger.fingerID].name;
    if (name.length()) method += String(" - ") + name;

    unlockDoor(method.c_str());
  } else {
    showMessage("Van tay sai", "Nha tay, thu lai");
    beepBad();
    queueHistoryEvent("denied", "Vân tay", "Không nhận diện được");
    setStatus("Tu choi truy cap");
  }
}

void deleteFingerprint(uint8_t id) {
  if (!fingerprintReady) {
    showMessage("AS608 chua san sang", "Kiem tra ket noi");
    beepBad();
    setAdminStatus("AS608 chưa sẵn sàng để xóa");
    return;
  }

  uint8_t result = finger.deleteModel(id);

  if (result == FINGERPRINT_OK) {
    char knownKey[8], enabledKey[8], nameKey[8];
    snprintf(knownKey, sizeof(knownKey), "fk%u", id);
    snprintf(enabledKey, sizeof(enabledKey), "fe%u", id);
    snprintf(nameKey, sizeof(nameKey), "fn%u", id);

    preferences.remove(knownKey);
    preferences.remove(enabledKey);
    preferences.remove(nameKey);

    if (id <= 127) {
      fingerCache[id].known = false;
      fingerCache[id].enabled = true;
      fingerCache[id].name[0] = '\0';
    }

    beepGood();
    queueHistoryEvent("fp_removed", adminMenuActive ? "Keypad" : "App",
                      (String("ID ") + id).c_str());
    setAdminStatus((String("Đã xóa vân tay ID ") + id).c_str());
    markStateDirty();

    if (adminMenuActive) showAdminMenu();
    else showMessage("Da xoa van tay", "ID da duoc xoa");
  } else {
    beepBad();
    setAdminStatus((String("Xóa vân tay lỗi: ") + result).c_str());

    if (adminMenuActive) showAdminMenu();
    else showMessage("Xoa that bai", "Kiem tra lai ID");
  }
}

// ================= KEYPAD VÀ PIN =================

void clearInput() {
  inputLength = 0;
  inputCode[0] = '\0';
}

void beginPinChange(char target) {
  pinChangeTarget = target;
  pinChangeStage = 1;
  clearInput();
  adminMenuLastActionAt = millis();

  if (target == 'D') showMessage("Nhap PIN cua moi", "4-8 so, bam #");
  else showMessage("Nhap PIN admin moi", "4-8 so, bam #");
}

bool servicePinChangeKey(char key) {
  if (pinChangeStage == 0) return false;

  adminMenuLastActionAt = millis();

  if (key == '*') {
    pinChangeStage = 0;
    pinChangeTarget = 0;
    pendingNewPin[0] = '\0';
    clearInput();
    showAdminMenu();
    return true;
  }

  if (key >= '0' && key <= '9') {
    if (inputLength < 8) {
      inputCode[inputLength++] = key;
      inputCode[inputLength] = '\0';
      char shown[17];
      snprintf(shown, sizeof(shown), "PIN: %s", inputCode);

      showMessage(pinChangeStage == 1 ? "Nhap PIN moi" : "Nhap lai PIN",
            shown);
    }
    return true;
  }

  if (key != '#') return true;
  inputCode[inputLength] = '\0';

  if (pinChangeStage == 1) {
    if (inputLength < 4 || inputLength > 8) {
      clearInput();
      showMessage("PIN can 4-8 so", "Nhap lai PIN moi");
      return true;
    }

    const char *otherPin =
      pinChangeTarget == 'D' ? adminPinCode : doorPinCode;

    if (strcmp(inputCode, otherPin) == 0) {
      clearInput();
      showMessage("PIN phai khac PIN kia", "Nhap PIN moi");
      return true;
    }

    strcpy(pendingNewPin, inputCode);
    clearInput();
    pinChangeStage = 2;
    showMessage("Nhap lai PIN moi", "Bam # de xac nhan");
    return true;
  }

  if (strcmp(inputCode, pendingNewPin) != 0) {
    clearInput();
    pinChangeStage = 1;
    showMessage("PIN khong khop", "Nhap lai PIN moi");
    return true;
  }

  if (pinChangeTarget == 'D') {
    strcpy(doorPinCode, pendingNewPin);
    preferences.putString("doorPin", doorPinCode);
    showMessage("Da doi PIN cua", "PIN moi da luu");
    queueHistoryEvent("pin_changed", "Keypad", "PIN cửa");
  } else {
    strcpy(adminPinCode, pendingNewPin);
    preferences.putString("adminPin", adminPinCode);
    showMessage("Da doi PIN admin", "PIN moi da luu");
    queueHistoryEvent("pin_changed", "Keypad", "PIN admin");
  }

  beepGood();
  pinChangeStage = 0;
  pinChangeTarget = 0;
  pendingNewPin[0] = '\0';
  clearInput();
  adminMenuLastActionAt = millis();
  return true;
}

void handleAdminMenuKey(char key) {
  adminMenuLastActionAt = millis();

  if (key == '1') {
    startWiFiPortal();
    showMessage("Mo WiFi cai dat", "Xem Serial/IP");
  } else if (key == 'A') {
    pendingCardAction = 'A';
    showMessage("Them the RFID", "Hay quet the");
  } else if (key == 'B') {
    pendingCardAction = 'B';
    showMessage("Xoa the RFID", "Quet the can xoa");
  } else if (key == 'C') {
    waitingFingerprintAddId = true;
    fingerprintIdLength = 0;
    fingerprintIdInput[0] = '\0';
    showMessage("Them VT: nhap ID", "Nhap 1-127 roi #");
  } else if (key == 'D') {
    waitingFingerprintDeleteId = true;
    fingerprintIdLength = 0;
    fingerprintIdInput[0] = '\0';
    showMessage("Xoa VT: nhap ID", "Nhap ID roi bam #");
  }
}

void submitFingerprintId() {
  if (fingerprintIdLength == 0) {
    showMessage("Nhap ID van tay", "Sau do bam #");
    return;
  }

  fingerprintIdInput[fingerprintIdLength] = '\0';
  int id = atoi(fingerprintIdInput);
  bool adding = waitingFingerprintAddId;

  waitingFingerprintAddId = false;
  waitingFingerprintDeleteId = false;
  fingerprintIdLength = 0;
  fingerprintIdInput[0] = '\0';
  adminMenuLastActionAt = millis();

  if (id < 1 || id > 127) {
    showMessage("ID khong hop le", "Nhap tu 1 den 127");
    beepBad();
    return;
  }

  if (adding) startFingerprintEnroll((uint8_t)id);
  else deleteFingerprint((uint8_t)id);
}

void submitKeypadInput() {
  inputCode[inputLength] = '\0';

  if (strcmp(inputCode, adminPinCode) == 0) {
    pinFailCount = 0;
    adminMenuActive = true;
    adminMenuLastActionAt = millis();
    clearInput();
    beepGood();
    showAdminMenu();
    return;
  }

  if (strcmp(inputCode, doorPinCode) == 0) {
    pinFailCount = 0;
    clearInput();
    unlockDoor("PIN");
  } else {
    clearInput();
    pinFailCount++;
    if (pinFailCount >= PIN_FAIL_LIMIT) {
      pinFailCount = 0;
      pinLockoutUntil = millis() + PIN_LOCKOUT_MS;
      showMessage("Sai 5 lan", "Khoa 30 giay");
      beepBad();
      queueHistoryEvent("denied", "PIN", "Sai 5 lần, khóa 30 giây");
      setStatus("Tam khoa nhap PIN");
      return;
    }
    showMessage("Sai mat khau", "Thu lai");
    beepBad();
    queueHistoryEvent("denied", "PIN", "Sai mã PIN");
    setStatus("Tu choi truy cap");
  }
}

void serviceKeypad() {
  char key = keypad.getKey();
  if (!key) return;

  wakeDisplay();
  lastActivityAt = millis();
  powerReadersOn();

  if (servicePinChangeKey(key)) {
    beepShort();
    return;
  }

  if (waitingFingerprintAddId || waitingFingerprintDeleteId) {
    adminMenuLastActionAt = millis();

    if (key == '*') {
      waitingFingerprintAddId = false;
      waitingFingerprintDeleteId = false;
      fingerprintIdLength = 0;
      fingerprintIdInput[0] = '\0';
      beepShort();
      showAdminMenu();
      return;
    }

    if (key == '#') {
      beepShort();
      submitFingerprintId();
      return;
    }

    if (key >= '0' && key <= '9' && fingerprintIdLength < 3) {
      beepShort();
      fingerprintIdInput[fingerprintIdLength++] = key;
      fingerprintIdInput[fingerprintIdLength] = '\0';
      showMessage("Nhap ID van tay", fingerprintIdInput);
    }
    return;
  }

  if (adminMenuActive) {
    adminMenuLastActionAt = millis();

    if (key == '*') {
      beepShort();
      if (pendingCardAction != 0) {
        pendingCardAction = 0;
        showAdminMenu();
      } else {
        adminMenuActive = false;
        clearInput();
        showMessage("Da thoat admin", "Nhap PIN / quet");
      }
      return;
    }

    if (key == '#') {
      beepShort();
      beginPinChange('D');
      return;
    }

    if (key == '0') {
      beepShort();
      beginPinChange('A');
      return;
    }

    if (key == '1' || key == 'A' || key == 'B' ||
        key == 'C' || key == 'D') {
      beepShort();
      handleAdminMenuKey(key);
    }
    return;
  }

  if ((long)(pinLockoutUntil - millis()) > 0) {
    showMessage("Dang tam khoa", "Thu lai sau");
    beepShort();
    return;
  }

  if (key == '*') {
    clearInput();
    showMessage("Da xoa noi dung", "Nhap ma PIN");
    beepShort();
    return;
  }

  if (key == '#') {
    submitKeypadInput();
    return;
  }

  if (key >= 'A' && key <= 'D') {
    showMessage("Nhap PIN admin", "Roi chon chuc nang");
    return;
  }

  if (key >= '0' && key <= '9' &&
      inputLength < sizeof(inputCode) - 1) {
    inputCode[inputLength++] = key;
    inputCode[inputLength] = '\0';

    char shown[17];
    snprintf(shown, sizeof(shown), "PIN: %s", inputCode);

    showMessage("Nhap ma PIN", shown);
  }
}

// ================= PIR, RESTART =================

void serviceMotionSensor() {
  bool pirHigh = digitalRead(PIR_PIN) == HIGH;

  if (pirHigh && !pirWasHigh) {
    lastActivityAt = millis();
    powerReadersOn();
    Serial.println("PIR phat hien chuyen dong");
  }
  pirWasHigh = pirHigh;

  bool waitingForFingerprintId =
    waitingFingerprintAddId || waitingFingerprintDeleteId;

  if (READER_IDLE_MS > 0 &&
      readersPowered &&
      !fingerprintEnrollActive &&
      !remoteFingerprintTaskPending &&
      pendingCardAction == 0 &&
      !waitingForFingerprintId &&
      pinChangeStage == 0 &&
      millis() - lastActivityAt >= READER_IDLE_MS) {
    powerReadersOff();
  }
}

void serviceAdminMenuTimeout() {
  if (!adminMenuActive ||
      millis() - adminMenuLastActionAt < ADMIN_MENU_TIMEOUT_MS) {
    return;
  }

  adminMenuActive = false;
  pendingCardAction = 0;
  waitingFingerprintAddId = false;
  waitingFingerprintDeleteId = false;
  pinChangeStage = 0;
  pinChangeTarget = 0;
  pendingNewPin[0] = '\0';
  fingerprintIdLength = 0;
  fingerprintIdInput[0] = '\0';
  clearInput();
  showMessage("Het phien admin", "Nhap lai PIN");
}

void serviceRemoteRestart() {
  if (remoteRestartPending &&
      (long)(millis() - remoteRestartAt) >= 0) {
    remoteRestartPending = false;
    ESP.restart();
  }
}

// ================= SETUP =================

void setup() {
  Serial.begin(115200);

  pinMode(DOOR_PIN, INPUT_PULLUP);
  pinMode(PIR_PIN, INPUT);

  pinMode(RELAY_SERVO_PIN, OUTPUT);
  digitalWrite(RELAY_SERVO_PIN, RELAY_SERVO_OFF);

  pinMode(RELAY_READERS_PIN, OUTPUT);
  digitalWrite(RELAY_READERS_PIN, RELAY_OFF);

  pinMode(BUZZER_PIN, OUTPUT);
  digitalWrite(BUZZER_PIN, LOW);

  Wire.begin(LCD_SDA, LCD_SCL);
  lcd.init();
  lcd.noBacklight();
  lcdBacklightOn = false;

  loadCards();
  loadPins();
  loadFingerCache();

  snprintf(bootId, sizeof(bootId), "%08x", (uint32_t)esp_random());

  topicBase = String("khoa-cua/") + DEVICE_ID;
  topicCmd = topicBase + "/cmd";
  topicResp = topicBase + "/resp";
  topicState = topicBase + "/state";
  topicOnline = topicBase + "/online";
  topicEvent = topicBase + "/event";

  rawDoorOpen = digitalRead(DOOR_PIN) == HIGH;
  stableDoorOpen = rawDoorOpen;
  doorRawChangedAt = millis();

  lastActivityAt = millis();


  if (isDoorOpen()) {
    Serial.println("Khoi dong khi cua mo - cho cua dong roi khoa");
    accessCycleActive = true;
    doorOpenedDuringCycle = true;
    unlockStartedAt = millis();
    doorOpenedAt = millis();
  } else {
    moveServoTo(LOCK_ANGLE);
  }

  WiFi.mode(WIFI_STA);
  WiFi.begin();
  esp_wifi_set_ps(WIFI_PS_MIN_MODEM);

  mqttNet.setInsecure();
  mqtt.setServer(MQTT_HOST, MQTT_PORT);
  mqtt.setCallback(mqttCallback);
  mqtt.setBufferSize(20480);
  mqtt.setKeepAlive(30);
  mqtt.setSocketTimeout(2);

  wifiStartedAt = millis();
  lastWiFiRetryAt = millis();
  lastMqttRetryAt = millis() - MQTT_RETRY_MS;

  wifiManager.setConfigPortalBlocking(false);
  wifiManager.setConfigPortalTimeout(300);

  Serial.println("He thong khoa cua da khoi dong (khong dung Blynk)");
  Serial.print("So the RFID da luu: ");
  Serial.println(savedCardCount);
  Serial.println("Dang ket noi WiFi/MQTT");

  showMessage("KHOA CUA ESP32", "Dang khoi dong");

  powerReadersOn();
}

// ================= LOOP =================

void loop() {
  serviceWiFiAndCloud();

  updateDoorSensor();
  serviceDoorTimers();

  serviceMotionSensor();
  initializeReadersWhenReady();
  serviceRemoteFingerprintTask();

  serviceKeypad();

  if (readersPowered && readersInitialized) {
    serviceRfid();
    serviceFingerprintEnroll();
    serviceFingerprintScan();
  }

  serviceAdminMenuTimeout();

  serviceServo();
  serviceBuzzer();
  serviceRemoteRestart();
}