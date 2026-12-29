import numpy as np
import pytest

from cracktern import config
from cracktern.judge import Judge, Measure, why
from cracktern.model import State

from helpers import Scene, demo_room


@pytest.fixture(scope="module")
def scene():
    return Scene()


class Scripted(Judge):
    """측정값을 정해 준 판정기. 시간 더하기만 시험한다."""

    def measure(self, gray, marker):
        return Measure(marker[0], 100, 1, 100, 0, 1, marker[1])


def feed(judge, pid, t0, seconds, reason=None, fps=20):
    filled = []
    for i in range(round(seconds * fps) + 1):
        filled += judge.update(None, t0 + i / fps, {pid: (pid, reason)})[1]
    judge.update(None, t0 + seconds + 0.01, {})  # 다른 곳으로 옮김
    return filled


def scripted():
    return Scripted(config.JudgeCfg(), demo_room())


def test_time_adds_up_across_visits():
    j = scripted()
    assert feed(j, 1, 0, 0.4) == [] and feed(j, 1, 5, 0.4) == []
    assert j.records[1].state is State.FAST
    assert feed(j, 1, 10, 0.4) == [1]
    assert j.records[1].state is State.LIT
    assert j.records[2].state is State.MISSED


def test_two_glimpses_far_apart_are_not_time():
    j = scripted()
    for t in range(20):  # 1초마다 한 장면씩만 보임
        j.update(None, t, {1: (1, None)})
    assert j.records[1].lit_s == 0


def test_time_between_good_frames_with_a_bad_one_is_not_counted():
    j = scripted()
    for i in range(100):
        j.update(None, i * 0.05, {1: (1, "blur" if i % 2 else None)})
    assert j.records[1].lit_s == 0
    assert j.records[1].state is State.FAST


def test_dark_or_far_only_stays_missed():
    j = scripted()
    feed(j, 1, 0, 3, "dark")
    feed(j, 2, 5, 3, "far")
    assert [j.records[i].state for i in (1, 2)] == [State.MISSED] * 2
    assert why(j.records[1]) == "빛이 약함" and why(j.records[2]) == "너무 멀리서 비춤"
    assert why(j.records[3]) == "표식이 안 보임"


def test_state_and_reason_agree():
    j = scripted()
    feed(j, 1, 0, 3, "dark")
    j.update(None, 9, {1: (1, "blur")})      # 줄곧 어두웠고 한 장면만 흔들림
    assert (j.records[1].state, why(j.records[1])) == (State.MISSED, "빛이 약함")
    j.update(None, 20, {2: (2, None)})       # 제대로 보인 장면이 하나뿐
    assert (j.records[2].state, why(j.records[2])) == (State.FAST, "스쳐 지나감")
    feed(j, 3, 30, 0.95)                     # 1.0초로 올려 적지 않는다
    assert (j.records[3].state, why(j.records[3])) == (State.FAST, "0.9초만 비춤")
    feed(j, 4, 40, 1, "blur")
    assert (j.records[4].state, why(j.records[4])) == (State.FAST, "흔들림")


def test_done_stays_done():
    j = scripted()
    feed(j, 1, 0, 1.1)
    feed(j, 1, 5, 1, "blur")
    assert j.records[1].state is State.LIT


@pytest.mark.parametrize("pid,distance,kw,reason", [
    (3, 100, {}, None),
    (3, 170, {"power": 2.0}, None),
    (3, 230, {"power": 4.0}, "far"),
    (6, 33, {}, None),
    (6, 60, {}, "far"),
    (3, 100, {"power": 0.12}, "dark"),
    (1, 60, {"power": 6.0}, "glare"),
    (3, 100, {"blur": 6}, "blur"),
    (4, 100, {"blur": 6}, "blur"),
    (3, 100, {"turn": -34}, "outside"),
])
def test_reasons_in_rendered_scene(scene, pid, distance, kw, reason):
    m = scene.measure(pid, distance, **kw)
    assert m is not None, "표식을 못 읽음"
    assert m.reason == reason, m
    assert m.distance == pytest.approx(distance, rel=0.08)


def test_unlit_or_smeared_scene_is_never_lit(scene):
    for kw in ({"power": 0.0}, {"power": 0.03}, {"blur": 14}, {"blur": 30}):
        m = scene.measure(3, 100, **kw)
        assert m is None or m.reason is not None, (kw, m)


def test_brightness_can_be_set_for_dark_points(scene):
    room = demo_room()
    assert room.by_id[9].brightness_min == 40 and room.by_id[1].brightness_min is None


def test_sharpness_reference_is_per_point():
    room = demo_room()
    j = Judge(config.JudgeCfg(), room, {3: 0.5})
    assert j.references[3] == 0.5 and np.isfinite(j.references[4]) and j.references[4] > 0
