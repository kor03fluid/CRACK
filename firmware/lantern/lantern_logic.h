// 신호 → 표시등, 진동. 자이로 → 돌아간 각도. 보드 없이 시험할 수 있게 하드웨어 호출을 넣지 않는다.
#pragma once
#include <math.h>
#include <stdint.h>
#include <stdio.h>

struct LanternOut {
  uint8_t r, g, b;
  bool vibration;
};

class LanternLogic {
 public:
  static constexpr uint32_t LOST_MS = 1500;  // 이 시간 동안 신호가 없으면 고장

  // "C <표시등> <방향 떨림> <한 번 떨림>". 깨진 줄은 신호로 치지 않고 false
  bool feed(const char* line, uint32_t now) {
    int led, aim, pulse;
    char extra;
    if (sscanf(line, "C %d %d %d %c", &led, &aim, &pulse, &extra) != 3) return false;
    if (led < 0 || led > 4 || aim < 0 || aim > 1 || pulse < 0 || pulse > 2) return false;
    led_ = led;
    if (aim && !aim_) aimStart_ = now;
    aim_ = aim;
    if (pulse) {
      pulse_ = pulse;
      pulseStart_ = now;
    }
    last_ = now;
    seen_ = true;
    testing_ = false;  // PC 신호가 자가 점검보다 먼저다
    return true;
  }

  // 자가 점검: 빨강, 초록, 파랑, 하양을 0.5초씩, 이어서 짧게 두 번과 길게 한 번 떤다
  void startTest(uint32_t now) {
    testing_ = true;
    testStart_ = now;
  }

  LanternOut output(uint32_t now) {
    LanternOut o = {0, 0, 0, false};
    if (testing_) {
      const uint32_t t = now - testStart_;
      if (t < 500) o.r = 40;
      else if (t < 1000) o.g = 40;
      else if (t < 1500) o.b = 40;
      else if (t < 2000) o.r = o.g = o.b = 24;
      o.vibration = (t >= 2000 && t < 2120) || (t >= 2240 && t < 2360) || (t >= 3000 && t < 4000);
      if (t < 4300) return o;
      testing_ = false;
    }
    if (!seen_ || now - last_ > LOST_MS || led_ == 4) {  // 고장: 빨강 깜빡임. 떨림은 빠진 곳 안내와 헷갈리므로 끈다
      aim_ = false;
      pulse_ = 0;
      if ((seen_ || now > LOST_MS) && now % 600 < 300) o.r = 40;
      return o;
    }
    switch (led_) {  // 랜턴 빛을 방해하지 않게 어둡게 켠다
      case 1: o.b = 40; break;
      case 2: o.r = 40; o.g = 24; break;
      case 3: o.r = o.g = o.b = 24; break;
    }
    const uint32_t t = now - pulseStart_;
    if (pulse_ == 1) {  // 짧게 두 번
      o.vibration = t < 120 || (t >= 240 && t < 360);
      if (t >= 600) pulse_ = 0;
    } else if (pulse_ == 2) {  // 길게
      o.vibration = t < 1000;
      if (t >= 1300) pulse_ = 0;
    } else if (aim_) {  // 그쪽을 향할 때까지 끊어서
      o.vibration = (now - aimStart_) % 500 < 180;
    }
    return o;
  }

 private:
  int led_ = 0, pulse_ = 0;
  bool aim_ = false, seen_ = false, testing_ = false;
  uint32_t last_ = 0, aimStart_ = 0, pulseStart_ = 0, testStart_ = 0;
};

// 랜턴을 어떻게 기울여 들어도 수평으로 돌아간 각도만 잰다. 중력 방향을 축으로 자이로 값을 더한다.
class YawTracker {
 public:
  // 가속도는 g, 자이로는 도/초, dt는 초. 센서 축은 어느 방향이든 된다
  void update(float ax, float ay, float az, float gx, float gy, float gz, float dt) {
    if (dt <= 0 || dt > 0.2f) return;  // 읽기가 끊긴 뒤 한꺼번에 더하지 않는다
    const float gyro[3] = {gx, gy, gz}, accel[3] = {ax, ay, az};
    float n2 = 0;
    for (float a : accel) n2 += a * a;
    if (!ready_) {
      if (n2 < 0.25f) return;
      for (int i = 0; i < 3; i++) up_[i] = accel[i];
      ready_ = true;
    }
    trackBias(gyro, dt);
    float w[3];
    for (int i = 0; i < 3; i++) w[i] = gyro[i] - bias_[i];

    // 중력 방향은 자이로로 돌리고, 흔들리지 않을 때(약 1g) 가속도로 조금씩 맞춘다
    const float k = 0.0174533f * dt;
    const float turned[3] = {up_[0] + k * (up_[1] * w[2] - up_[2] * w[1]),
                             up_[1] + k * (up_[2] * w[0] - up_[0] * w[2]),
                             up_[2] + k * (up_[0] * w[1] - up_[1] * w[0])};
    const float mix = n2 > 0.81f && n2 < 1.21f ? dt / 0.5f : 0.0f;
    float len = 0;
    for (int i = 0; i < 3; i++) {
      up_[i] = turned[i] + (mix < 1 ? mix : 1) * (accel[i] - turned[i]);
      len += up_[i] * up_[i];
    }
    len = sqrtf(len);
    float rate = 0;
    for (int i = 0; i < 3; i++) {
      up_[i] /= len;
      rate += w[i] * up_[i];
    }
    yaw_ += rate * dt;
  }

  // 센서가 끊겼다 돌아왔을 때. 그동안 기울기가 바뀌었을 수 있어 중력 방향은 새로 잡고, 배운 치우침은 그대로 쓴다
  void resume() {
    ready_ = false;
    time_ = 0;
    count_ = 0;
    for (float& s : sum_) s = 0;
  }

  bool biased() const { return biased_; }
  float yaw() const { return yaw_; }  // 도. 위에서 볼 때 반시계 방향이 +
  bool ready() const { return ready_; }

 private:
  // 값이 거의 그대로면 회전이 아니라 센서의 치우침이다. 천천히 고르게 돌리는 것과 헷갈리지 않게,
  // 이미 아는 치우침과 많이 다르면 1초가 아니라 4초 동안 지켜본다
  void trackBias(const float* g, float dt) {
    bool still = true, near = true;
    for (int i = 0; i < 3; i++) {
      if (fabsf(g[i] - ref_[i]) > 1.0f || fabsf(g[i]) > 20.0f) still = false;
      if (biased_ && fabsf(g[i] - bias_[i]) > 1.5f) near = false;
    }
    if (!still) {
      for (int i = 0; i < 3; i++) {
        ref_[i] = g[i];
        sum_[i] = 0;
      }
      time_ = 0;
      count_ = 0;
      return;
    }
    for (int i = 0; i < 3; i++) sum_[i] += g[i];
    count_++;
    time_ += dt;
    if (time_ < (near ? 1.0f : 4.0f)) return;
    for (int i = 0; i < 3; i++) {
      bias_[i] = ref_[i] = sum_[i] / count_;
      sum_[i] = 0;
    }
    biased_ = true;
    time_ = 0;
    count_ = 0;
  }

  float up_[3] = {0, 0, 1}, bias_[3] = {0, 0, 0}, ref_[3] = {0, 0, 0}, sum_[3] = {0, 0, 0};
  float yaw_ = 0, time_ = 0;
  int count_ = 0;
  bool ready_ = false, biased_ = false;
};
