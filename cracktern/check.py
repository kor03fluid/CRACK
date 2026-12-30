"""웹캠 시험: python -m cracktern check

기획서의 "먼저 확인할 것" 세 가지를 잰다.
1. 노출을 수동으로 고정할 수 있는지
2. 불 끈 방에서 2m 거리의 표식이 읽히는지
3. 40cm에서 초점이 맞고 1mm 균열이 보이는지(사진을 남겨 눈으로 확인)

손전등을 켜고 표식을 비춘 채 실행한다. 거리를 자로 재서 --distance 200 처럼 적으면 웹캠의 실제 화각도 계산한다.
"""

import argparse
import math
import os
import sys
import time

import cv2
import numpy as np

from . import capture, config
from .capture import set_exposure
from .judge import Judge
from .markers import MarkerFinder


def hfov_from_distance(long_side, corners, marker_cm, distance_cm):
    """정면에서 distance_cm 떨어져 찍은 표식의 크기로 화면 긴 쪽의 화각을 구한다."""
    side = np.mean([np.linalg.norm(corners[i] - corners[i - 1]) for i in range(4)])
    return math.degrees(2 * math.atan(long_side / 2 / (side * distance_cm / marker_cm)))


def turn_needed(corners):
    """벽 표식의 윗변이 화면 위로 오려면 시계 방향으로 몇 도 더 돌려야 하는지. 웹캠을 세워 달았을 때 쓴다."""
    x, y = corners[:2].mean(axis=0) - corners[2:].mean(axis=0)
    return round(-math.degrees(math.atan2(x, -y)) / 90) * 90 % 360


def _brightness(cap):
    for _ in range(12):  # 바꾼 노출이 반영될 때까지 몇 장 버린다
        cap.read()
    values = [float(img.mean()) for ok, img in (cap.read() for _ in range(5)) if ok]
    return float(np.median(values)) if values else None


def exposure_test(cap, seconds):
    """노출을 4배 바꿨을 때 밝기가 따라 바뀌면 고정된 것이다. (통과, 설명)"""
    set_exposure(cap, seconds)
    short = _brightness(cap)
    set_exposure(cap, seconds * 4)
    long = _brightness(cap)
    set_exposure(cap, seconds)
    if short is None or long is None:
        return False, "카메라에서 장면이 오지 않음"
    text = f"1/{round(1 / seconds)}초에서 {short:.0f}, 4배 길게 했을 때 {long:.0f}"
    if long < 8:
        return None, f"너무 어두워 비교할 수 없음({text}). 손전등을 켜고 다시 하세요"
    return long > 1.4 * short, text


def list_cameras(out, count=5):
    """번호마다 사진을 남긴다. 어느 것이 랜턴 웹캠인지는 사진을 보고 고른다."""
    found = 0
    for i in range(count):
        cap = cv2.VideoCapture(i, cv2.CAP_DSHOW if capture.WINDOWS else cv2.CAP_ANY)
        frames = [cap.read() for _ in range(10)] if cap.isOpened() else []  # 처음 몇 장은 어둡게 나온다
        cap.release()
        if not frames or not frames[-1][0]:
            continue
        found += 1
        path = save(out, f"camera-{i}.jpg", frames[-1][1])
        print(f"{i}번 카메라: {path}", flush=True)
    print("랜턴 웹캠의 번호를 config.toml의 device에 적으세요." if found else "연결된 카메라를 찾지 못했습니다.")


def save(folder, name, image):
    os.makedirs(folder, exist_ok=True)
    ok, jpg = cv2.imencode(".jpg", image, [cv2.IMWRITE_JPEG_QUALITY, 95])  # imwrite는 윈도우 한글 경로에서 실패한다
    path = os.path.join(folder, name)
    if ok:
        with open(path, "wb") as f:
            f.write(jpg.tobytes())
    return path


def main(argv=None):
    a = argparse.ArgumentParser(prog="python -m cracktern check", description="웹캠 시험")
    a.add_argument("--config", default="config.toml")
    a.add_argument("--room", default="room.toml")
    a.add_argument("--camera", type=int, help="카메라 번호. 안 적으면 config.toml의 device")
    a.add_argument("--list", action="store_true", help="연결된 카메라마다 사진을 한 장씩 찍어 몇 번인지 찾는다")
    a.add_argument("--seconds", type=float, default=10.0)
    a.add_argument("--distance", type=float, help="웹캠에서 표식까지 자로 잰 거리(cm). 정면에서 잰다")
    a = a.parse_args(argv)
    try:
        cfg = config.load(a.config) if os.path.exists(a.config) else config.Config()
        room = config.load_room(a.room)
    except (ValueError, OSError) as e:
        sys.exit(str(e))
    out = os.path.join(cfg.log_dir, time.strftime("check-%Y%m%d-%H%M%S"))
    if a.list:
        return list_cameras(out)
    device = cfg.camera.device if a.camera is None else a.camera
    cap, _ = capture.open_camera(device, cfg.camera)
    if not cap.isOpened():
        sys.exit(f"카메라를 열 수 없음: {device}번. python -m cracktern check --list 로 번호를 찾으세요")
    try:
        ok, text = exposure_test(cap, cfg.camera.exposure_s)
        print(f"[노출 고정] {'확인 못함' if ok is None else '됨' if ok else '안 됨. 웹캠을 바꿔야 합니다'} · {text}", flush=True)

        finder, judge = MarkerFinder(room, cfg.camera.hfov_deg), Judge(cfg.judge, room)
        total, seen, best, size = 0, {}, {}, None
        print(f"{a.seconds:g}초 동안 표식을 비추세요.", flush=True)
        end = time.monotonic() + a.seconds
        while time.monotonic() < end:
            ok, image = cap.read()
            if not ok:
                break
            total += 1
            image = capture.upright(image, cfg.camera)
            size = image.shape
            gray = cv2.cvtColor(image, cv2.COLOR_BGR2GRAY)
            for i, m in finder.find(gray).items():
                if i == 0:
                    seen.setdefault(0, []).append((m.distance, None, m.corners))
                    continue
                q = judge.measure(gray, m)
                seen.setdefault(i, []).append((m.distance, q, m.corners))
                if i not in best or q.raw_sharpness > best[i][0]:
                    best[i] = (q.raw_sharpness, image)
    finally:
        cap.release()
    if not total:
        sys.exit("카메라에서 장면이 오지 않음")
    fps = total / a.seconds
    want = cfg.camera
    print(f"[화면] {size[1]}x{size[0]}, 초당 {fps:.0f}장"
          + ("" if sorted(size[:2]) == sorted((want.width, want.height)) else f" · 설정한 {want.width}x{want.height}로 안 나옴")
          + ("" if fps >= 12 else " · 너무 느려 비춘 시간이 덜 쌓입니다. USB 단자를 바꾸거나 화면 크기를 줄이세요"))
    if not seen:
        print("[표식] 하나도 못 읽음. 거리, 빛, 초점을 확인하세요")
    turns = [turn_needed(r[2]) for i, rows in seen.items() if room.by_id[i].wall != "floor" for r in rows]
    if turns and (turn := max(set(turns), key=turns.count)):
        print(f"[화면 방향] 돌아가 있음 → config.toml의 rotate를 {(cfg.camera.rotate + turn) % 360}으로 바꾸세요")
    for i, rows in sorted(seen.items()):
        line = f"[표식 {i}번] {100 * len(rows) / total:.0f}% 읽음, 계산한 거리 {np.median([r[0] for r in rows]):.0f}cm"
        if i:
            line += (f", 밝기 {np.median([r[1].brightness for r in rows]):.0f}"
                     f", 선명도 {100 * np.median([r[1].sharpness for r in rows]):.0f}%")
        print(line)
        if a.distance:
            fov = np.median([hfov_from_distance(max(size[:2]), r[2], room.by_id[i].marker_cm, a.distance) for r in rows])
            print(f"          화각 {fov:.1f}도 → config.toml의 hfov_deg에 적으세요")
    for i, (_, image) in best.items():
        save(out, f"{i:02d}.jpg", image)
    if best:
        print(f"가장 또렷한 사진을 {out}에 남겼습니다. 균열이 눈으로 보이는지 확인하세요.")


if __name__ == "__main__":
    main()
