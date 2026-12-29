// Cracktern 랜턴 손잡이 (ESP32). 추가 라이브러리 없음. 보드 패키지는 esp32 3.x
// PC → 랜턴  C <표시등> <방향 떨림> <한 번 떨림>
// 랜턴 → PC  Y <각도>    초당 50번
//            R           막 켜짐
#include <Wire.h>

#include "config.h"
#include "lantern_logic.h"

#if !PINS_CONFIRMED
#error "config.h의 핀 번호를 실제 배선과 맞춘 뒤 PINS_CONFIRMED를 1로 바꾸세요"
#endif

static LanternLogic logic;
static YawTracker tracker;
static bool imuOk = false;

static bool writeReg(uint8_t reg, uint8_t value) {
  Wire.beginTransmission(MPU_ADDRESS);
  Wire.write(reg);
  Wire.write(value);
  return Wire.endTransmission() == 0;
}

static bool startImu() {
  return writeReg(0x6B, 0x01)      // 깨우기
         && writeReg(0x1A, 0x03)   // 44Hz 저역 통과. 진동 모터의 떨림을 거른다
         && writeReg(0x1B, 0x08)   // 자이로 ±500도/초
         && writeReg(0x1C, 0x08);  // 가속도 ±4g
}

static bool readImu(float dt) {
  Wire.beginTransmission(MPU_ADDRESS);
  Wire.write(0x3B);
  if (Wire.endTransmission(false) != 0) return false;
  if (Wire.requestFrom(MPU_ADDRESS, 14) != 14) return false;
  int16_t v[7];
  for (int16_t& x : v) {
    const uint8_t hi = Wire.read(), lo = Wire.read();
    x = int16_t(hi << 8 | lo);
  }
  tracker.update(v[0] / 8192.0f, v[1] / 8192.0f, v[2] / 8192.0f,
                 v[4] / 65.5f, v[5] / 65.5f, v[6] / 65.5f, dt);
  return true;
}

static void updateImu(uint32_t now) {
  static uint32_t lastUs = 0, retry = 0, sent = 0;
  if (!imuOk) {  // 선이 빠졌다가 다시 꽂혀도 이어서 쓴다
    if (now - retry < 1000) return;
    retry = now;
    imuOk = startImu();
    lastUs = micros();
    return;
  }
  const uint32_t us = micros();
  if (us - lastUs < 5000) return;
  const float dt = (us - lastUs) * 1e-6f;
  lastUs = us;
  if (!readImu(dt)) {
    imuOk = false;
    return;
  }
  if (tracker.ready() && now - sent >= 20) {
    sent = now;
    Serial.print("Y ");
    Serial.println(tracker.yaw(), 2);
  }
}

static void readSerial(uint32_t now) {
  static char line[32];
  static size_t n = 0;
  static bool overflow = false;
  while (Serial.available()) {
    const char c = Serial.read();
    if (c == '\n') {
      line[n] = 0;
      if (!overflow) logic.feed(line, now);
      n = 0;
      overflow = false;
    } else if (n < sizeof(line) - 1) {
      line[n++] = c;
    } else {
      overflow = true;
    }
  }
}

static void setLed(const LanternOut& o) {
  static uint32_t was = 0xFFFFFFFF;
  const uint32_t c = uint32_t(o.r) << 16 | uint32_t(o.g) << 8 | o.b;
  if (c == was) return;
  was = c;
  rgbLedWrite(PIN_LED, o.r, o.g, o.b);  // 첫 번째 LED 하나만 쓴다
}

void setup() {
  pinMode(PIN_VIBRATION, OUTPUT);
  digitalWrite(PIN_VIBRATION, LOW);
  Serial.begin(115200);
#if ARDUINO_USB_CDC_ON_BOOT
  Serial.setTxTimeoutMs(0);  // PC가 안 읽어도 멈추지 않게
#endif
  Wire.begin(PIN_SDA, PIN_SCL, 400000);
  Wire.setTimeOut(10);
  Serial.println("\nR");  // 켜질 때 섞여 나온 글자와 줄을 나눈다
}

void loop() {
  const uint32_t now = millis();
  readSerial(now);
  updateImu(now);
  const LanternOut o = logic.output(now);
  setLed(o);
  digitalWrite(PIN_VIBRATION, o.vibration);
  delay(1);
}
