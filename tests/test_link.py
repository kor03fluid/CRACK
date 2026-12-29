import os
import shutil
import subprocess

import pytest

from cracktern import config
from cracktern.link import LanternLink

from helpers import ROOT


@pytest.mark.skipif(shutil.which("g++") is None, reason="g++ 없음")
def test_firmware_logic(tmp_path):
    exe = tmp_path / "t"
    subprocess.run(["g++", "-std=c++17", "-Wall", "-Wextra", "-Werror",
                    os.path.join(ROOT, "tests", "lantern_logic_test.cpp"), "-o", exe], check=True)
    r = subprocess.run([exe], capture_output=True, text=True)
    assert r.returncode == 0, r.stdout


class Port:
    def __init__(self):
        self.sent = []

    def write(self, data):
        self.sent.append(data)


def linked():
    link = LanternLink(config.LinkCfg())
    link._ser = Port()
    return link, link._ser.sent


def test_sends_changes_at_once_and_each_buzz_only_once():
    link, sent = linked()
    link.show(1, False)
    link.show(1, False)
    assert sent == [b"C 1 0 0\n"]
    link.buzz(2)
    link.show(2, True)
    link.show(2, True)
    assert sent[1:] == [b"C 2 1 2\n"]
    link._sent_t -= 1  # 0.2초가 지나면 같은 상태라도 다시 보낸다
    link.show(2, True)
    assert sent[-1] == b"C 2 1 0\n"


def test_yaw_lines():
    link, _ = linked()
    for junk in (b"ets Jul 29 2019\n", b"Y\n", b"Y nan\n", b"Y 1 2\n", b"\xff\xfe\n"):
        link.feed(junk)
    assert link.yaw() is None
    link.feed(b"Y -12.50\r\n")
    assert link.yaw() == -12.5
    link.feed(b"R\n")  # 다시 켜진 직후에는 각도를 내지 않는다
    link.feed(b"Y 0.00\n")
    assert link.yaw() is None
    link._yaw_from -= 1
    assert link.yaw() == 0
    link._yaw_t -= 1  # 값이 끊기면 옛 각도를 쓰지 않는다
    assert link.yaw() is None
