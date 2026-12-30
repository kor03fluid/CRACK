import cv2
import numpy as np
import pytest

from cracktern import capture, config
from cracktern.check import exposure_test

MJPG = cv2.VideoWriter_fourcc(*"MJPG")


class Webcam:
    """OpenCV 5.1.0의 cap_dshow.cpp와 cap_v4l.cpp가 설정을 다루는 방식을 흉내 낸다."""

    def __init__(self, windows, light=40.0, obeys=True):
        self.windows, self.light, self.obeys = windows, light, obeys
        self.v = {cv2.CAP_PROP_FRAME_WIDTH: 640, cv2.CAP_PROP_FRAME_HEIGHT: 480, cv2.CAP_PROP_FPS: 30}
        self.fourcc, self.manual, self.exposure = 0, False, -5.0 if windows else 156.0

    def isOpened(self):
        return True

    def release(self):
        pass

    def set(self, prop, value):
        if prop == cv2.CAP_PROP_FOURCC:
            self.fourcc = value
        elif prop == cv2.CAP_PROP_AUTO_EXPOSURE:
            self.manual = self.obeys and value == (0.25 if self.windows else 1)
            return self.obeys
        elif prop == cv2.CAP_PROP_EXPOSURE:
            if self.windows:
                self.manual = False  # 수동 표시 없이 값만 보낸다
            self.exposure = value
        else:
            if self.windows and prop in self.v:
                self.fourcc = 0      # 크기나 장수를 바꾸면 기본 형식으로 돌아간다
            elif prop in (cv2.CAP_PROP_FRAME_WIDTH, cv2.CAP_PROP_FRAME_HEIGHT) and self.fourcc != MJPG:
                value = min(value, 640)  # MJPG가 아니면 큰 화면을 내지 못하는 웹캠
            self.v[prop] = value
        return True

    def get(self, prop):
        return self.exposure if prop == cv2.CAP_PROP_EXPOSURE else self.v.get(prop, -1)

    def read(self):
        seconds = 2.0 ** self.exposure if self.windows else self.exposure / 10000
        level = self.light * (seconds * 120 if self.manual else 1)
        return True, np.full((8, 8, 3), min(255, level), np.uint8)


@pytest.fixture(params=[True, False], ids=["windows", "linux"])
def windows(request, monkeypatch):
    monkeypatch.setattr(capture, "WINDOWS", request.param)
    return request.param


def test_webcam_ends_up_in_full_hd_mjpg_with_manual_exposure(windows, monkeypatch):
    cam = Webcam(windows)
    monkeypatch.setattr(cv2, "VideoCapture", lambda *a: cam)
    _, locked = capture.open_camera(0, config.CameraCfg())
    assert cam.fourcc == MJPG and cam.v[cv2.CAP_PROP_FRAME_WIDTH] == 1920 and cam.v[cv2.CAP_PROP_FRAME_HEIGHT] == 1080
    assert locked and cam.manual and cam.exposure == (-7 if windows else 83)


def test_camera_that_refuses_manual_exposure_is_reported(windows):
    cam = Webcam(windows, obeys=False)
    assert capture.set_exposure(cam, 1 / 120) is False
    assert exposure_test(cam, 1 / 120)[0] is False


def test_exposure_check_passes_or_asks_for_light(windows):
    assert exposure_test(Webcam(windows), 1 / 120)[0] is True
    assert exposure_test(Webcam(windows, light=0.5), 1 / 120)[0] is None


@pytest.mark.parametrize("rotate,shape,lit", [(0, (90, 160), "오른쪽"), (90, (160, 90), "아래"),
                                              (180, (90, 160), "왼쪽"), (270, (160, 90), "위")])
def test_webcam_on_its_side_is_turned_upright_once(tmp_path, monkeypatch, rotate, shape, lit):
    """오른쪽이 밝은 장면을 찍는다. 저장한 영상은 이미 돌린 것이라 다시 틀 때 또 돌리지 않는다."""
    raw = np.zeros((90, 160, 3), np.uint8)
    raw[:, 100:] = 200
    webcam, real = Webcam(capture.WINDOWS), cv2.VideoCapture
    webcam.read = lambda: (True, raw)
    monkeypatch.setattr(cv2, "VideoCapture", lambda source, *a: webcam if source == 0 else real(source))
    cfg, path = config.CameraCfg(rotate=rotate), str(tmp_path / "a.avi")
    for source, record in ((0, path), (path, None)):
        cam = capture.Camera(source, cfg, record)
        cam.start()
        frame = cam.wait_new(0, 5.0)
        cam.stop()
        g = frame.image[..., 0].astype(float)
        sides = {"위": g[:30].mean(), "아래": g[-30:].mean(), "왼쪽": g[:, :30].mean(), "오른쪽": g[:, -30:].mean()}
        assert g.shape == shape and max(sides, key=sides.get) == lit


@pytest.mark.parametrize("camera_fps", [10, 24, 30, 45])
def test_recording_lasts_as_long_as_reality(tmp_path, camera_fps):
    path = str(tmp_path / "a.avi")
    r = capture.Recorder(path, 30)
    for i in range(3 * camera_fps):
        r.write(np.zeros((90, 160, 3), np.uint8), 50 + i / camera_fps)
    for i in range(30):  # 연결이 1분 끊겼다가 이어짐. 빈 시간은 채우지 않는다
        r.write(np.zeros((90, 160, 3), np.uint8), 113 + i / 30)
    r.close()
    v = cv2.VideoCapture(path)
    assert v.get(cv2.CAP_PROP_FRAME_COUNT) / v.get(cv2.CAP_PROP_FPS) == pytest.approx(4, abs=0.15)
