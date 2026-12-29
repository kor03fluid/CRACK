"""시연 화면(demo/)이 실제 프로그램과 같은 기준, 같은 순서로 안내하는지.

demo/test/trace.mjs가 시연 화면의 점검을 화면 없이 돌려 장면마다의 측정값과 안내를 적는다.
여기서는 같은 측정값을 실제 판정, 이상 찾기, 안내에 넣고 결과를 비교한다. Node.js가 없으면 건너뛴다.
"""

import json
import os
import shutil
import subprocess

import cv2
import numpy as np
import pytest

from cracktern import config
from cracktern.detector import AnomalyFinder
from cracktern.guide import Guide, josa
from cracktern.heading import direction_word
from cracktern.judge import REASONS, Judge, Measure, seconds, why
from cracktern.markers import DICTIONARY, WALL_AXES
from cracktern.model import ANOMALIES, Box, Frame, Phase, State
from cracktern.pipeline import Pipeline

from helpers import ROOT, demo_room

NODE = shutil.which("node")
pytestmark = pytest.mark.skipif(NODE is None, reason="Node.js가 없음")
SCENE = np.zeros((9, 16, 3), np.uint8)


@pytest.fixture(scope="module")
def trace():
    out = subprocess.run([NODE, os.path.join(ROOT, "demo", "test", "trace.mjs"), "6", "14"], capture_output=True, check=True)
    return json.loads(out.stdout.decode("utf-8"))


def demo_points(trace):
    """시연 화면의 지점을 room.toml과 같은 모양으로."""
    out = []
    for p in trace["points"]:
        d = {"id": p["id"], "name": p["name"], "x": p["x"], "y": p["y"], "z": p["z"], "wall": p["wall"],
             "marker_cm": p["size"], "area": p["area"], "crack": p.get("crack", False)}
        if "brightMin" in p:
            d["brightness_min"] = p["brightMin"]
        out.append(d)
    return out


def test_same_room(trace):
    room, size, door = demo_room(), trace["room"], trace["door"]
    assert (room.width, room.depth, room.height) == (size["w"], size["d"], size["h"])
    assert (room.door.x, room.door.y, room.door.z, room.door.wall, room.door.marker_cm) == (
        door["x"], door["y"], door["z"], door["wall"], door["size"])
    ours = [(p.id, p.x, p.y, p.z, p.wall, p.marker_cm, list(p.area), p.crack, p.brightness_min) for p in room.points]
    demo = [(p["id"], p["x"], p["y"], p["z"], p["wall"], p["marker_cm"], p["area"], p["crack"], p.get("brightness_min"))
            for p in demo_points(trace)]
    assert ours == demo
    for wall, axes in trace["axes"].items():
        assert np.array_equal(WALL_AXES[wall].T, axes), wall


def test_same_limits(trace):
    cfg, demo = config.load(os.path.join(ROOT, "config.toml")), trace["cfg"]
    cam, judge, det, guide = cfg.camera, cfg.judge, cfg.detector, cfg.guide
    assert demo.pop("exposure") == pytest.approx(cam.exposure_s, abs=1e-5)
    assert demo == {
        "hfov": cam.hfov_deg, "width": cam.width, "height": cam.height,
        "maxDistance": judge.max_distance_cm, "crackDistance": judge.crack_distance_cm, "brightMin": judge.brightness_min,
        "glareMax": judge.glare_max, "sharpMin": judge.sharpness_ratio, "visibleMin": judge.visible_min,
        "need": judge.need_s, "maxGap": judge.max_gap_s,
        "detFps": det.max_fps, "window": det.window, "confirm": det.confirm,
        "doorGap": guide.door_gap_s, "doorHold": guide.door_hold_s, "aimDeg": guide.aim_deg, "guideMax": guide.guide_max_s,
        "hintAfter": guide.hint_after_s, "hintRepeat": guide.hint_repeat_s, "speakMax": guide.speak_max,
    }


def test_same_words(trace):
    assert {k: (v["label"], v["say"]) for k, v in trace["anomalies"].items()} == ANOMALIES
    assert trace["reasons"] == REASONS
    assert trace["phases"] == {p.name: p.value for p in Phase}
    assert all(direction_word(deg) == word for deg, word in trace["directions"])
    assert all((josa(w, "을", "를"), josa(w, "은", "는")) == (a, b) for w, a, b in trace["words"])


def test_same_markers(trace):
    for i, bits in enumerate(trace["bits"]):
        img = cv2.aruco.generateImageMarker(DICTIONARY, i, 7)[1:-1, 1:-1]
        assert "".join("1" if v else "0" for v in img.ravel()) == bits


class Replay:
    """시연 화면이 잰 값을 실제 프로그램의 판정, 이상 찾기, 안내에 pipeline.py와 같은 순서로 넣는다."""

    def __init__(self, trace):
        room = config.room_from_dict({"width": 400, "depth": 300, "height": 220,
                                      "door": {"x": 200, "y": 0, "z": 130, "wall": "door"}, "point": demo_points(trace)})
        cfg = config.Config()
        self.events, self.scene = [], None
        self.judge = Judge(cfg.judge, room)
        self.judge.measure = lambda _, m: Measure(m["id"], *(m[k] for k in ("distance", "visible", "brightness", "glare", "sharpness")), self.judge.reason(
            self.judge.records[m["id"]].point, m["distance"], m["visible"], m["brightness"], m["glare"], m["sharpness"]))
        self.finder = AnomalyFinder(cfg.detector, self, inline=True)
        self.guide = Guide(cfg.guide, self.judge, lambda s: self.note("say", text=s), lambda n: self.note("buzz", pattern=n))

    def note(self, kind, **what):
        self.events.append((self.i, kind, *what.values()))

    def detect(self, frame, center=None):
        """모델 대신: 시연 화면의 모의 검출이 이 장면에서 찾은 것."""
        hits, where = self.scene["hits"], self.areas
        assert hits is not None and set(hits) == {str(i) for i in where}, "모델에 보내는 장면이 다름"
        return [Box(self.truth[i], hits[str(i)], x - 1, y - 1, x + 1, y + 1) for i, ((x, y), _, _) in where.items() if hits[str(i)]]

    def relative(self, point):
        return self.scene["turn"][str(point.id)]

    def phase(self, before):
        if self.guide.phase is not before:
            self.note("phase", phase=self.guide.phase.name)

    def run(self, run, truth):
        self.truth = truth
        for self.i, s in enumerate(run["scenes"]):
            self.scene, active = s, (Phase.INSPECT, Phase.RELIGHT)
            before = self.guide.phase
            if s.get("press") and before in active:  # 화면의 단추는 앞 장면의 방향으로 말한다
                last, self.scene = self.scene, run["scenes"][self.i - 1]
                self.guide.check(self.scene["t"], self.relative) if s["press"] == "check" else self.guide.finish()
                self.scene = last
                self.phase(before)
                before = self.guide.phase
            markers = {m["id"]: m for m in s["measures"]}
            if before in active:
                measures, filled = self.judge.update(None, s["t"], markers)
                good = [i for i, m in measures.items() if m.reason is None]
                self.areas = {i: ((1000.0 * i, 0.0), 10.0, self.judge.records[i].point.crack) for i in good}
                if good:
                    self.finder.offer(Frame(SCENE, s["t"]), self.areas)
            else:
                measures, filled = {i: self.judge.measure(None, m) for i, m in markers.items()}, []
            assert [m.reason for m in measures.values()] == [m["reason"] for m in s["measures"]], self.i
            for i in filled:
                self.note("filled", id=i)
            self.guide.step(s["t"], s["door"], measures, filled, self.relative, True)
            self.phase(before)
            for i, cls, _, _ in self.finder.collect():
                self.judge.records[i].anomalies.append(cls)
                self.note("anomaly", id=i, cls=cls)
                self.guide.anomaly(cls, self.judge.records[i].point)
            assert self.guide.aiming == s["aiming"], self.i
            assert Pipeline._led(self) == s["led"], self.i
        return self


def test_same_guidance(trace):
    """장면마다 같은 이유로 빼고, 같은 때에 채워지고, 같은 말과 같은 진동이 나온다."""
    kinds = set()
    for run in trace["runs"]:
        truth = {i: a for r in run["records"] for i, a in [(r["id"], (r["anomalies"] or [None])[0])]}
        for s in run["scenes"]:  # 끝내 알리지 않은 이상도 모의 검출은 되었을 수 있다
            for i, hit in (s["hits"] or {}).items():
                if hit and truth[int(i)] is None:
                    truth[int(i)] = next(a for p in trace["points"] if p["id"] == int(i) for a in p["anomalies"])
        got = Replay(trace).run(run, truth)
        want = [(e["scene"], e["type"], *(e[k] for k in ("text", "pattern", "phase", "id", "cls") if e.get(k) is not None)) for e in run["events"]]
        # 한 장면 안에서는 단계가 바뀐 것을 적는 순서만 다르다
        assert sorted(got.events, key=str) == sorted(want, key=str), run["name"]
        assert [e[2] for e in got.events if e[1] == "say"] == [e[2] for e in want if e[1] == "say"], run["name"]
        assert [{"id": r.point.id, "state": r.state.name, "seconds": seconds(r), "why": why(r), "relit": r.relit, "anomalies": r.anomalies}
                for r in got.judge.records.values()] == run["records"], run["name"]
        kinds |= {r["state"] for r in run["records"]} | {m["reason"] for s in run["scenes"] for m in s["measures"]}
    assert kinds == {None, *REASONS, *(s.name for s in State)}  # 모든 이유와 결과가 한 번은 나왔다
