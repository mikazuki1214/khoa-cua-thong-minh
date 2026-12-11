// Sketch xóa toàn bộ vân tay trên cảm biến AS608
// Nạp vào ESP32, mở Serial Monitor 115200 để xem kết quả
// Sau khi xóa xong, nạp lại firmware chính

#include <Adafruit_Fingerprint.h>

#define FINGER_RX 39
#define FINGER_TX 0

HardwareSerial fingerSerial(2);
Adafruit_Fingerprint finger(&fingerSerial);

void setup() {
  Serial.begin(115200);
  delay(1000);
  Serial.println("=== XOA TOAN BO VAN TAY AS608 ===");
  Serial.println();

  fingerSerial.begin(57600, SERIAL_8N1, FINGER_RX, FINGER_TX);
  finger.begin(57600);

  Serial.print("Dang ket noi AS608...");
  if (!finger.verifyPassword()) {
    Serial.println();
    Serial.println("KHONG KET NOI DUOC AS608!");
    Serial.println("Kiem tra day: ESP32 GPIO39 (RX) <-> AS608 TX, GPIO0 (TX) <-> AS608 RX");
    while (1) delay(1000);
  }
  Serial.println(" OK");
  Serial.println();

  Serial.println("Dang xoa toan bo van tay...");
  uint8_t result = finger.emptyDatabase();

  if (result == FINGERPRINT_OK) {
    Serial.println();
    Serial.println("========================================");
    Serial.println("  DA XOA THANH CONG TOAN BO VAN TAY!");
    Serial.println("========================================");
    Serial.println();
    Serial.println("Ban co the nap lai firmware chinh bay gio.");
  } else {
    Serial.print("LOI! Ma loi: ");
    Serial.println(result);
  }

  // Dem so van tay con lai (nen = 0)
  Serial.println();
  Serial.print("Kiem tra so van tay con lai: ");
  result = finger.getTemplateCount();
  if (result == FINGERPRINT_OK) {
    Serial.print(finger.templateCount);
    Serial.println(" van tay");
  }
}

void loop() {
  delay(5000);
  Serial.println("Da xong. Nap lai firmware chinh de su dung.");
}
