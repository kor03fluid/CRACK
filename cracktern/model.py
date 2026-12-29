"""여러 모듈이 함께 쓰는 자료형."""

from dataclasses import dataclass, field
from enum import Enum

import numpy as np


@dataclass
class Frame:
    image: np.ndarray
    t: float          # 초. 카메라가 준 시각
    seq: int = 0


@dataclass
class Box:
    """이상 하나. 좌표는 원본 화면의 픽셀."""

    cls: str
    score: float
    x1: float
    y1: float
    x2: float
    y2: float

    @property
    def center(self):
        return (self.x1 + self.x2) / 2, (self.y1 + self.y2) / 2


class State(Enum):
    MISSED = "안 비춤"
    FAST = "너무 빨리 지나감"
    LIT = "비춤"


class Phase(Enum):
    READY = "시작 전"
    INSPECT = "점검 중"
    RELIGHT = "다시 비추는 중"
    DONE = "점검 끝"


# 이상 5종: (화면에 쓰는 말, 음성). 균열과 녹은 단정하지 않는다
ANOMALIES = {
    "water": ("물 발견", "물이 있습니다."),
    "rust": ("녹 의심", "녹이 의심됩니다."),
    "crack": ("균열 의심", "균열이 의심됩니다. 확인이 필요합니다."),
    "cover_open": ("열린 덮개", "덮개가 열려 있습니다."),
    "hole": ("바닥 구멍", "바닥에 구멍이 있습니다."),
}
# 학습 라벨 9종 가운데 나머지 4종(점검 대상). 검출돼도 알리지 않는다
TARGETS = ("valve", "gauge", "joint", "cover_closed")


@dataclass
class Point:
    id: int
    name: str
    x: float
    y: float
    z: float
    wall: str
    marker_cm: float
    area: tuple = (0, 0, 0, 0)
    crack: bool = False
    brightness_min: float | None = None  # 구멍처럼 원래 어두운 곳만 따로 정한다


@dataclass
class Record:
    """지점 하나의 점검 기록."""

    point: Point
    lit_s: float = 0.0
    done: bool = False
    relit: bool = False                 # 나가기 전 안내를 받고 다시 비춰 채웠다
    seen: bool = False
    good: int = 0                       # 모든 기준을 통과한 장면 수
    rejects: dict = field(default_factory=dict)   # 비춘 시간에 넣지 않은 이유 → 장면 수
    anomalies: list = field(default_factory=list)  # 이상 이름, 찾은 순서

    @property
    def state(self):
        if self.done:
            return State.LIT
        # 제대로 비췄지만 시간이 모자랐거나, 주로 흔들려서 뺐으면 비추기는 했지만 빨리 움직인 것이다
        return State.FAST if self.good or self.main_reject == "blur" else State.MISSED

    @property
    def main_reject(self):
        return max(self.rejects, key=self.rejects.get) if self.rejects else None
