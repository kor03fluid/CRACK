// 랜턴 손잡이 배선. 실제 기판과 맞는지 확인한 뒤 PINS_CONFIRMED를 1로 바꾼다.
#pragma once

#ifndef PINS_CONFIRMED
#define PINS_CONFIRMED 0
#endif

// 진동 모터는 핀에 바로 연결하지 않고 구동 부품(트랜지스터 등)의 입력에 연결한다
// PIN_BUTTON은 보드에 이미 달린 BOOT 단추다. 누르면 PC 없이 자가 점검을 한다. 안 쓰면 -1
#if CONFIG_IDF_TARGET_ESP32  // 원래 ESP32. 6~11번은 내부 메모리가 쓰므로 쓸 수 없다
#define PIN_VIBRATION 25
#define PIN_LED 26        // 주소형 LED(WS2812 계열) 데이터
#define PIN_SDA 21        // MPU6050
#define PIN_SCL 22
#define PIN_BUTTON 0
#elif CONFIG_IDF_TARGET_ESP32C3  // 2, 8, 9번은 켜질 때 부팅 방식을 정하므로 피한다
#define PIN_VIBRATION 6
#define PIN_LED 4
#define PIN_SDA 5
#define PIN_SCL 7
#define PIN_BUTTON 9
#elif CONFIG_IDF_TARGET_ESP32S3  // 0, 3, 45, 46번은 부팅, 19, 20번은 USB가 쓴다
#define PIN_VIBRATION 5
#define PIN_LED 6
#define PIN_SDA 8
#define PIN_SCL 9
#define PIN_BUTTON 0
#else
#error "이 보드의 핀 번호를 config.h에 추가하세요"
#endif

#define VIBRATION_STRENGTH 255  // 진동 세기 0~255. 너무 약하면 모터가 돌기 시작하지 못한다
