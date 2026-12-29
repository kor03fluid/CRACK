// 랜턴 손잡이 배선. 실제 기판과 맞는지 확인한 뒤 PINS_CONFIRMED를 1로 바꾼다.
#pragma once

#ifndef PINS_CONFIRMED
#define PINS_CONFIRMED 0
#endif

// 진동 모터는 핀에 바로 연결하지 않고 구동 부품(트랜지스터 등)의 입력에 연결한다
#if CONFIG_IDF_TARGET_ESP32  // 원래 ESP32. 6~11번은 내부 메모리가 쓰므로 쓸 수 없다
#define PIN_VIBRATION 25
#define PIN_LED 26        // 주소형 LED(WS2812 계열) 데이터
#define PIN_SDA 21        // MPU6050
#define PIN_SCL 22
#else                        // ESP32-C3
#define PIN_VIBRATION 6
#define PIN_LED 4
#define PIN_SDA 8
#define PIN_SCL 9
#endif

#define MPU_ADDRESS 0x68  // AD0가 HIGH면 0x69
