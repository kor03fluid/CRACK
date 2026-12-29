"""기준 사진 찍기: python -m cracktern register

지점마다 랜턴을 멈춘 채 2초쯤 비추면 그때의 선명도를 reference.json에 적는다.
비춤 판정은 이 값의 50%를 넘는 장면만 인정한다. 웹캠이나 손전등을 바꾸면 다시 찍는다.
"""

import argparse
import os
import sys

import cv2
import numpy as np

from . import config, references
from .judge import REASONS, Judge
from .markers import MarkerFinder

NEED = 30  # 지점마다 모을 장면 수


class Collector:
    """멈춰서 비춘 장면만 골라 지점별 기준 선명도를 구한다."""

    def __init__(self, cfg, room):
        self.finder = MarkerFinder(room, cfg.camera.hfov_deg)
        self.judge = Judge(cfg.judge, room)
        self.values, self.last = {}, {}
        self.done = {}
        self.still_px = 3 * cfg.camera.width / 1920  # 1/120초 노출 동안 약 0.75픽셀 번지는 빠르기

    def add(self, gray):
        """(지점, 안내 문장) 목록."""
        out, seen = [], self.finder.find(gray)
        for i, m in seen.items():
            if i not in self.judge.records or i in self.done:
                continue
            q = self.judge.measure(gray, m)
            before, self.last[i] = self.last.get(i), m.corners
            if q.reason not in (None, "blur"):
                out.append((i, REASONS[q.reason]))
            elif before is not None and np.abs(before - m.corners).max() < self.still_px:  # 화면에서 거의 안 움직임
                v = self.values.setdefault(i, [])
                v.append(q.raw_sharpness)
                if len(v) >= NEED:
                    self.done[i] = float(np.median(v))
                    out.append((i, f"완료 (선명도 {self.done[i]:.4f}, 밝기 {q.brightness:.0f})"))
        self.last = {i: c for i, c in self.last.items() if i in seen}
        return out


def main(argv=None):
    from .capture import Camera, source

    a = argparse.ArgumentParser(prog="python -m cracktern register", description="지점별 기준 선명도 재기")
    a.add_argument("--config", default="config.toml")
    a.add_argument("--room", default="room.toml")
    a.add_argument("--camera", help="카메라 번호. 안 적으면 config.toml의 device")
    a = a.parse_args(argv)
    try:
        cfg = config.load(a.config) if os.path.exists(a.config) else config.Config()
        room = config.load_room(a.room)
        saved = references.load()
    except (ValueError, OSError) as e:
        sys.exit(str(e))
    c = Collector(cfg, room)
    camera = Camera(source(a.camera, cfg.camera), cfg.camera)
    camera.start()
    print("지점마다 랜턴을 멈춘 채 비추세요. 다 했으면 Ctrl+C", flush=True)
    seq, shown = 0, None
    try:
        while len(c.done) < len(room.points) and not camera.ended:
            frame = camera.wait_new(seq, 1.0)
            if frame is None:
                note = camera.error or "새 장면을 기다리는 중"
                if note != shown:
                    print(note, flush=True)
                    shown = note
                continue
            seq = frame.seq
            for i, text in c.add(cv2.cvtColor(frame.image, cv2.COLOR_BGR2GRAY)):
                if (i, text) != shown:
                    print(f"{i}번 {room.by_id[i].name}: {text}", flush=True)
                    shown = (i, text)
    except KeyboardInterrupt:
        pass
    finally:
        camera.stop()
    if c.done:
        references.save({**saved, **c.done})
    left = [str(p.id) for p in room.points if p.id not in c.done and p.id not in saved]
    print(f"{len(c.done)}곳을 {references.PATH}에 적었습니다." + (f" 남은 지점: {', '.join(left)}" if left else ""))


if __name__ == "__main__":
    main()
