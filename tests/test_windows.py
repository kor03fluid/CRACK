"""윈도우에서 자주 걸리는 곳: 메모장으로 고친 설정, 한글 폴더, 카메라 번호, 두 번 켠 프로그램, 없는 한국어 음성."""

import base64
import os
import re
import subprocess
import sys
import time

import cv2
import numpy as np
import pytest

from cracktern import __main__ as cli
from cracktern import capture, check, check_superb, config, print_markers, register, voice
from cracktern.web import serve

from helpers import ROOT


def test_settings_saved_with_notepad(tmp_path):
    f = tmp_path / "설정 파일.toml"
    f.write_bytes(b"\xef\xbb\xbf" + "[camera]\r\ndevice = 1  # 랜턴 웹캠\r\n".encode())
    assert config.load(str(f)).camera.device == 1
    room = open(os.path.join(ROOT, "room.toml"), encoding="utf-8").read()
    f.write_bytes(room.replace("\n", "\r\n").encode("utf-8-sig"))
    assert len(config.load_room(str(f)).points) == 10


@pytest.mark.parametrize("data, why", [("[camera]\ndevice = 1  # 랜턴 웹캠\n".encode("cp949"), "UTF-8"), (b"[camera\ndevice = 1\n", "형식")])
def test_broken_settings_say_which_file_and_why(tmp_path, data, why):
    f = tmp_path / "config.toml"
    f.write_bytes(data)
    with pytest.raises(ValueError, match=why) as e:
        config.load(str(f))
    assert "config.toml" in str(e.value)


def test_camera_number_comes_from_settings():
    cfg = config.CameraCfg(device=2)
    assert [capture.source(v, cfg) for v in (None, "0", "녹화.avi")] == [2, 0, "녹화.avi"]


def test_tools_start_from_one_command(monkeypatch):
    called = []
    for name, module in (("check", check), ("markers", print_markers), ("register", register), ("superb", check_superb)):
        monkeypatch.setattr(module, "main", lambda argv, name=name: called.append((name, argv)))
        cli.main([name, "--room", "a.toml"])
    assert called == [(n, ["--room", "a.toml"]) for n in ("check", "markers", "register", "superb")]


def test_list_leaves_a_photo_of_each_camera(tmp_path, monkeypatch, capsys):
    class Camera:
        def __init__(self, i, api):
            self.i = i

        def isOpened(self):
            return self.i in (0, 1)

        def read(self):
            return self.i == 1, np.full((9, 16, 3), 200, np.uint8)  # 0번은 열리지만 사진을 못 준다

        def release(self):
            pass

    monkeypatch.setattr(cv2, "VideoCapture", Camera)
    out = tmp_path / "점검 기록"
    check.list_cameras(str(out))
    text = capsys.readouterr().out
    assert [p.name for p in out.iterdir()] == ["camera-1.jpg"] and "1번 카메라" in text and "device" in text
    assert cv2.imdecode(np.frombuffer((out / "camera-1.jpg").read_bytes(), np.uint8), 1).shape == (9, 16, 3)


def test_second_program_cannot_share_the_port():
    first = serve(None, "127.0.0.1", 0)
    try:
        with pytest.raises(OSError):
            serve(None, "127.0.0.1", first.server_port)
    finally:
        first.shutdown()
        first.server_close()


def test_web_page_moves_to_a_free_port_unless_the_port_was_asked_for(capsys):
    other = serve(None, "127.0.0.1", 0)
    cfg = config.Config()
    cfg.web.port = other.server_port
    try:
        with pytest.raises(OSError):
            cli.open_server(None, cfg, fixed=True)
        mine = cli.open_server(None, cfg)
        assert mine.server_port not in (0, other.server_port) and str(mine.server_port) in capsys.readouterr().out
        mine.shutdown()
        mine.server_close()
    finally:
        other.shutdown()
        other.server_close()


def test_windows_voice_reads_korean_only_with_a_korean_voice(monkeypatch):
    monkeypatch.setattr(sys, "platform", "win32")
    cmd = voice.command("'5번' 배관")
    script = base64.b64decode(cmd[-1]).decode("utf-16-le")
    assert cmd[0] == "powershell" and "$s.Speak('''5번'' 배관')" in script
    assert script.index(f"exit {voice.NO_KOREAN}") < script.index("Speak(")


@pytest.mark.parametrize("code, error", [(0, None), (voice.NO_KOREAN, "한국어 음성이 없음"), (1, "종료 코드 1")])
def test_voice_problem_is_shown(monkeypatch, code, error):
    monkeypatch.setattr(voice, "command", lambda text: [sys.executable, "-c", f"raise SystemExit({code})"])
    v = voice.Voice()
    v.error = "아직"
    v.start()
    v.say("점검을 시작합니다.")
    end = time.monotonic() + 20
    while v.error == "아직" and time.monotonic() < end:
        time.sleep(0.02)
    v.stop()
    assert v.error is None if error is None else error in v.error


def test_korean_text_does_not_stop_the_program_on_an_english_console():
    r = subprocess.run([sys.executable, "-m", "cracktern", "--help"], cwd=ROOT, capture_output=True, env={**os.environ, "PYTHONIOENCODING": "cp1252"})
    assert r.returncode == 0, r.stderr.decode("cp1252", "replace")
    assert b"check" in r.stdout and b"--sim" in r.stdout


@pytest.mark.parametrize("name", ["run.bat", "sim.bat", "superb.bat"])
def test_batch_files_are_readable_for_korean_cmd(name):
    """cmd는 줄 끝이 LF면 라벨을 못 찾고, 한글은 윈도우의 코드 페이지(한국어는 949)로 읽는다."""
    data = open(os.path.join(ROOT, name), "rb").read()
    text = data.decode("cp949")
    assert data.count(b"\n") == data.count(b"\r\n") and "압축을 먼저 풀어야 합니다" in text
    labels = {line[1:].strip() for line in text.splitlines() if line.startswith(":")}
    assert set(re.findall(r"goto (\w+)", text)) <= labels


def test_run_bat_brings_a_python_new_enough_for_the_packages():
    text = open(os.path.join(ROOT, "run.bat"), encoding="cp949").read()
    versions = set(re.findall(r"3\.\d+\.\d+", text))
    assert len(versions) == 1 and tuple(map(int, versions.pop().split("."))) >= (3, 12)  # superb-ai의 조건
