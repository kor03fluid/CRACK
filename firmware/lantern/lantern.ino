// Cracktern 랜턴 손잡이 (ESP32, ESP32-C3, ESP32-S3). 추가 라이브러리 없음. 보드 패키지는 esp32 3.x
// PC → 랜턴  C <표시등> <방향 떨림> <한 번 떨림>
//            T           자가 점검 (BOOT 단추를 눌러도 된다)
//            ?           상태 보기
// 랜턴 → PC  Y <각도>    초당 50번
//            R           막 켜졌거나 자이로가 끊겼다 돌아옴. 앞의 각도와 이어지지 않는다
//            # <글>      사람이 읽는 줄. PC 프로그램은 무시한다
#include <Wire.h>

#include "config.h"
#include "lantern_logic.h"

#if !PINS_CONFIRMED
#error "config.h의 핀 번호를 실제 배선과 맞춘 뒤 PINS_CONFIRMED를 1로 바꾸세요"
#endif

static LanternLogic logic;
static YawTracker tracker;
static bool imuOk = false;
static uint8_t imuAddress = 0, imuId = 0;

static bool writeReg(uint8_t reg, uint8_t value) {
  Wire.beginTransmission(imuAddress);
  Wire.write(reg);
  Wire.write(value);
  return Wire.endTransmission() == 0;
}

static bool readRegs(uint8_t reg, uint8_t* out, size_t n) {
  Wire.beginTransmission(imuAddress);
  Wire.write(reg);
  if (Wire.endTransmission(false) != 0) return false;
  if (Wire.requestFrom(imuAddress, n) != n) return false;
  for (size_t i = 0; i < n; i++) out[i] = Wire.read();
  return true;
}

static const uint8_t IMU_SETUP[][2] = {
    {0x6B, 0x01},   // 깨우기
    {0x1A, 0x03},   // 44Hz 저역 통과. 진동 모터의 떨림을 거른다
    {0x1B, 0x10},   // 자이로 ±1000도/초. 손목을 빨리 돌려도 넘치지 않게
    {0x1C, 0x08}};  // 가속도 ±4g

static bool startImu() {
  for (const uint8_t address : {0x68, 0x69}) {  // AD0 핀이 LOW면 0x68, HIGH면 0x69
    imuAddress = address;
    if (!readRegs(0x75, &imuId, 1)) continue;
    bool ok = true;
    for (const auto& s : IMU_SETUP) ok = ok && writeReg(s[0], s[1]);
    if (ok) return true;
  }
  imuAddress = 0;
  return false;
}

// 전원이 잠깐 흔들리면 센서만 다시 켜져 잠들거나 눈금이 바뀐다. 읽기는 되므로 설정을 다시 읽어 봐야 안다
static bool imuKeptSetup() {
  for (const auto& s : IMU_SETUP) {
    uint8_t v;
    if (!readRegs(s[0], &v, 1) || v != s[1]) return false;
  }
  return true;
}

static bool readImu(float dt) {
  uint8_t b[14];
  if (!readRegs(0x3B, b, sizeof(b))) return false;
  int16_t v[7];
  for (int i = 0; i < 7; i++) v[i] = int16_t(b[2 * i] << 8 | b[2 * i + 1]);
  tracker.update(v[0] / 8192.0f, v[1] / 8192.0f, v[2] / 8192.0f,
                 v[4] / 32.8f, v[5] / 32.8f, v[6] / 32.8f, dt);
  return true;
}

// 각도 한 줄을 통째로 보내거나 아예 안 보낸다. PC가 안 읽을 때 멈추거나 숫자가 중간에 잘리지 않게
static void sendYaw() {
  char line[24];
  const int n = snprintf(line, sizeof(line), "Y %.2f\n", tracker.yaw());
  if (Serial.availableForWrite() >= n) Serial.print(line);
}

static void updateImu(uint32_t now) {
  static uint32_t lastUs = 0, retry = 0, sent = 0, checked = 0;
  if (!imuOk) {  // 선이 빠졌다가 다시 꽂혀도 이어서 쓴다
    if (retry && now - retry < 1000) return;
    retry = now | 1;
    imuOk = startImu();
    if (!imuOk) return;
    tracker.resume();
    Serial.print("\nR\n");  // 끊긴 동안 돌아간 각도는 모르므로 PC가 표식으로 다시 맞추게 한다
    lastUs = micros();
    checked = now;
    return;
  }
  const uint32_t us = micros();
  if (us - lastUs < 5000) return;
  const float dt = (us - lastUs) * 1e-6f;
  lastUs = us;
  if (now - checked >= 250) {
    checked = now;
    imuOk = imuKeptSetup();
  }
  if (!imuOk || !readImu(dt)) {
    imuOk = false;
    return;
  }
  if (tracker.ready() && now - sent >= 20) {
    sent = now;
    sendYaw();
  }
}

static void printStatus() {
  char line[96];
  if (imuOk) {
    snprintf(line, sizeof(line), "# gyro ok, address 0x%02X, id 0x%02X, bias %s, yaw %.1f\n",
             imuAddress, imuId, tracker.biased() ? "learned" : "not yet (keep still)", tracker.yaw());
  } else {
    snprintf(line, sizeof(line), "# gyro NOT found: check 3V3, GND, SDA=%d, SCL=%d\n", PIN_SDA, PIN_SCL);
  }
  Serial.print(line);
}

static void startTest(uint32_t now) {
  logic.startTest(now);
  Serial.print("# test: red, green, blue, white, 2 short buzzes, 1 long buzz\n");
  printStatus();
}

static void readSerial(uint32_t now) {
  static char line[32];
  static size_t n = 0;
  static bool overflow = false;
  while (Serial.available()) {
    const char c = Serial.read();
    if (c == '\n') {
      if (n && line[n - 1] == '\r') n--;
      line[n] = 0;
      if (!overflow) {
        if (!strcmp(line, "T")) startTest(now);
        else if (!strcmp(line, "?")) printStatus();
        else logic.feed(line, now);
      }
      n = 0;
      overflow = false;
    } else if (n < sizeof(line) - 1) {
      line[n++] = c;
    } else {
      overflow = true;
    }
  }
}

static void readButton(uint32_t now) {
#if PIN_BUTTON >= 0
  static bool was = false;
  static uint32_t changed = 0;
  const bool pressed = digitalRead(PIN_BUTTON) == LOW;
  if (pressed == was || now - changed < 50) return;
  was = pressed;
  changed = now;
  if (pressed) startTest(now);
#endif
}

static void setOutputs(const LanternOut& o) {
  static uint32_t color = 0xFFFFFFFF;
  static bool vibration = false;
  const uint32_t c = uint32_t(o.r) << 16 | uint32_t(o.g) << 8 | o.b;
  if (c != color) {
    color = c;
    rgbLedWrite(PIN_LED, o.r, o.g, o.b);  // 첫 번째 LED 하나만 쓴다
  }
  if (o.vibration != vibration) {
    vibration = o.vibration;
    analogWrite(PIN_VIBRATION, vibration ? VIBRATION_STRENGTH : 0);
  }
}

void setup() {
  pinMode(PIN_VIBRATION, OUTPUT);
  digitalWrite(PIN_VIBRATION, LOW);
#if PIN_BUTTON >= 0
  pinMode(PIN_BUTTON, INPUT_PULLUP);
#endif
  Serial.begin(115200);
#if ARDUINO_USB_CDC_ON_BOOT
  Serial.setTxTimeoutMs(0);  // PC가 안 읽어도 멈추지 않게
#endif
  Wire.begin(PIN_SDA, PIN_SCL, 400000);
  Wire.setTimeOut(10);
  Serial.print("\nR\n");  // 켜질 때 섞여 나온 글자와 줄을 나눈다
  enableLoopWDT();        // 프로그램이 멈추면 보드를 다시 켠다. 모터가 켜진 채 굳지 않게
}

void loop() {
  const uint32_t now = millis();
  readSerial(now);
  readButton(now);
  updateImu(now);
  setOutputs(logic.output(now));
  delay(1);
}
