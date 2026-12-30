"""Superb AI 연결 확인. 진짜 서버 대신 공식 패키지의 통신 부분만 가짜로 바꾼다."""

import base64
import json

import cv2
import httpx
import numpy as np
import pytest
from superb_ai import Client

from cracktern import check_superb, config, detector
from cracktern.detector import credentials

SECRET = "sbd_pk_secret"
BOX = {"x": 200, "y": 360, "w": 240, "h": 240}


def zero(status="ready", box=BOX, name="red circle"):
    def answer(request):
        assert request.headers["authorization"] == f"Bearer {SECRET}"
        assert request.url.path.startswith("/tenants/acme/foundation-models/zero")
        if request.method == "GET":
            return httpx.Response(200, json={"key": "zero", "name": "ZERO", "description": "", "task": "detection",
                                             "output": "bbox", "status": status})
        body = json.loads(request.content)
        image = cv2.imdecode(np.frombuffer(base64.b64decode(body["image"]["image_b64"]), np.uint8), 1)
        assert image is not None and body["text_prompts"] and 0 <= body["confidence"] <= 1
        found = [] if box is None else [{"type": "bbox", "class_name": name, "confidence": 0.9, "geometry": {"type": "bbox", **box}}]
        return httpx.Response(200, json={"predictions": found, "image": {"width": 1280, "height": 720}, "inference_ms": 80})
    return answer


def error(status, code):
    return lambda request: httpx.Response(status, json={"error": {"code": code, "message": "x"}})


@pytest.fixture
def run(monkeypatch, capsys, tmp_path):
    monkeypatch.chdir(tmp_path)
    monkeypatch.setenv("SUPERB_AI_API_KEY", f' "{SECRET}" ')
    monkeypatch.setenv("SUPERB_AI_TENANT", "acme\n")

    def go(answer, *argv):
        def fake(timeout):
            key, tenant = credentials()
            return Client(api_key=key, tenant=tenant, timeout=timeout, max_retries=0, transport=httpx.MockTransport(answer))
        monkeypatch.setattr(check_superb, "connect", fake)
        text = ""
        try:
            check_superb.main(list(argv))
        except SystemExit as e:
            text = f"실패 {e.code}"
        text += capsys.readouterr().out
        assert SECRET not in text
        return text
    return go


def test_connected(run):
    out = run(zero())
    assert "제자리에서 찾음" in out and "Superb AI에 연결됩니다" in out and "실패" not in out


@pytest.mark.parametrize("answer, why", [
    (zero("warming"), "켜지는 중"), (zero("unavailable"), "운영 시간"),
    (zero(box={"x": 0.15, "y": 0.5, "w": 0.19, "h": 0.33}), "박스 위치가 그림과 다릅니다"),
    (error(401, "AUTH_INVALID_CREDENTIAL"), "SUPERB_AI_API_KEY"), (error(403, "AUTH_FORBIDDEN"), "관리자"),
    (error(404, "TENANT_NOT_FOUND"), "SUPERB_AI_TENANT"), (error(429, "RATE_LIMITED"), "한도"),
])
def test_each_problem_says_what_to_fix(run, answer, why):
    out = run(answer)
    assert "실패" in out and why in out and "연결됩니다" not in out


def test_photo_result_is_saved(run, tmp_path):
    (tmp_path / "녹 사진.jpg").write_bytes(cv2.imencode(".jpg", np.zeros((720, 1280, 3), np.uint8))[1].tobytes())
    out = run(zero(name="rust"), "--photo", "녹 사진.jpg")
    assert "녹 의심 90%" in out and len(list((tmp_path / "logs").iterdir())) == 1
    (tmp_path / "글.jpg").write_text("사진 아님")
    assert "사진으로 열 수 없음" in run(zero(), "--photo", "글.jpg")
    assert "실패" in run(zero(), "--photo", "없는 파일.jpg")


@pytest.mark.parametrize("key, tenant, why", [("", "acme", "SUPERB_AI_API_KEY"), ("k", "", "SUPERB_AI_TENANT"),
                                              ("비밀key", "acme", "한글"), ("a b", "acme", "빈칸"),
                                              ("k", "https://x.com/acme", "주소가 아니라")])
def test_bad_credentials_are_explained_without_showing_the_key(key, tenant, why):
    with pytest.raises(ValueError, match=why) as e:
        credentials({"SUPERB_AI_API_KEY": key, "SUPERB_AI_TENANT": tenant})
    assert not key or len(key) < 2 or key not in str(e.value)


def test_program_without_a_key_says_how_to_start(monkeypatch):
    monkeypatch.delenv("SUPERB_AI_API_KEY", raising=False)
    monkeypatch.delenv("SUPERB_AI_TENANT", raising=False)
    with pytest.raises(ValueError, match='provider = "none"'):
        detector.SuperbDetector(config.DetectorCfg(provider="zero"))
