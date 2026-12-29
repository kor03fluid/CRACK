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


def exposure_value(seconds):
    """운영체제마다 노출 시간을 적는 단위가 다르다. 윈도우는 2의 거듭제곱(-7 = 1/128초), 리눅스는 0.1ms."""
    return float(round(math.log2(seconds))) if WINDOWS else float(max(1, round(seconds * 10000)))


def set_exposure(cap, seconds):
    """자동 노출을 끄고 노출 시간을 고정한다. 카메라가 받아들였으면 True."""
    want = exposure_value(seconds)
    ok_mode = cap.set(cv2.CAP_PROP_AUTO_EXPOSURE, 0.25 if WINDOWS else 1)
    ok_value = cap.set(cv2.CAP_PROP_EXPOSURE, want)
    got = cap.get(cv2.CAP_PROP_EXPOSURE)
    # 윈도우 드라이버는 자동 노출을 끄는 요청에 실패했다고 답하고도 끄는 일이 있어 값으로 확인한다
    return bool(ok_value and (ok_mode or WINDOWS) and abs(got - want) <= max(1.0, 0.1 * abs(want)))


def open_camera(source, cfg):
    """(VideoCapture, 노출이 고정됐는지). 영상 파일은 찍을 때 이미 정해졌으므로 None."""
    if isinstance(source, str):
        return cv2.VideoCapture(source), None
    cap = cv2.VideoCapture(source, cv2.CAP_DSHOW if WINDOWS else cv2.CAP_ANY)
    if not cap.isOpened():
        return cap, False
    cap.set(cv2.CAP_PROP_FOURCC, cv2.VideoWriter_fourcc(*"MJPG"))  # USB 웹캠이 FHD 30장을 내려면 필요
    cap.set(cv2.CAP_PROP_FRAME_WIDTH, cfg.width)
    cap.set(cv2.CAP_PROP_FRAME_HEIGHT, cfg.height)
    cap.set(cv2.CAP_PROP_FPS, cfg.fps)
    cap.set(cv2.CAP_PROP_AUTOFOCUS, int(cfg.autofocus))
    locked = set_exposure(cap, cfg.exposure_s)
    if cfg.gain >= 0:
        cap.set(cv2.CAP_PROP_GAIN, cfg.gain)
    return cap, locked


class Recorder:
    """장면을 영상으로 남긴다. 시연이 안 될 때 --camera 영상파일 로 다시 판정하거나 학습 사진을 뽑는 데 쓴다."""

    def __init__(self, path, fps):
        self.path, self.fps = path, fps
        self._writer = None

    def write(self, image):
        if self._writer is None:
            h, w = image.shape[:2]
            code = "MJPG" if self.path.lower().endswith(".avi") else "mp4v"
            self._writer = cv2.VideoWriter(self.path, cv2.VideoWriter_fourcc(*code), self.fps, (w, h))
            if not self._writer.isOpened():
                raise OSError(f"영상 파일을 만들 수 없음: {self.path}")
        self._writer.write(image)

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
                    self.ended = True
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
                self.error = "영상 끝" if is_file else "카메라 연결 끊김"
                return
            self.error = None
            if is_file:  # 찍힌 속도 그대로 튼다. 처리가 늦어도 비춘 시간이 늘어나지 않게 영상의 시각을 쓴다
                due += gap
                self._stop_evt.wait(max(0.0, due - time.monotonic()))
            self._offer(image, due if is_file else time.monotonic())
            if recorder:
                recorder.write(image)

    def status(self):
        return {"error": self.error, "exposure_locked": self.exposure_locked}

    def stop(self):
        self._stop_evt.set()
        if self.is_alive():
            self.join(timeout=3)
