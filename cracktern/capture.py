"""웹캠 → 장면. 가장 최근 장면 하나만 들고 있다.

노출은 반드시 고정한다. 자동 노출을 켜 두면 카메라가 어두운 곳을 밝게 바꿔서 빛이 닿았는지 알 수 없다.
"""

import math
import os
import sys
import threading
import time

import cv2

from .model import Frame

RETRY_S = 2.0
WINDOWS = sys.platform == "win32"
TURN = {90: cv2.ROTATE_90_CLOCKWISE, 180: cv2.ROTATE_180, 270: cv2.ROTATE_90_COUNTERCLOCKWISE}


def exposure_value(seconds):
    """운영체제마다 노출 시간을 적는 단위가 다르다. 윈도우는 2의 거듭제곱(-7 = 1/128초), 리눅스는 0.1ms."""
    return float(round(math.log2(seconds))) if WINDOWS else float(max(1, round(seconds * 10000)))


def set_exposure(cap, seconds):
    """자동 노출을 끄고 노출 시간을 고정한다. 카메라가 그대로 받아들였으면 True.

    드라이버가 거짓으로 답하는 일도 있다. 실제로 고정됐는지는 python -m cracktern check 가 밝기로 잰다.
    """
    want = exposure_value(seconds)
    manual = 0.25 if WINDOWS else 1
    cap.set(cv2.CAP_PROP_AUTO_EXPOSURE, manual)
    ok_value = cap.set(cv2.CAP_PROP_EXPOSURE, want)
    ok_mode = cap.set(cv2.CAP_PROP_AUTO_EXPOSURE, manual)  # 윈도우에서는 값을 바꿀 때 수동 표시가 빠져서 다시 켠다
    got = cap.get(cv2.CAP_PROP_EXPOSURE)
    return bool(ok_value and ok_mode and abs(got - want) <= (0.5 if WINDOWS else max(1.0, 0.1 * want)))


def source(text, cfg):
    """--camera에 적은 값. 숫자면 카메라 번호, 아니면 영상 파일, 안 적었으면 config.toml의 device."""
    return cfg.device if text is None else int(text) if text.isdigit() else text


def open_camera(source, cfg):
    """(VideoCapture, 노출이 고정됐는지). 영상 파일은 찍을 때 이미 정해졌으므로 None."""
    if isinstance(source, str):
        return cv2.VideoCapture(source), None
    cap = cv2.VideoCapture(source, cv2.CAP_DSHOW if WINDOWS else cv2.CAP_ANY)
    if not cap.isOpened():
        return cap, False
    # USB 웹캠이 FHD 30장을 내려면 MJPG여야 한다. 윈도우(DSHOW)는 크기나 장수를 바꿀 때 MJPG를 잊으므로 맨 뒤에,
    # 리눅스(V4L2)는 MJPG에서만 FHD를 내는 웹캠이 있으므로 맨 앞에 정한다
    size = [(cv2.CAP_PROP_FRAME_WIDTH, cfg.width), (cv2.CAP_PROP_FRAME_HEIGHT, cfg.height), (cv2.CAP_PROP_FPS, cfg.fps)]
    mjpg = [(cv2.CAP_PROP_FOURCC, cv2.VideoWriter_fourcc(*"MJPG"))]
    for prop, value in (size + mjpg if WINDOWS else mjpg + size):
        cap.set(prop, value)
    cap.set(cv2.CAP_PROP_AUTOFOCUS, int(cfg.autofocus))
    locked = set_exposure(cap, cfg.exposure_s)
    if cfg.gain >= 0:
        cap.set(cv2.CAP_PROP_GAIN, cfg.gain)
    return cap, locked


def upright(image, cfg):
    """세워 단 웹캠의 장면을 바로 세운다. 저장한 영상은 이미 바로 선 것이라 웹캠에서 온 장면에만 쓴다."""
    return cv2.rotate(image, TURN[cfg.rotate]) if cfg.rotate else image


class Recorder:
    """장면을 영상으로 남긴다. 시연이 안 될 때 --camera 영상파일 로 다시 판정하거나 학습 사진을 뽑는 데 쓴다."""

    def __init__(self, path, fps):
        self.path, self.fps = path, fps
        self._writer = None
        self._t0, self._count = 0.0, 0

    def write(self, image, t):
        """웹캠이 정한 장수보다 느리거나 빨라도 다시 틀었을 때의 시간이 실제와 같도록 장면을 되풀이하거나 건너뛴다."""
        if self._writer is None:
            h, w = image.shape[:2]
            code = "MJPG" if self.path.lower().endswith(".avi") else "mp4v"
            self._writer = cv2.VideoWriter(self.path, cv2.VideoWriter_fourcc(*code), self.fps, (w, h))
            if not self._writer.isOpened():
                raise OSError(f"영상 파일을 만들 수 없음: {self.path}")
            self._t0 = t
        due = int((t - self._t0) * self.fps + 1e-6) + 1
        if due - self._count > self.fps:  # 1초 넘게 끊겼으면 빈 시간을 채우지 않고 이어 붙인다
            self._t0 += (due - self._count - 1) / self.fps
            due = self._count + 1
        while self._count < due:
            self._writer.write(image)
            self._count += 1

    def close(self):
        if self._writer is not None:
            self._writer.release()


class Camera(threading.Thread):
    """source: 카메라 번호(int) 또는 영상 파일 경로(str)."""

    def __init__(self, source, cfg, record=None):
        super().__init__(daemon=True, name="camera")
        self.source = source
        self.cfg = cfg
        self.record = record
        self.error = "카메라 여는 중"
        self.exposure_locked = None
        self.ended = False
        self._cond = threading.Condition()
        self._frame = None
        self._seq = 0
        self._stop_evt = threading.Event()

    def wait_new(self, after_seq, timeout):
        """after_seq보다 새 장면. 시간 안에 없으면 None."""
        with self._cond:
            self._cond.wait_for(lambda: self._frame is not None and self._frame.seq > after_seq, timeout)
            f = self._frame
            return f if f is not None and f.seq > after_seq else None

    def _offer(self, image, t):
        with self._cond:
            self._seq += 1
            self._frame = Frame(image, t, self._seq)
            self._cond.notify_all()

    def run(self):
        is_file = isinstance(self.source, str)
        recorder = Recorder(self.record, self.cfg.fps) if self.record else None
        try:
            while not self._stop_evt.is_set():
                cap, self.exposure_locked = open_camera(self.source, self.cfg)
                try:
                    if not cap.isOpened():
                        what = os.path.basename(self.source) if is_file else f"{self.source}번"
                        self.error = f"카메라를 열 수 없음: {what}"
                    else:
                        self._read(cap, is_file, recorder)
                except OSError as e:
                    self.error = str(e)
                    return
                finally:
                    cap.release()
                if is_file:
                    self.ended = self.error is None
                    return
                self._stop_evt.wait(RETRY_S)
        finally:
            if recorder:
                recorder.close()

    def _read(self, cap, is_file, recorder):
        gap = 1.0 / (cap.get(cv2.CAP_PROP_FPS) or self.cfg.fps) if is_file else 0.0
        due = time.monotonic()
        while not self._stop_evt.is_set():
            ok, image = cap.read()
            if not ok:
                self.error = None if is_file else "카메라 연결 끊김"
                return
            self.error = None
            if is_file:  # 찍힌 속도 그대로 튼다. 처리가 늦어도 비춘 시간이 늘어나지 않게 영상의 시각을 쓴다
                due += gap
                self._stop_evt.wait(max(0.0, due - time.monotonic()))
            else:
                image = upright(image, self.cfg)
            t = due if is_file else time.monotonic()
            self._offer(image, t)
            if recorder:
                recorder.write(image, t)

    def status(self):
        return {"error": self.error, "exposure_locked": self.exposure_locked, "ended": self.ended}

    def stop(self):
        self._stop_evt.set()
        if self.is_alive():
            self.join(timeout=3)
