"""모의 방 장면을 처음부터 끝까지 실제 코드로 처리한다."""

import http.client
import os
import time

import numpy as np
import pytest

from cracktern import capture, config
from cracktern.check import hfov_from_distance, turn_needed
from cracktern.detector import AnomalyFinder
from cracktern.guide import BUZZ_LONG, BUZZ_TWICE
from cracktern.model import Frame, Phase, State
from cracktern.pipeline import Pipeline
from cracktern.register import Collector
from cracktern.report import Report
from cracktern.sim import SimCamera, SimLink
from cracktern.voice import Voice
from cracktern.web import draw, host_allowed, serve

from helpers import Scene, demo_room


def build(tmp_path, **kw):
    cfg, room = config.Config(), demo_room()
    camera = SimCamera(room, **kw)
    link = SimLink(camera)
    return Pipeline(cfg, room, camera, AnomalyFinder(cfg.detector, camera, inline=True), link,
                    Voice(False), Report(str(tmp_path), room.name)), camera, link


def play(pipeline, camera, start, end, fps=12):
    aimed = False
    for i in range(round(start * fps), round(end * fps)):
        pipeline.step(camera.shoot(i / fps))
        aimed |= pipeline.guide.aiming
    return aimed


@pytest.mark.parametrize("size", [(800, 450), (450, 800)], ids=["wide", "upright"])
def test_whole_demo(tmp_path, size):
    p, camera, link = build(tmp_path, size=size)
    back_at_door = camera.walk.keys[23][0] - 6
    play(p, camera, 0, back_at_door - 1.8)
    states = {i: r.state for i, r in p.judge.records.items()}
    assert states.pop(3) is State.FAST and states.pop(8) is State.MISSED
    assert set(states.values()) == {State.LIT}
    assert p.guide.phase is Phase.INSPECT and BUZZ_LONG not in link.buzzes

    assert play(p, camera, back_at_door - 1.8, camera.walk.length)
    said = [m["text"] for m in p.messages]
    assert "3번 밸브는 너무 빨리 지나갔습니다. 왼쪽 뒤 배관을 안 비췄습니다." in said
    assert "더 가까이 비춰 주세요." in said and said[-1] == "안 비춘 곳이 없습니다."
    assert link.buzzes.count(BUZZ_TWICE) == 5 and link.buzzes.count(BUZZ_LONG) == 1
    found = {i: r.anomalies for i, r in p.judge.records.items() if r.anomalies}
    assert found == {4: ["cover_open"], 5: ["rust"], 6: ["crack"], 9: ["hole"], 10: ["water"]}
    assert [i for i, r in p.judge.records.items() if r.relit] == [3, 8]
    assert p.guide.phase is Phase.DONE and not p.guide.aiming

    p.report.close()
    page = open(os.path.join(p.report.dir, "report.html"), encoding="utf-8").read()
    assert "안 비춘 곳이 없습니다." in page and page.count("다시 비춤") == 2
    assert page.count("<img") == 15 == len(os.listdir(p.report.dir + "/photos"))


def test_quick_sweep_lights_nothing(tmp_path):
    script = [(0, 120, 0, 1)] + [(i, 100, 0.35, 0) for i in (2, 3, 4, 5, 7, 8)] + [(8, 100, 0, 0.1)]
    p, camera, _ = build(tmp_path, script=script)
    play(p, camera, 0, camera.walk.length, fps=30)
    assert not any(r.done for r in p.judge.records.values())
    p.report.close()


def slide(pipeline, camera, x0, x1, seconds, y=130.0, start=100.0, fps=30):
    """문이 있는 벽을 보면서 x0에서 x1로 옆걸음으로 훑는다."""
    for i in range(round(seconds * fps)):
        x = x0 + (x1 - x0) * i / (seconds * fps)
        image = camera.dark.render(np.array([x, y, 130.0]), 180, 0)
        pipeline.step(Frame(image, start + i / fps, 10_000 + i))


def test_sweeping_past_the_door_marker_is_not_leaving(tmp_path):
    p, camera, _ = build(tmp_path, script=[(0, 120, 0, 1), (1, 95, 1, 1.5)])
    play(p, camera, 0, camera.walk.length)
    slide(p, camera, 70, 330, 1.5)
    assert p.guide.phase is Phase.INSPECT
    slide(p, camera, 270, 270, 1.5, start=110.0)  # 표식이 보이지만 화면 가장자리에 있다
    assert p.finder.find(p.latest[0].image[..., 0]).get(0) and p.guide.phase is Phase.INSPECT
    slide(p, camera, 200, 200, 1.0, start=120.0)
    assert p.guide.phase is Phase.RELIGHT
    p.report.close()


def test_inspection_goes_on_when_records_cannot_be_saved(tmp_path):
    (tmp_path / "file").write_text("")
    p, camera, _ = build(tmp_path / "file")
    play(p, camera, 0, 4.5)
    assert p.judge.records[1].done and p.report.error and not p.state()["report"]["ready"]
    p.report.close()


def test_values_are_shown_but_not_recorded_before_start(tmp_path):
    p, camera, _ = build(tmp_path, script=[(3, 100, 0, 3)])
    play(p, camera, 0, 3)
    s = p.state()
    assert [n["id"] for n in s["now"]] == [3] and s["phase"] == "READY" and s["count"]["LIT"] == 0
    p.report.close()


def test_buttons(tmp_path):
    p, camera, _ = build(tmp_path)
    p.command("check")
    p._run_commands(0)
    assert p.guide.phase is Phase.READY  # 시작 전에는 확인할 것이 없다
    play(p, camera, 0, 4.5)
    assert p.judge.records[1].done
    p.command("check")
    p._run_commands(4.5)
    assert p.guide.phase is Phase.RELIGHT
    p.command("finish")
    p._run_commands(4.5)
    assert p.guide.phase is Phase.DONE
    first = p.report.dir
    p.command("restart")
    p._run_commands(4.5)
    assert p.guide.phase is Phase.READY and not any(r.seen for r in p.judge.records.values())
    play(p, camera, 0, 1)
    assert p.guide.phase is Phase.INSPECT and p.report.dir != first
    p.report.close()
    page = open(os.path.join(first, "report.html"), encoding="utf-8").read()
    assert "9곳이 빠진 채로 남았습니다" in page


def test_web(tmp_path):
    p, camera, _ = build(tmp_path)
    play(p, camera, 0, 1)
    server = serve(p, "127.0.0.1", 0)

    def ask(method, path, **headers):
        c = http.client.HTTPConnection("127.0.0.1", server.server_port, timeout=5)
        c.request(method, path, headers=headers)
        return c.getresponse()

    try:
        assert ask("GET", "/").status == 200 and "점검 중" in ask("GET", "/api/state").read().decode()
        assert ask("GET", "/points.csv").read().startswith(b"\xef\xbb\xbf")
        time.sleep(0.3)
        assert ask("GET", "/report/report.html").status == 200
        for path in ("/report/../../config.toml", "/report/photos/../points.csv", "/nope"):
            assert ask("GET", path).status == 404
        assert ask("GET", "/", Host="evil.example").status == 403
        assert ask("POST", "/api/restart").status == 403  # 다른 웹사이트가 보낸 요청
        assert ask("POST", "/api/restart", **{"X-Cracktern": "1"}).status == 200
        assert ask("POST", "/api/quit", **{"X-Cracktern": "1"}).status == 404
    finally:
        server.shutdown()
        server.server_close()
        p.report.close()


def test_fault_light_when_camera_stops(tmp_path):
    import threading
    p, camera, link = build(tmp_path)
    camera.wait_new = lambda seq, timeout: time.sleep(0.05)
    t = threading.Thread(target=p.run)
    t.start()
    time.sleep(1.4)
    p.stop()
    t.join(2)
    assert link.shown == (4, False)
    p.report.close()


@pytest.mark.parametrize("shape,shown", [((1080, 1920), (540, 960)), ((1920, 1080), (960, 540)), ((450, 800), (450, 800))])
def test_stream_shrinks_the_long_side(shape, shown):
    assert draw((Frame(np.zeros((*shape, 3), np.uint8), 0, 1), {}, {})).shape[:2] == shown


@pytest.mark.parametrize("host,ok", [("127.0.0.1:8000", True), ("localhost", True), ("[::1]:8000", True),
                                     ("evil.example", False), (None, False)])
def test_host(host, ok):
    assert host_allowed(host) is ok


def test_register_uses_only_still_and_lit_scenes():
    s = Scene()
    c = Collector(config.Config(), s.room)
    still, dark = s.shoot(3, 100), s.shoot(3, 100, power=0.12)
    for _ in range(40):
        c.add(dark)
    assert not c.done
    for _ in range(40):
        c.add(still)
    assert list(c.done) == [3]
    s.judge.references[3] = c.done[3]
    assert s.measure(3, 100).sharpness == pytest.approx(1, abs=0.15)


@pytest.mark.parametrize("size", [(800, 450), (450, 800)], ids=["wide", "upright"])
def test_hfov_from_known_distance(size):
    s = Scene(size)
    m = s.finder.find(s.shoot(0, 100))[0]
    assert hfov_from_distance(800, m.corners, 10, m.distance) == pytest.approx(70, abs=1.5)


@pytest.mark.parametrize("lying", [0, 90, 180, 270])
def test_check_tells_how_to_turn_the_picture(lying):
    s = Scene()
    scene = s.shoot(0, 100)
    seen = capture.upright(scene, config.CameraCfg(rotate=lying))
    turn = turn_needed(s.finder.find(seen)[0].corners)
    assert np.array_equal(capture.upright(seen, config.CameraCfg(rotate=turn)), scene)


def test_recorded_video_plays_back_with_its_own_clock(tmp_path):
    from cracktern.capture import Camera, Recorder
    path = str(tmp_path / "a.avi")
    r = Recorder(path, 30)
    for i in range(15):
        r.write(np.full((90, 160, 3), i * 10, np.uint8), i / 30)
    r.close()
    cam = Camera(path, config.CameraCfg())
    cam.start()
    seq, times = 0, []
    while (f := cam.wait_new(seq, 1.0)) is not None:
        seq = f.seq
        times.append((f.seq, f.t))
    assert seq == 15 and cam.status() == {"error": None, "exposure_locked": None, "ended": True}
    (s0, t0), (s1, t1) = times[0], times[-1]
    assert (t1 - t0) / (s1 - s0) == pytest.approx(1 / 30, abs=1e-6)
