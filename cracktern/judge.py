"""비춤 판정. 학습 모델이 아니라 거리, 밝기, 선명도, 시간을 재는 계산이다.

가장 위험한 실수는 안 비춘 곳을 "비췄다"고 하는 것이라, 애매하면 비춘 시간에 넣지 않는다.
"""

import math
from dataclasses import dataclass

import cv2
import numpy as np

from .markers import DICTIONARY, MODULES
from .model import Record

GRID = (48, 32)      # 점검 영역에서 밝기를 재는 점의 수
PATCH = 72           # 선명도를 잴 때 표식(흰 여백 한 칸씩 포함)을 맞추는 크기: 한 칸 8픽셀
GLARE_LEVEL = 250

REASONS = {
    "far": "너무 멀리서 비춤",
    "outside": "점검할 곳이 화면 밖",
    "dark": "빛이 약함",
    "glare": "빛이 반사됨",
    "blur": "흔들림",
}


@dataclass
class Measure:
    id: int
    distance: float
    visible: float
    brightness: float
    glare: float
    sharpness: float      # 기준 대비 비율
    reason: str | None    # None이면 비춘 시간에 넣는다
    raw_sharpness: float = 0.0


def patch_sharpness(patch):
    """흑백 대비로 나눈 2차 미분의 분산. 밝기가 달라도 같은 잣대로 비교한다.

    가로와 세로를 따로 재서 작은 쪽을 쓴다. 옆으로 흔들리면 세로선만 번지고 가로선은 또렷하게 남기 때문이다.
    """
    p = cv2.GaussianBlur(patch, (3, 3), 0).astype(np.float32)
    lo, hi = np.percentile(p, (5, 95))
    if hi - lo < 25:  # 표식의 흑백도 구분이 안 되는 장면
        return 0.0
    return float(min(cv2.Sobel(p, cv2.CV_32F, 2, 0, ksize=3).var(),
                     cv2.Sobel(p, cv2.CV_32F, 0, 2, ksize=3).var()) / (hi - lo) ** 2)


def marker_sharpness(gray, corners):
    """선명도는 표식에서 잰다. 민무늬 벽이나 물은 잘 찍혀도 선이 없어서 비교할 수 없다."""
    m = PATCH / (MODULES + 2)
    dst = np.array([[m, m], [PATCH - m, m], [PATCH - m, PATCH - m], [m, PATCH - m]], np.float32)
    x0, y0 = np.floor(corners.min(axis=0) - 0.3 * np.ptp(corners, axis=0)).astype(int)
    x1, y1 = np.ceil(corners.max(axis=0) + 0.3 * np.ptp(corners, axis=0)).astype(int)
    x0, y0 = max(x0, 0), max(y0, 0)
    crop = gray[y0:y1, x0:x1]
    src = corners - (x0, y0)
    side = max(np.linalg.norm(corners[i] - corners[i - 1]) for i in range(4))
    shrink = side / (PATCH - 2 * m)
    if shrink > 1.0:  # 크게 찍힌 표식은 먼저 줄여야 계단 무늬가 선명도로 잡히지 않는다
        h, w = crop.shape
        size = (max(1, round(w / shrink)), max(1, round(h / shrink)))
        crop = cv2.resize(crop, size, interpolation=cv2.INTER_AREA)
        src = src * (size[0] / w, size[1] / h)
    h = cv2.getPerspectiveTransform(src.astype(np.float32), dst)
    return patch_sharpness(cv2.warpPerspective(crop, h, (PATCH, PATCH), borderMode=cv2.BORDER_REPLICATE))


def ideal_sharpness(marker_id):
    """기준 사진을 아직 안 찍었을 때 쓰는 값. 표식 그림을 살짝 흐리게 만들어 잰다."""
    cell = PATCH // (MODULES + 2)
    img = np.full((PATCH, PATCH), 255, np.uint8)
    img[cell:-cell, cell:-cell] = cv2.aruco.generateImageMarker(DICTIONARY, marker_id, cell * MODULES)
    return patch_sharpness(cv2.GaussianBlur(img, (0, 0), 1.0))


def area_grid(point):
    """점검 영역을 고르게 나눈 점들(표식 좌표, y는 위가 +)."""
    right, down, w, h = point.area
    xs = right + w * ((np.arange(GRID[0]) + 0.5) / GRID[0] - 0.5)
    ys = -down + h * ((np.arange(GRID[1]) + 0.5) / GRID[1] - 0.5)
    gx, gy = np.meshgrid(xs, ys)
    return np.stack([gx.ravel(), gy.ravel()], axis=1)


class Judge:
    def __init__(self, cfg, room, references=None):
        self.cfg = cfg
        self.references = {p.id: (references or {}).get(p.id) or ideal_sharpness(p.id) for p in room.points}
        self._grids = {p.id: area_grid(p) for p in room.points}
        self.points = room.points
        self.reset()

    def reset(self):
        self.records = {p.id: Record(p) for p in self.points}
        self._last_good = {}  # 지점 → 바로 앞 장면이 통과했을 때의 시각

    def limit(self, point):
        return self.cfg.crack_distance_cm if point.crack else self.cfg.max_distance_cm

    def measure(self, gray, marker):
        point = marker.point
        h, w = gray.shape
        px = marker.project(self._grids[point.id])
        with np.errstate(invalid="ignore"):
            inside = (px[:, 0] >= 0) & (px[:, 0] < w) & (px[:, 1] >= 0) & (px[:, 1] < h)
        visible = float(inside.mean())
        xy = px[inside].astype(int)
        values = gray[xy[:, 1], xy[:, 0]]
        brightness = float(values.mean()) if len(values) else 0.0
        glare = float((values >= GLARE_LEVEL).mean()) if len(values) else 0.0
        raw = marker_sharpness(gray, marker.corners)
        ratio = raw / self.references[point.id]
        reason = self.reason(point, marker.distance, visible, brightness, glare, ratio)
        return Measure(point.id, marker.distance, visible, brightness, glare, ratio, reason, raw)

    def reason(self, point, distance, visible, brightness, glare, ratio):
        """비춘 시간에 넣지 않을 이유. 기준을 모두 통과했으면 None."""
        c = self.cfg
        bright_min = c.brightness_min if point.brightness_min is None else point.brightness_min
        return ("far" if distance > self.limit(point) else
                "outside" if visible < c.visible_min else
                "dark" if brightness < bright_min else
                "glare" if glare > c.glare_max else
                "blur" if ratio < c.sharpness_ratio else None)

    def update(self, gray, t, markers):
        """한 장면을 반영한다. (이 장면의 측정값, 방금 채워진 지점 번호들)"""
        measures = {i: self.measure(gray, m) for i, m in markers.items() if i in self.records}
        good, filled = {}, []
        for i, m in measures.items():
            r = self.records[i]
            r.seen = True
            if m.reason is not None:
                r.rejects[m.reason] = r.rejects.get(m.reason, 0) + 1
                continue
            good[i] = t
            r.good += 1
            # 이어진 두 장면이 모두 통과했을 때만 그 사이를 비춘 시간으로 더한다
            gap = t - self._last_good.get(i, -1e9)
            if 0 < gap <= self.cfg.max_gap_s:
                r.lit_s += gap
                if not r.done and r.lit_s >= self.cfg.need_s - 1e-6:
                    r.done = True
                    filled.append(i)
        self._last_good = good
        return measures, filled

    def leftovers(self):
        return [r for r in self.records.values() if not r.done]


def seconds(record):
    """비춘 시간. 0.98초를 1.0초로 올려 적으면 왜 안 채워졌는지 알 수 없으므로 내려 적는다."""
    return f"{math.floor(record.lit_s * 10 + 1e-6) / 10:.1f}"


def why(record):
    """안 비춤으로 남은 가장 큰 이유. 화면과 점검표에 쓴다."""
    if record.done:
        return ""
    if not record.seen:
        return "표식이 안 보임"
    if record.good:
        s = seconds(record)
        return f"{s}초만 비춤" if s != "0.0" else "스쳐 지나감"
    return REASONS[record.main_reject]
