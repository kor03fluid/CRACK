"""랜턴 손잡이의 ESP32와 USB 시리얼로 주고받는다. 끊기면 2초마다 다시 연다.

PC → 랜턴  C <표시등> <방향 떨림> <한 번 떨림>
           표시등 0 끔, 1 점검 중(파랑), 2 빠진 곳 있음(노랑), 3 안 비춘 곳 없음(하양), 4 고장(빨강)
           방향 떨림 1이면 계속 끊어서 떤다. 한 번 떨림 1 짧게 두 번, 2 길게
랜턴 → PC  Y <각도>   켠 뒤로 수평으로 돌아간 각도. 반시계 방향이 +
           R          막 켜짐. 각도를 0부터 새로 센다
"""

import math
import threading
import time

RETRY_S = 2.0
YAW_STALE_S = 0.5
YAW_RESTART_S = 0.5  # 다시 켜진 뒤 이만큼은 각도를 내지 않아, 옛 각도와 이어진 것으로 착각하지 않게 한다
LED_OFF, LED_WORK, LED_LEFT, LED_CLEAR, LED_FAULT = range(5)
USB_VIDS = (0x303A, 0x10C4, 0x1A86, 0x0403)  # Espressif 내장 USB, CP210x, CH340, FTDI


def find_port():
    from serial.tools import list_ports

    ports = [p for p in list_ports.comports() if p.vid in USB_VIDS]
    ports.sort(key=lambda p: USB_VIDS.index(p.vid))
    return ports[0].device if ports else None


class LanternLink(threading.Thread):
    def __init__(self, cfg):
        super().__init__(daemon=True, name="lantern")
        self.cfg = cfg
        self.connected = False
        self.error = None
        self._ser = None
        self._yaw = None
        self._yaw_t = 0.0
        self._yaw_from = 0.0
        self._state = (LED_OFF, 0)
        self._sent_t = 0.0
        self._pending = 0
        self._wlock = threading.Lock()
        self._stop_evt = threading.Event()

    def run(self):
        import serial

        while not self._stop_evt.is_set():
            ser = None
            try:
                port = find_port() if self.cfg.port == "auto" else self.cfg.port
                if port is None:
                    raise OSError("랜턴 ESP32를 찾지 못함(USB 확인 또는 --port 지정)")
                ser = serial.Serial(port, self.cfg.baud, timeout=0.5, write_timeout=0.2)
                with self._wlock:
                    self._ser = ser
                self.connected, self.error = True, None
                self._restart_yaw()
                self._read(ser)
            except Exception as e:  # SerialException, OSError, 분리 중 TypeError 등
                self.error = str(e) or type(e).__name__
            finally:
                self.connected = False
                self._yaw = None  # 다시 켜지면 각도를 0부터 새로 센다
                with self._wlock:
                    self._ser = None
                    if ser is not None:
                        try:
                            ser.close()
                        except Exception:
                            pass
            self._stop_evt.wait(RETRY_S)

    def _read(self, ser):
        buf = b""
        while not self._stop_evt.is_set() and self.error is None:  # 쓰기 오류가 나도 다시 연다
            buf += ser.readline()
            if len(buf) > 256:
                buf = b""
            if buf.endswith(b"\n"):
                self.feed(buf)
                buf = b""

    def _restart_yaw(self):
        self._yaw, self._yaw_from = None, time.monotonic() + YAW_RESTART_S

    def feed(self, line):
        parts = line.split()
        if parts == [b"R"]:
            self._restart_yaw()
            return
        if len(parts) != 2 or parts[0] != b"Y":  # 부팅 메시지 등
            return
        try:
            yaw = float(parts[1])
        except ValueError:
            return
        if math.isfinite(yaw):
            self._yaw, self._yaw_t = yaw, time.monotonic()

    def yaw(self):
        """자이로 각도. 값이 끊겼으면 None."""
        y, now = self._yaw, time.monotonic()
        return y if y is not None and now >= self._yaw_from and now - self._yaw_t < YAW_STALE_S else None

    def buzz(self, pattern):
        self._pending = pattern

    def show(self, led, aiming):
        """매 장면 부른다. 바뀌었을 때는 바로, 아니면 0.2초마다 보낸다. 신호가 끊기면 랜턴이 스스로 고장을 알린다."""
        now = time.monotonic()
        state = (led, int(aiming))
        if state == self._state and not self._pending and now - self._sent_t < self.cfg.heartbeat_s:
            return
        pending, self._pending = self._pending, 0
        self._state, self._sent_t = state, now
        self._write(f"C {led} {int(aiming)} {pending}\n".encode())

    def _write(self, data):
        with self._wlock:
            if self._ser is None:
                return
            try:
                self._ser.write(data)
            except Exception as e:
                self.error = str(e) or type(e).__name__

    def status(self):
        return {"connected": self.connected, "error": self.error, "gyro": self.yaw() is not None}

    def stop(self):
        self._stop_evt.set()
        self._write(b"C 0 0 0\n")
        if self.is_alive():
            self.join(timeout=2)


class NoLink:
    """ESP32 없이 실행할 때."""

    def start(self):
        pass

    def yaw(self):
        return None

    def buzz(self, pattern):
        pass

    def show(self, led, aiming):
        pass

    def status(self):
        return {"connected": False, "error": "ESP32 사용 안 함", "gyro": False}

    def stop(self):
        pass
