from types import SimpleNamespace as NS

import numpy as np
import pytest

from cracktern import config
from cracktern.detector import AnomalyFinder, DetectorError, RateLimited, SuperbDetector, assign, prepare, to_boxes
from cracktern.model import Box, Frame


def pred(name, conf=0.9, x=100, y=50, w=40, h=20):
    return NS(class_name=name, confidence=conf, geometry=NS(type="bbox", x=x, y=y, w=w, h=h))


NAMES = {"water": "water", "crack": "crack", "valve": "valve"}
AREA = {5: ((100, 100), 40, False)}


def test_whole_scene_is_shrunk_and_boxes_return_to_original_size():
    image, place = prepare(np.zeros((1080, 1920, 3), np.uint8), 1280)
    assert image.shape[:2] == (720, 1280)
    b = to_boxes([pred("water")], NAMES, place, 0.5)[0]
    assert (b.x1, b.y1, b.x2, b.y2) == (150, 75, 210, 105)


@pytest.mark.parametrize("center,corner", [((960, 540), (320, 180)), ((10, 10), (0, 0)), ((1910, 1070), (640, 360))])
def test_crack_scene_is_cropped_without_shrinking(center, corner):
    image, place = prepare(np.zeros((1080, 1920, 3), np.uint8), 1280, center)
    assert image.shape[:2] == (720, 1280) and place == (1.0, *corner)
    b = to_boxes([pred("crack")], NAMES, place, 0.5)[0]
    assert (b.x1, b.y1) == (100 + corner[0], 50 + corner[1])


def test_targets_and_low_scores_are_dropped_but_unknown_names_are_errors():
    assert to_boxes([pred("valve"), pred("water", 0.3)], NAMES, (1, 0, 0), 0.5) == []
    with pytest.raises(DetectorError):
        to_boxes([pred("puddle")], NAMES, (1, 0, 0), 0.5)


def test_crack_counts_only_at_crack_points_and_far_boxes_are_ignored():
    crack, water, far = Box("crack", .9, 90, 90, 110, 110), Box("water", .9, 90, 90, 110, 110), Box("rust", .9, 500, 500, 520, 520)
    assert set(assign([crack, water, far], AREA)[5]) == {"water"}
    assert set(assign([crack], {5: ((100, 100), 40, True)})[5]) == {"crack"}


class Fake:
    """장면마다 정해 준 답을 낸다."""

    def __init__(self, answers):
        self.answers = list(answers)

    def detect(self, frame, center=None):
        a = self.answers.pop(0)
        if isinstance(a, Exception):
            raise a
        return [Box("water", 0.9, 90, 90, 110, 110)] if a else []


def run(answers, areas=AREA):
    f, out = AnomalyFinder(config.DetectorCfg(), Fake(answers), inline=True), []
    for i in range(len(answers)):
        f.offer(Frame(None, i * 0.5, i), areas)
        out.append(len(f.collect()))
    return f, out


def test_told_once_after_three_of_five():
    assert run([1, 0, 1, 0, 1, 1, 1, 1])[1] == [0, 0, 0, 0, 1, 0, 0, 0]
    assert sum(run([1, 1, 0, 0, 0, 1, 0, 0, 0, 1, 1, 0])[1]) == 0


def test_errors_do_not_stop_and_are_shown_then_cleared():
    f, out = run([1, DetectorError("끊김"), 1, 1])
    assert out == [0, 0, 0, 1] and f.error is None
    f, _ = run([DetectorError("끊김")])
    assert f.error == "끊김"


def test_rate_limit_slows_down():
    f = AnomalyFinder(config.DetectorCfg(), Fake([RateLimited("한도"), 1]), inline=True)
    f.offer(Frame(None, 0.0, 1), AREA)
    assert f._gap == 0.5
    f.offer(Frame(None, 1.0, 2), AREA)
    assert f._gap == 0.25  # 답이 오면 조금씩 원래 속도로 돌아간다


def test_answers_from_previous_inspection_are_dropped():
    f = AnomalyFinder(config.DetectorCfg(), Fake([1]), inline=True)
    run_id = f._run
    f.reset()
    f._busy = 1
    f._work(run_id, Frame(None, 0, 1), AREA, None)
    assert f._results == []


def test_superb_calls():
    calls = []
    client = NS(foundation=NS(predict=lambda *a, **k: calls.append((a, k)) or NS(predictions=[pred("Rust")])),
                deployments=NS(predict=lambda *a, **k: calls.append((a, k)) or NS(predictions=[pred("gauge"), pred("hole")])))
    frame = Frame(np.zeros((720, 1280, 3), np.uint8), 0)
    zero = SuperbDetector(config.DetectorCfg(provider="zero"), client)
    assert [b.cls for b in zero.detect(frame)] == ["rust"]
    assert calls[0][0] == ("zero",) and len(calls[0][1]["text_prompts"]) == 5
    own = SuperbDetector(config.DetectorCfg(provider="deployment", deployment_id="d1"), client)
    assert [b.cls for b in own.detect(frame)] == ["hole"]
    assert calls[1][0] == ("d1",)


def test_bad_settings():
    for cfg in (config.DetectorCfg(provider="yolo"), config.DetectorCfg(provider="deployment"),
                config.DetectorCfg(provider="zero", prompts={"water": "water"})):
        with pytest.raises(ValueError):
            SuperbDetector(cfg, client=object())


def test_real_sdk_has_the_calls_we_use():
    import inspect
    s = pytest.importorskip("superb_ai")
    c = s.Client(api_key="x", tenant="y") if "tenant" in inspect.signature(s.Client).parameters else None
    if c is None:
        pytest.skip("Client 인자가 바뀜")
    assert {"text_prompts", "image", "confidence"} <= set(inspect.signature(c.foundation.predict).parameters)
    assert {"image_b64", "confidence"} <= set(inspect.signature(c.deployments.predict).parameters)


class Limited(Fake):
    budget = (30, 0.5)

    def __init__(self, fail=False):
        self.fail, self.calls = fail, 0

    def detect(self, frame, center=None):
        self.calls += 1
        if self.fail:
            raise RateLimited("한도")
        return [Box("water", 0.9, 90, 90, 110, 110)]


def walk(d, stops, seconds, fps=10):
    """지점마다 seconds초씩 비추며 도는 점검. {이상을 찾은 지점}"""
    now, found = [0.0], set()
    f = AnomalyFinder(config.DetectorCfg(), d, inline=True, clock=lambda: now[0])
    for i in stops:
        for _ in range(round(seconds * fps)):
            now[0] += 1 / fps
            f.offer(Frame(None, now[0], 0), {i: ((100, 100), 40, False)})
            found |= {p for p, *_ in f.collect()}
    return f, found


def test_zero_limit_is_shared_between_points():
    d = Limited()
    assert walk(d, range(1, 11), 4.0)[1] == set(range(1, 11))
    assert d.calls <= 30 + 40 * 0.5  # 서버가 받아 주는 만큼만 보낸다


def test_running_out_is_shown_and_rejected_frames_are_not_counted_as_seen():
    f, _ = walk(Limited(), range(1, 30), 1.0)
    assert "한도" in f.error
    d = Limited(fail=True)
    f, _ = walk(d, [1], 10.0)
    assert f._sent == {1: 0} and d.calls <= 6
