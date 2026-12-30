"""모의 방. 웹캠, 랜턴, 모델 없이 전체 흐름을 돌려 본다.

room.toml의 방을 어둡게 그리고 랜턴 빛으로 비춘 장면을 만든다. 지점 찾기, 비춤 판정, 안내는
실제와 같은 코드가 이 장면을 보고 판단한다. 이상 찾기만 모델 대신 정답 위치를 돌려준다(모의 검출).
"""

import math
import threading
import time

import cv2
import numpy as np

from .markers import DICTIONARY, MODULES, WALL_AXES, focal_px
from .model import Box, Frame

SCALE = 6            # 벽 그림 1cm당 픽셀
WALLS = ("back", "door", "left", "right", "floor")
EYE = 125.0          # 랜턴 높이(cm)


def _noise(shape, rng, base, amp):
    small = rng.normal(0, 1, (shape[0] // 24 + 2, shape[1] // 24 + 2)).astype(np.float32)
    big = cv2.resize(small, (shape[1], shape[0]), interpolation=cv2.INTER_CUBIC)
    return np.clip(base + amp * big[..., None], 0, 255).astype(np.uint8) * np.ones(3, np.uint8)


class DarkRoom:
    """점검 지점과 이상을 그려 넣은 방. anomalies: {지점: 이상}."""

    def __init__(self, room, anomalies, width=800, height=450, hfov=70.0, seed=1):
        self.room, self.anomalies = room, anomalies
        self.size = (width, height)
        self.f = focal_px(width, height, hfov)
        self.rng = np.random.default_rng(seed)
        self._make_walls()
        x, y = np.meshgrid(np.arange(width) - width / 2, np.arange(height) - height / 2)
        self._rays = np.stack([x / self.f, y / self.f, np.ones_like(x)], axis=-1).astype(np.float32)
        self._norm = np.linalg.norm(self._rays, axis=-1)
        self._grain = self.rng.normal(0, 2.0, (6, height, width, 1)).astype(np.float32)  # 어두운 곳의 잡티
        angle = np.arctan(np.hypot(self._rays[..., 0], self._rays[..., 1]))
        self._beam = (np.exp(-(angle / math.radians(17)) ** 2) + 0.04).astype(np.float32)  # 가운데가 밝은 손전등

    # ---- 벽 그림 ----

    def _wall_size(self, wall):
        r = self.room
        return {"back": (r.width, r.height), "door": (r.width, r.height), "left": (r.depth, r.height),
                "right": (r.depth, r.height), "floor": (r.width, r.depth)}[wall]

    def _origin(self, wall):
        """벽 그림 왼쪽 위 모서리의 방 좌표."""
        r = self.room
        return np.array({"back": (0, r.depth, r.height), "door": (r.width, 0, r.height), "left": (0, 0, r.height),
                         "right": (r.width, r.depth, r.height), "floor": (0, r.depth, 0)}[wall], float)

    def _make_walls(self):
        self._offset, walls, top = {}, [], 0
        wide = max(self._wall_size(w)[0] for w in WALLS) * SCALE
        for wall in WALLS:
            w, h = (int(v * SCALE) for v in self._wall_size(wall))
            img = np.zeros((h, int(wide), 3), np.uint8)
            img[:, :w] = _noise((h, w), self.rng, 105 if wall == "floor" else 150, 7)
            for p in [self.room.door, *self.room.points]:
                if p.wall == wall:
                    self._draw_point(img, wall, p)
            self._offset[wall] = top
            walls.append(img)
            top += h
        self._atlas = np.vstack(walls)

    def _draw_point(self, img, wall, p):
        axes = WALL_AXES[wall]
        d = np.array([p.x, p.y, p.z]) - self._origin(wall)
        cx, cy = d @ axes[:, 0] * SCALE, -(d @ axes[:, 1]) * SCALE
        cell = max(1, round(p.marker_cm * SCALE / MODULES))
        n = cell * (MODULES + 2)
        m = np.full((n, n), 235, np.uint8)
        m[cell:-cell, cell:-cell] = np.where(cv2.aruco.generateImageMarker(DICTIONARY, p.id, cell * MODULES), 235, 18)
        side = round(p.marker_cm * SCALE * (MODULES + 2) / MODULES)
        m = cv2.resize(m, (side, side), interpolation=cv2.INTER_AREA)
        x, y = int(cx - side / 2), int(cy - side / 2)
        img[y:y + side, x:x + side] = m[..., None]
        if p.id == 0:
            return
        right, down, w, h = (v * SCALE for v in p.area)
        self._draw_thing(img, p, int(cx + right), int(cy + down), int(w), int(h))

    def _draw_thing(self, img, p, x, y, w, h):
        c, kind = (x, y), self.anomalies.get(p.id)
        r = min(w, h) // 2 - 6
        if p.wall == "floor":
            pass
        elif p.crack:
            cv2.rectangle(img, (x - w // 2, y - h // 2), (x + w // 2, y + h // 2), (160, 165, 168), -1)
        elif "배관" in p.name:
            cv2.rectangle(img, (x - w // 2, y - h // 4), (x + w // 2, y + h // 4), (150, 140, 120), -1)
            cv2.rectangle(img, (x - w // 10, y - h // 3), (x + w // 10, y + h // 3), (180, 170, 150), -1)
        elif "밸브" in p.name:
            cv2.circle(img, c, r, (60, 60, 190), r // 4)
            cv2.line(img, (x - r, y), (x + r, y), (60, 60, 190), r // 5)
        elif "계기" in p.name:
            cv2.circle(img, c, r, (225, 225, 225), -1)
            cv2.circle(img, c, r, (70, 70, 70), 4)
            cv2.line(img, c, (x + r // 2, y - r // 2), (40, 40, 200), 4)
        else:
            cv2.rectangle(img, (x - r, y - r), (x + r, y + r), (175, 175, 165), -1)
            cv2.rectangle(img, (x - r, y - r), (x + r, y + r), (80, 80, 80), 3)
        if kind == "water":
            cv2.ellipse(img, c, (w // 2 - 8, h // 3), 8, 0, 360, (125, 105, 78), -1)
            cv2.ellipse(img, (x - w // 8, y - h // 10), (w // 6, h // 14), 8, 0, 360, (225, 220, 210), -1)
        elif kind == "rust":
            for _ in range(60):
                q = (x + int(self.rng.normal(0, w / 9)), y + int(self.rng.normal(0, h / 9)))
                cv2.circle(img, q, int(self.rng.integers(2, 9)), (30, 65, int(self.rng.integers(120, 175))), -1)
        elif kind == "crack":
            pts = [(x - w // 2 + 4 + i * (w - 8) // 12, y + int(self.rng.normal(0, h / 14))) for i in range(13)]
            cv2.polylines(img, [np.array(pts, np.int32)], False, (45, 45, 45), 1, cv2.LINE_AA)
        elif kind == "cover_open":
            cv2.rectangle(img, (x - r + 6, y - r + 6), (x + r // 3, y + r - 6), (25, 25, 25), -1)
        elif kind == "hole":
            cv2.ellipse(img, c, (w // 3, h // 3), 0, 0, 360, (12, 12, 12), -1)

    # ---- 장면 ----

    def area_center(self, point):
        axes = WALL_AXES[point.wall]
        right, down, _, _ = point.area
        # 표식과 영역이 함께 들어오도록 둘 사이를 본다
        return np.array([point.x, point.y, point.z]) + axes[:, 0] * right * 0.6 - axes[:, 1] * down * 0.6

    @staticmethod
    def rotation(yaw, pitch):
        """카메라 [오른쪽, 아래, 앞] 축을 방 좌표로. yaw는 맞은편 벽이 0도, 오른쪽이 +."""
        a, b = math.radians(yaw), math.radians(pitch)
        right = np.array([math.cos(a), -math.sin(a), 0])
        fwd = np.array([math.sin(a) * math.cos(b), math.cos(a) * math.cos(b), math.sin(b)])
        return np.stack([right, np.cross(fwd, right), fwd], axis=1)

    def render(self, pos, yaw, pitch, blur_px=(0.0, 0.0), power=1.0):
        """pos에서 yaw, pitch로 비춘 장면. blur_px는 노출 시간 동안 화면이 움직인 양."""
        r = self.room
        rot = self.rotation(yaw, pitch).astype(np.float32)
        d = self._rays @ rot.T
        planes = {"left": (0, 0), "right": (0, r.width), "door": (1, 0), "back": (1, r.depth), "floor": (2, 0)}
        best = np.full(d.shape[:2], 1e4, np.float32)
        mx, my, facing = np.full_like(best, -1), np.full_like(best, -1), np.zeros_like(best)
        with np.errstate(divide="ignore", invalid="ignore", over="ignore"):
            for wall, (axis, value) in planes.items():
                t = np.float32(value - pos[axis]) / d[..., axis]
                hit = (t > 0) & (t < best)
                if not hit.any():
                    continue
                ax = WALL_AXES[wall]
                start = pos - self._origin(wall)
                w, h = self._wall_size(wall)
                u = np.float32(start @ ax[:, 0]) + (self._rays @ (rot.T @ ax[:, 0]).astype(np.float32)) * t
                v = -np.float32(start @ ax[:, 1]) - (self._rays @ (rot.T @ ax[:, 1]).astype(np.float32)) * t
                ok = hit & (u >= 0) & (u < w) & (v >= 0) & (v < h)
                np.copyto(best, t, where=hit)
                np.copyto(mx, np.where(ok, u * SCALE, -1), where=hit)
                np.copyto(my, np.where(ok, v * SCALE + self._offset[wall], -1), where=hit)
                np.copyto(facing, np.abs(d[..., axis]), where=hit)
        dist = best * self._norm
        color = cv2.remap(self._atlas, mx, my, cv2.INTER_LINEAR, borderMode=cv2.BORDER_CONSTANT)
        light = power * 1.5 * self._beam * (facing / self._norm) / (1 + (dist / 110) ** 2) + 0.004
        img = np.clip(color * light[..., None], 0, 255)
        img = np.float32(255 ** 0.2) * cv2.pow(img, 0.8)  # 카메라의 밝기 곡선
        n = int(round(math.hypot(*blur_px)))
        if n >= 2:
            k = np.zeros((2 * (n // 2) + 1,) * 2, np.float32)
            c = n // 2
            e = np.array(blur_px) / 2
            cv2.line(k, tuple(int(round(v)) for v in c - e), tuple(int(round(v)) for v in c + e), 1)
            img = cv2.filter2D(img, -1, k / k.sum())
        img += self._grain[self.rng.integers(len(self._grain))]
        return np.clip(img, 0, 255).astype(np.uint8)

    def find_anomalies(self, pos, yaw, pitch):
        """화면에 들어온 이상의 정답 박스."""
        rot, (w, h), out = self.rotation(yaw, pitch), self.size, []
        for pid, cls in self.anomalies.items():
            p = self.room.by_id[pid]
            axes = WALL_AXES[p.wall]
            right, down, aw, ah = p.area
            c = np.array([p.x, p.y, p.z]) + axes[:, 0] * right - axes[:, 1] * down
            pts = np.array([c + axes[:, 0] * sx * aw * 0.35 + axes[:, 1] * sy * ah * 0.35
                            for sx in (-1, 1) for sy in (-1, 1)])
            cam = (pts - pos) @ rot
            if (cam[:, 2] < 5).any():
                continue
            u, v = self.f * cam[:, 0] / cam[:, 2] + w / 2, self.f * cam[:, 1] / cam[:, 2] + h / 2
            if u.min() >= 0 and u.max() < w and v.min() >= 0 and v.max() < h:
                out.append(Box(cls, 0.9, float(u.min()), float(v.min()), float(u.max()), float(v.max())))
        return out


# 이상을 숨긴 곳. 기획서의 시연 화면과 같다(물, 녹, 균열)에 열린 덮개와 구멍을 더했다
DEMO_ANOMALIES = {4: "cover_open", 5: "rust", 6: "crack", 9: "hole", 10: "water"}

# (지점, 거리cm, 옮겨 가는 시간, 머무는 시간). 지점 0은 출입구.
# 3번은 빨리 지나가고 8번은 안 비춘 채 나가려다가, 안내를 받고 다시 비춘다
DEMO_SCRIPT = [
    (0, 120, 0.0, 1.5), (1, 95, 1.2, 1.5), (2, 100, 1.5, 1.5), (3, 110, 0.7, 0.1), (4, 100, 0.6, 1.8),
    (5, 100, 1.3, 1.8), (6, 95, 1.0, 1.6), (6, 33, 0.8, 1.8), (7, 100, 1.2, 1.5), (9, 95, 1.3, 1.8),
    (10, 95, 1.2, 1.8), (0, 120, 1.6, 6.5), (3, 100, 2.0, 1.8), (8, 100, 2.5, 1.8), (0, 120, 2.0, 1.5),
]


class Walk:
    """정해진 순서대로 방을 돌며 비추는 사람. at(t) → (위치, yaw, pitch)."""

    def __init__(self, dark, script):
        self.keys, t = [], 0.0
        for pid, dist, move, hold in script:
            p = dark.room.by_id[pid]
            target = dark.area_center(p)
            out = WALL_AXES[p.wall][:, 2]
            if p.wall == "floor":  # 바닥은 문 쪽에 서서 비스듬히 내려다본다
                pos = target + np.array([0, -0.55, 0.835]) * dist
            else:
                pos = target + out * dist
                pos[2] += 5
            v = target - pos
            yaw = math.degrees(math.atan2(v[0], v[1]))
            pitch = math.degrees(math.atan2(v[2], math.hypot(v[0], v[1])))
            if self.keys:  # 가까운 쪽으로 돈다
                last = self.keys[-1][2]
                yaw = last + (yaw - last + 180) % 360 - 180
            t += move
            self.keys.append((t, pos, yaw, pitch))
            t += hold
            self.keys.append((t, pos, yaw, pitch))
        self.length = t

    def at(self, t):
        prev = self.keys[0]
        for key in self.keys:
            if key[0] >= t:
                a = 1.0 if key[0] == prev[0] else (t - prev[0]) / (key[0] - prev[0])
                a = a * a * (3 - 2 * a)
                shake = 0.25 * math.sin(7 * t), 0.2 * math.sin(5.3 * t + 1)
                return (prev[1] + (key[1] - prev[1]) * a, prev[2] + (key[2] - prev[2]) * a + shake[0],
                        prev[3] + (key[3] - prev[3]) * a + shake[1])
            prev = key
        return prev[1], prev[2], prev[3]


class SimCamera(threading.Thread):
    """모의 방을 실제 시간에 맞춰 찍는다. 자이로 각도와 이상 정답도 함께 낸다."""

    exposure_s = 1 / 120

    def __init__(self, room, script=DEMO_SCRIPT, anomalies=None, fps=15.0, size=(800, 450)):
        super().__init__(daemon=True, name="sim")
        self.dark = DarkRoom(room, DEMO_ANOMALIES if anomalies is None else anomalies, *size)
        self.walk = Walk(self.dark, script)
        self.fps = fps
        self.yaw_now = 0.0
        self._cond = threading.Condition()
        self._frame, self._seq = None, 0
        self._poses = {}
        self._stop_evt = threading.Event()

    def shoot(self, t):
        pos, yaw, pitch = self.walk.at(t)
        _, y2, p2 = self.walk.at(t + 0.01)
        k = self.dark.f * math.radians(1) * self.exposure_s / 0.01
        image = self.dark.render(pos, yaw, pitch, ((y2 - yaw) * k, (p2 - pitch) * k))
        self.yaw_now = -yaw + 0.05 * t  # 자이로는 반시계 방향이 +이고 조금씩 밀린다
        self._seq += 1
        frame = Frame(image, t, self._seq)
        self._poses[self._seq] = (pos, yaw, pitch)
        self._poses.pop(self._seq - 100, None)
        return frame

    def detect(self, frame, center=None):
        """AnomalyFinder가 모델 대신 부른다."""
        pose = self._poses.get(frame.seq)
        return self.dark.find_anomalies(*pose) if pose else []

    def run(self):
        start = time.monotonic()
        while not self._stop_evt.is_set():
            t = time.monotonic() - start
            frame = self.shoot(t)
            with self._cond:
                self._frame = frame
                self._cond.notify_all()
            self._stop_evt.wait(max(0.0, t + 1 / self.fps - (time.monotonic() - start)))

    def wait_new(self, after_seq, timeout):
        with self._cond:
            self._cond.wait_for(lambda: self._frame is not None and self._frame.seq > after_seq, timeout)
            f = self._frame
            return f if f is not None and f.seq > after_seq else None

    def status(self):
        return {"error": None, "exposure_locked": True}

    def stop(self):
        self._stop_evt.set()


class SimLink:
    """ESP32 대신 모의 자이로 값을 주고, 떨림을 기록한다."""

    def __init__(self, camera):
        self.camera = camera
        self.buzzes = []
        self.shown = (0, False)

    def start(self):
        pass

    def yaw(self):
        return self.camera.yaw_now

    def buzz(self, pattern):
        self.buzzes.append(pattern)

    def show(self, led, aiming):
        self.shown = (led, aiming)

    def status(self):
        return {"connected": True, "error": None, "gyro": True, "sim": True, "aiming": self.shown[1]}

    def stop(self):
        pass
