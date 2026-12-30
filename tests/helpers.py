import os

import cv2
import numpy as np

from cracktern import config
from cracktern.judge import Judge
from cracktern.markers import MarkerFinder
from cracktern.sim import DarkRoom

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))


def demo_room():
    return config.load_room(os.path.join(ROOT, "room.toml"))


class Scene:
    """모의 방에서 원하는 자리의 장면을 만들어 판정까지 돌린다."""

    def __init__(self, size=(800, 450)):
        self.room = demo_room()
        self.dark = DarkRoom(self.room, {}, *size)
        self.finder = MarkerFinder(self.room, 70.0)
        self.judge = Judge(config.JudgeCfg(), self.room)

    def shoot(self, pid, distance, power=1.0, blur=0.0, turn=0.0):
        """pid번 지점을 정면에서 distance cm 떨어져 비춘 흑백 장면."""
        from cracktern.markers import WALL_AXES
        p = self.room.by_id[pid]
        target = self.dark.area_center(p)
        out = WALL_AXES[p.wall][:, 2]
        yaw = {"back": 0, "right": 90, "door": 180, "left": -90}[p.wall] + turn
        return cv2.cvtColor(self.dark.render(target + out * distance, yaw, 0, (blur, 0), power), cv2.COLOR_BGR2GRAY)

    def measure(self, pid, *args, **kw):
        gray = self.shoot(pid, *args, **kw)
        m = self.finder.find(gray).get(pid)
        return None if m is None else self.judge.measure(gray, m)


def blank():
    return np.zeros((90, 160, 3), np.uint8)
