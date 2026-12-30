"""장면 하나를 받아 지점 찾기 → 비춤 판정 → 이상 찾기 → 안내 → 기록 순서로 처리한다."""

import queue
import threading
import time
from collections import deque

import cv2
import numpy as np

from .config import DOOR_ID
from .guide import Guide
from .heading import Heading
from .judge import Judge, why
from .link import LED_CLEAR, LED_FAULT, LED_LEFT, LED_OFF, LED_WORK
from .markers import MarkerFinder
from .model import ANOMALIES, Phase, State
from .report import csv_bytes, result

DOOR_VIEW = (0.4, 0.5)  # 출입구 표식이 화면 가운데 이만큼(긴 쪽, 짧은 쪽) 안에 있어야 비춘 것으로 본다
STALE_S = 1.0  # 이만큼 새 장면이 없으면 고장으로 알린다


class Pipeline:
    def __init__(self, cfg, room, camera, anomalies, link, voice, report, references=None):
        self.cfg, self.room = cfg, room
        self.camera, self.anomalies = camera, anomalies
        self.link, self.voice, self.report = link, voice, report
        self.finder = MarkerFinder(room, cfg.camera.hfov_deg)
        self.judge = Judge(cfg.judge, room, references)
        self.heading = Heading()
        self.registered = len(references or {})
        self.guide = Guide(cfg.guide, self.judge, self._say, link.buzz)
        self.messages = deque(maxlen=30)
        self.latest = None        # (장면, 표식들, 측정값들). 화면에 그릴 때 쓴다
        self.fps = 0.0
        self._last_t = 0.0
        self._commands = queue.Queue()
        self._stop_evt = threading.Event()

    def _say(self, text):
        self.messages.append({"time": time.strftime("%H:%M:%S"), "text": text})
        self.voice.say(text)

    # ---- 실행 ----

    def run(self):
        seq, last = 0, time.monotonic()
        while not self._stop_evt.is_set():
            frame = self.camera.wait_new(seq, 0.1)
            now = time.monotonic()
            self._run_commands(self._last_t)
            if frame is not None:
                seq, last = frame.seq, now
                self.step(frame)
            fault = now - last > STALE_S and not self.camera.status().get("ended")  # 영상이 끝난 것은 고장이 아니다
            self.link.show(LED_FAULT if fault else self._led(), self.guide.aiming and not fault)

    def stop(self):
        self._stop_evt.set()

    def command(self, name):
        """웹 화면의 단추. 처리 스레드에서 차례로 한다."""
        if name not in ("check", "finish", "restart"):
            return False
        self._commands.put(name)
        return True

    def _run_commands(self, t):
        while True:
            try:
                name = self._commands.get_nowait()
            except queue.Empty:
                return
            before = self.guide.phase
            active = before in (Phase.INSPECT, Phase.RELIGHT)
            if name == "restart":
                self._restart()
            elif name == "check" and active:
                self.guide.check(t, self._relative)
            elif name == "finish" and active:
                self.guide.finish()
            self._follow_phase(before, bool(active and name != "restart"))

    def _restart(self):
        self.judge.reset()
        self.anomalies.reset()
        self.guide.reset()
        self.messages.clear()

    def _relative(self, point):
        return self.heading.relative(point, self.link.yaw())

    # ---- 장면 처리 ----

    def step(self, frame):
        gray = cv2.cvtColor(frame.image, cv2.COLOR_BGR2GRAY)
        markers = self.finder.find(gray)
        yaw = self.link.yaw()
        self.heading.update(markers, yaw)
        before = self.guide.phase
        if before in (Phase.INSPECT, Phase.RELIGHT):
            measures, filled = self.judge.update(gray, frame.t, markers)
            self._look_for_anomalies(frame, markers, measures)
        else:  # 점검하지 않을 때도 화면에는 지금 재는 값을 보여준다. 기록에는 넣지 않는다
            measures, filled = {i: self.judge.measure(gray, m) for i, m in markers.items() if i != DOOR_ID}, []
        self.guide.step(frame.t, self._door_lit(gray, markers), measures, filled, self._relative,
                        self.heading.tracking(yaw))
        for i in filled:
            self.report.photo(i, "lit", frame.image)
        self._follow_phase(before, bool(filled))
        self._new_anomalies()
        self.latest = (frame, markers, measures)
        if frame.t > self._last_t > 0:
            self.fps = 0.9 * self.fps + 0.1 / (frame.t - self._last_t)
        self._last_t = frame.t

    def _door_lit(self, gray, markers):
        """화면 가장자리에 걸리거나 멀리서 보인 출입구 표식으로 점검을 시작하거나 끝내지 않는다."""
        m = markers.get(DOOR_ID)
        if m is None or m.distance > self.cfg.judge.max_distance_cm:
            return False
        h, w = gray.shape
        x, y = m.corners.mean(axis=0)
        across, down = DOOR_VIEW if w >= h else DOOR_VIEW[::-1]  # 웹캠을 세워 달면 화면도 세로로 길다
        return abs(x - w / 2) <= w * across / 2 and abs(y - h / 2) <= h * down / 2

    def _follow_phase(self, before, changed):
        phase = self.guide.phase
        if before is Phase.READY and phase is Phase.INSPECT:
            self.report.begin()
            changed = True
        if changed or phase is not before:
            self._save()

    def _save(self):
        if self.guide.phase is not Phase.READY:
            self.report.save(self.judge.records.values(), ended=self.guide.phase is Phase.DONE)

    def _look_for_anomalies(self, frame, markers, measures):
        good = {i: m for i, m in measures.items() if m.reason is None}
        if not good:
            return
        areas = {}
        for i in good:
            p = markers[i].point
            right, down, w, h = p.area
            corners = np.array([[right - w / 2, -down + h / 2], [right + w / 2, -down + h / 2],
                                [right + w / 2, -down - h / 2], [right - w / 2, -down - h / 2]])
            px = markers[i].project(corners)
            center = px.mean(axis=0)
            areas[i] = (tuple(center), float(np.linalg.norm(px - center, axis=1).max()), p.crack)
        cracks = [i for i in good if markers[i].point.crack]
        self.anomalies.offer(frame, areas, center=areas[cracks[0]][0] if cracks else None)

    def _new_anomalies(self):
        found = self.anomalies.collect()
        for i, cls, box, frame in found:
            self.judge.records[i].anomalies.append(cls)
            self.report.photo(i, cls, frame.image, box)
            self.guide.anomaly(cls, self.judge.records[i].point)
        if found:
            self._save()

    # ---- 화면 ----

    def _led(self):
        phase = self.guide.phase
        if phase is Phase.READY:
            return LED_OFF
        if phase is Phase.INSPECT:
            return LED_WORK
        return LED_LEFT if self.judge.leftovers() else LED_CLEAR

    def records(self):
        return list(self.judge.records.values())

    def csv(self):
        return csv_bytes(self.records())

    def state(self):
        records = self.records()
        frame, markers, measures = self.latest or (None, {}, {})
        if frame is not None:  # 화면 가운데에 가까운 것부터
            h, w = frame.image.shape[:2]
            measures = dict(sorted(measures.items(),
                                   key=lambda kv: np.hypot(*(markers[kv[0]].corners.mean(axis=0) - (w / 2, h / 2)))))
        points = [{"id": r.point.id, "name": r.point.name, "x": r.point.x, "y": r.point.y,
                   "wall": r.point.wall, "state": r.state.name, "label": result(r), "why": why(r),
                   "relit": r.relit,
                   "anomalies": [ANOMALIES[a][0] for a in r.anomalies]} for r in records]
        now = [{"id": m.id, "distance": round(m.distance), "brightness": round(m.brightness),
                "glare": round(m.glare * 100), "sharpness": round(m.sharpness * 100), "reason": m.reason}
               for m in measures.values()]
        target = self.guide.target
        return {
            "phase": self.guide.phase.name, "phase_label": self.guide.phase.value,
            "room": {"name": self.room.name, "width": self.room.width, "depth": self.room.depth,
                     "door": {"x": self.room.door.x, "y": self.room.door.y}},
            "points": points, "now": now, "door": DOOR_ID in markers,
            "count": {s.name: sum(r.state is s for r in records) for s in State},
            "target": target.id if target else None,
            "messages": list(self.messages)[::-1], "fps": round(self.fps, 1),
            "camera": self.camera.status(), "link": self.link.status(),
            "detector": self.anomalies.status(), "voice": self.voice.error,
            "report": {"ready": self.report.dir is not None, "error": self.report.error},
            "registered": self.registered,
        }
