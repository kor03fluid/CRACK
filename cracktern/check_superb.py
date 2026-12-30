"""Superb AI 연결 확인: python -m cracktern superb

키 → 모델 상태 → 시험 그림 한 장 순서로 확인하고, 막힌 곳에서 무엇을 고칠지 알려준다.
카메라 사진은 보내지 않는다. --photo로 사진을 직접 고르면 그 사진만 보낸다.
"""

import argparse
import base64
import os
import sys
import time

import cv2
import numpy as np

from . import config
from .check import save
from .detector import DetectorError, SuperbDetector, connect, explain
from .model import ANOMALIES, TARGETS, Frame

CIRCLE = (320, 480, 120)  # 시험 그림의 빨간 원: 가운데 x, y, 반지름. 좌표가 뒤집히면 드러나게 한쪽에 둔다
SIZE = (1280, 720)


def sample_picture():
    image = np.full((SIZE[1], SIZE[0], 3), 235, np.uint8)
    cv2.circle(image, CIRCLE[:2], CIRCLE[2], (30, 30, 210), -1)
    return image


def on_circle(g):
    """돌아온 박스가 빨간 원과 겹치는 정도(0~1). 좌표가 픽셀이라는 문서의 설명을 실제 답으로 확인한다."""
    x, y, r = CIRCLE
    w = min(g.x + g.w, x + r) - max(g.x, x - r)
    h = min(g.y + g.h, y + r) - max(g.y, y - r)
    both = max(w, 0) * max(h, 0)
    return both / (g.w * g.h + 4 * r * r - both)


def say(name, ok, text):
    print(f"[{name}] {'됨' if ok else '안 됨'} · {text}", flush=True)
    return ok


def model_ready(client, cfg):
    """모델이 지금 답할 수 있는지. 배포 모델은 라벨 이름도 본다."""
    if cfg.provider == "deployment":
        d = client.deployments.get(cfg.deployment_id)
        if d.status != "ready":
            return say("모델", False, f"배포 상태가 {d.status}. ready가 된 뒤 다시 하세요" + (f" · {d.error}" if d.error else ""))
        names = {c.name.strip().lower() for c in d.capability.class_map} if d.capability else set()
        unknown = sorted(names - {*ANOMALIES, *TARGETS})
        if unknown:
            return say("모델", False, f"프로그램이 모르는 라벨이 있음: {', '.join(unknown)}. README의 라벨 이름으로 학습하세요")
        missing = sorted(set(ANOMALIES) - names)
        return say("모델", True, f"{d.name} 준비됨" + (f" · 이 라벨은 못 찾음: {', '.join(missing)}" if missing else ""))
    status = client.foundation.get("zero").status
    if status == "ready":
        return say("모델", True, "ZERO 준비됨")
    return say("모델", False, "ZERO가 켜지는 중입니다. 1~2분 뒤 다시 하세요" if status == "warming" else
               f"ZERO가 꺼져 있습니다({status}). 정해진 시간에만 켜질 수 있으니 Superb AI에 운영 시간을 물어보세요")


def send_picture(client, cfg):
    """시험 그림을 보내 답, 걸린 시간, 좌표를 확인한다."""
    ok, jpg = cv2.imencode(".jpg", sample_picture(), [cv2.IMWRITE_JPEG_QUALITY, cfg.jpeg_quality])
    data = base64.b64encode(jpg.tobytes()).decode()
    zero, times = cfg.provider == "zero", []
    for _ in range(2):  # 첫 번은 연결하는 시간이 더해진다
        start = time.monotonic()
        if zero:
            r = client.foundation.predict("zero", image={"image_b64": data}, text_prompts=["red circle"], confidence=0.3)
        else:
            r = client.deployments.predict(cfg.deployment_id, image_b64=data, confidence=cfg.score)
        times.append(time.monotonic() - start)
    say("답", True, f"{times[-1]:.1f}초 걸림(처음에는 {times[0]:.1f}초)")
    if times[-1] > cfg.timeout_s:
        say("속도", False, f"프로그램은 {cfg.timeout_s:g}초까지만 기다립니다. config.toml의 [detector]에 "
                          f"timeout_s = {times[-1] * 2:.0f}.0을 적으세요")
        return False
    if not zero:
        return True
    boxes = [p.geometry for p in r.predictions if p.geometry.type == "bbox"]
    if not boxes:
        print("[위치] 확인 못함 · 답은 왔지만 그림 속 빨간 원을 찾지 못했습니다. --photo로 실제 사진을 시험하세요")
        return True
    good = max(map(on_circle, boxes)) > 0.5
    return say("위치", good, "빨간 원을 제자리에서 찾음" if good else
               f"박스 위치가 그림과 다릅니다: {[(round(g.x, 2), round(g.y, 2), round(g.w, 2), round(g.h, 2)) for g in boxes[:3]]}. "
               "이 줄을 그대로 알려주세요")


def try_photo(client, cfg, path):
    """고른 사진에서 이상 5종을 찾아 박스를 그린 사진을 남긴다."""
    data = np.fromfile(path, np.uint8)
    image = cv2.imdecode(data, cv2.IMREAD_COLOR) if data.size else None
    if image is None:
        return say("사진", False, f"사진으로 열 수 없음: {path}")
    boxes = SuperbDetector(cfg, client).detect(Frame(image, 0.0))
    for b in boxes:
        a, c = (round(b.x1), round(b.y1)), (round(b.x2), round(b.y2))
        cv2.rectangle(image, a, c, (0, 0, 255), 3)
        cv2.putText(image, f"{b.cls} {b.score:.2f}", (a[0], max(a[1] - 8, 20)), cv2.FONT_HERSHEY_SIMPLEX, 0.8, (0, 0, 255), 2)
    found = ", ".join(f"{ANOMALIES[b.cls][0]} {b.score:.0%}" for b in boxes) or "찾은 이상 없음"
    return say("사진", True, f"{found} · {save('logs', time.strftime('superb-%Y%m%d-%H%M%S.jpg'), image)}")


def main(argv=None):
    a = argparse.ArgumentParser(prog="python -m cracktern superb", description="Superb AI 연결 확인")
    a.add_argument("--config", default="config.toml")
    a.add_argument("--photo", help="이상 5종을 찾아볼 사진. 이 사진은 Superb AI 서버로 보내진다")
    a = a.parse_args(argv)
    try:
        cfg = (config.load(a.config) if os.path.exists(a.config) else config.Config()).detector
        off = cfg.provider == "none"
        if off:
            cfg.provider = "zero"
        SuperbDetector(cfg, client=object())  # 설정을 먼저 본다
        client = connect(60.0)
    except (ValueError, OSError) as e:
        sys.exit(f"[준비] 안 됨 · {e}")
    from superb_ai import APIError

    try:
        ok = model_ready(client, cfg) and send_picture(client, cfg)
        if ok and a.photo:
            ok = try_photo(client, cfg, a.photo)
    except APIError as e:
        sys.exit(f"[연결] 안 됨 · {explain(e)}")
    except (DetectorError, OSError) as e:
        sys.exit(f"[사진] 안 됨 · {e}")
    finally:
        client.close()
    if not ok:
        sys.exit(1)
    print("Superb AI에 연결됩니다." + (' 이제 config.toml의 provider = "none"을 "zero"로 바꾸면 켜집니다.' if off else ""))


if __name__ == "__main__":
    main()
