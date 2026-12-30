#include "../firmware/lantern/lantern_logic.h"

#include <cstdio>
#include <cstdlib>
#include <initializer_list>

#define CHECK(x) do { if (!(x)) { std::printf("실패 %d줄: %s\n", __LINE__, #x); std::exit(1); } } while (0)

static bool isColor(LanternOut o, int r, int g, int b) { return o.r == r && o.g == g && o.b == b; }

// from부터 ms 동안 떤 시간. 신호는 계속 들어온다고 본다
static uint32_t shakes(LanternLogic& l, const char* line, uint32_t from, uint32_t ms) {
  uint32_t on = 0;
  for (uint32_t t = from; t < from + ms; t++) {
    if (t % 200 == 0) l.feed(line, t);
    on += l.output(t).vibration;
  }
  return on;
}

int main() {
  {  // 켠 뒤 신호가 없으면 1.5초 뒤 고장. 고장일 때는 떨지 않는다
    LanternLogic l;
    CHECK(isColor(l.output(100), 0, 0, 0));
    CHECK(isColor(l.output(1801), 40, 0, 0));
    CHECK(l.feed("C 2 1 0", 2000) && isColor(l.output(2000), 40, 24, 0) && l.output(2000).vibration);
    CHECK(isColor(l.output(3601), 40, 0, 0) && !l.output(3601).vibration);
  }
  {  // 깨진 줄은 신호로 치지 않는다
    LanternLogic l;
    for (const char* bad : {"", "C", "C 1 0", "C 5 0 0", "C 1 2 0", "C 1 0 3", "C 1 0 0 7", "X 1 0 0", "C a b c"})
      CHECK(!l.feed(bad, 100));
    CHECK(l.feed("C 1 0 0\r", 100) && isColor(l.output(100), 0, 0, 40));
  }
  {  // 이상은 짧게 두 번, 빠진 곳은 길게. 다음 신호가 와도 끝까지 떤다
    LanternLogic l;
    l.feed("C 1 0 1", 1000);
    CHECK(shakes(l, "C 1 0 0", 1000, 2000) == 240);
    l.feed("C 2 0 2", 5000);
    CHECK(shakes(l, "C 2 0 0", 5000, 3000) == 1000);
  }
  {  // 방향 떨림은 켜 둔 동안 계속되고 끄면 바로 멈춘다
    LanternLogic l;
    l.feed("C 2 1 0", 1000);
    CHECK(shakes(l, "C 2 1 0", 1000, 5000) == 1800);
    l.feed("C 2 0 0", 6000);
    CHECK(shakes(l, "C 2 0 0", 6000, 1000) == 0);
  }
  {  // 바로 들었을 때 왼쪽(반시계)으로 90도
    YawTracker y;
    for (int i = 0; i < 200; i++) y.update(0, 0, 1, 0, 0, 90, 0.005f);
    CHECK(fabsf(y.yaw() - 90) < 1);
  }
  {  // 옆으로 눕혀 들어도 수평으로 돈 각도를 잰다. x축이 위
    YawTracker y;
    for (int i = 0; i < 200; i++) y.update(1, 0, 0, 90, 0, 0, 0.005f);
    CHECK(fabsf(y.yaw() - 90) < 1);
  }
  {  // 위아래로 끄덕이는 것은 수평 회전이 아니다
    YawTracker y;
    for (int i = 0; i < 100; i++) {
      const float a = 0.0174533f * 60 * 0.005f * i;
      y.update(0, sinf(a), cosf(a), 60, 0, 0, 0.005f);
    }
    CHECK(fabsf(y.yaw()) < 1);
  }
  {  // 내려놓으면 치우침을 배워서 더는 밀리지 않는다
    YawTracker y;
    for (int i = 0; i < 400; i++) y.update(0, 0, 1, 1.5f, -2, 3, 0.005f);
    const float before = y.yaw();
    for (int i = 0; i < 12000; i++) y.update(0, 0, 1, 1.5f, -2, 3, 0.005f);
    CHECK(fabsf(y.yaw() - before) < 0.5f);
    // 그 뒤 2초 동안 천천히 고르게 돌리는 것은 치우침으로 배우지 않는다
    for (int i = 0; i < 400; i++) y.update(0, 0, 1, 1.5f, -2, 13, 0.005f);
    CHECK(fabsf(y.yaw() - before - 20) < 1);
  }
  {  // 자가 점검은 PC 없이도 돌고, 끝나면 고장 표시로 돌아간다. PC 신호가 오면 바로 멈춘다
    LanternLogic l;
    l.startTest(5000);
    CHECK(isColor(l.output(5100), 40, 0, 0) && isColor(l.output(5600), 0, 40, 0));
    CHECK(isColor(l.output(6100), 0, 0, 40) && isColor(l.output(6600), 24, 24, 24));
    uint32_t on = 0;
    for (uint32_t t = 5000; t < 9300; t++) on += l.output(t).vibration;
    CHECK(on == 1240);
    CHECK(isColor(l.output(9600), 40, 0, 0) && !l.output(9600).vibration);
    l.startTest(20000);
    CHECK(l.feed("C 1 0 0", 23500) && isColor(l.output(23500), 0, 0, 40) && !l.output(23500).vibration);
  }
  {  // 센서가 끊겼다 다른 기울기로 돌아와도 새 중력 방향으로 잰다
    YawTracker y;
    for (int i = 0; i < 200; i++) y.update(0, 0, 1, 0, 0, 0, 0.005f);
    y.resume();
    CHECK(!y.ready());
    for (int i = 0; i < 200; i++) y.update(1, 0, 0, 90, 0, 0, 0.005f);
    CHECK(fabsf(y.yaw() - 90) < 1);
  }
  return 0;
}
