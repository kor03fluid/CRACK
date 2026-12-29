from cracktern import config
from cracktern.guide import BUZZ_LONG, BUZZ_TWICE, Guide, josa
from cracktern.judge import Judge, Measure
from cracktern.model import Phase

from helpers import demo_room


class Bench:
    def __init__(self):
        self.judge = Judge(config.JudgeCfg(), demo_room())
        self.said, self.buzzed, self.t = [], [], 0.0
        self.angles = {}
        self.guide = Guide(config.GuideCfg(), self.judge, self.said.append, self.buzzed.append)

    def run(self, seconds, door=False, measures=None, filled=(), gyro=True):
        for _ in range(round(seconds * 10)):
            self.t += 0.1
            self.guide.step(self.t, door, measures or {}, list(filled), lambda p: self.angles.get(p.id), gyro)
            filled = ()

    def light(self, *ids):
        for i in ids:
            self.judge.records[i].done = self.judge.records[i].seen = True
        return ids

    def at_exit(self, *lit):
        """시작한 뒤 lit만 비추고 출입구로 돌아온다."""
        self.run(1, door=True)
        self.light(*lit)
        self.run(5)
        self.run(1, door=True)


def far(pid, distance, reason="far"):
    return {pid: Measure(pid, distance, 1, 100, 0, 1, reason)}


def test_door_marker_starts_once_even_if_it_stays_in_view():
    b = Bench()
    b.run(20, door=True)
    assert b.guide.phase is Phase.INSPECT and len(b.said) == 1


def test_single_frame_of_door_marker_is_ignored():
    b = Bench()
    b.run(0.2, door=True)
    b.run(1)
    assert b.guide.phase is Phase.READY


def test_passing_door_marker_before_inspecting_anything_does_not_end():
    b = Bench()
    b.run(1, door=True)
    b.run(5)
    b.run(1, door=True)
    assert b.guide.phase is Phase.INSPECT and b.buzzed == []


def test_exit_tells_what_was_missed():
    b = Bench()
    b.judge.records[3].good, b.judge.records[3].lit_s = 5, 0.4
    b.angles = {8: -140}
    b.at_exit(1, 2, 4, 5, 6, 7, 9, 10)
    assert b.said[-1] == "3번 밸브는 너무 빨리 지나갔습니다. 왼쪽 뒤 배관을 안 비췄습니다."
    assert b.buzzed == [BUZZ_LONG]
    assert b.guide.phase is Phase.RELIGHT and b.guide.target.id == 3


def test_long_list_is_cut_short():
    b = Bench()
    b.at_exit(1)
    assert b.said[-1].endswith("그 밖에 6곳이 더 있습니다.")


def test_vibration_stops_when_turned_toward_target():
    b = Bench()
    b.angles = {8: 120}
    b.at_exit(*(i for i in range(1, 11) if i != 8))
    assert b.guide.aiming
    b.angles[8] = 20
    b.run(0.2)
    assert not b.guide.aiming
    b.angles[8] = 35  # 경계에서 조금 벗어난 것으로는 다시 떨지 않는다
    b.run(0.2)
    assert not b.guide.aiming


def test_no_direction_vibration_without_gyro_and_not_forever():
    b = Bench()
    b.angles = {8: 120}
    b.at_exit(*(i for i in range(1, 11) if i != 8))
    b.run(0.1, gyro=False)
    assert not b.guide.aiming
    b.run(20)
    assert not b.guide.aiming


def test_relighting_everything_finishes_and_marks_relit():
    b = Bench()
    b.at_exit(*(i for i in range(1, 11) if i not in (3, 8)))
    b.run(0.1, filled=b.light(3))
    assert b.said[-1] == "다음은 8번 배관입니다." and b.guide.phase is Phase.RELIGHT
    b.run(0.1, filled=b.light(8))
    assert b.said[-1] == "안 비춘 곳이 없습니다." and b.guide.phase is Phase.DONE
    assert b.judge.records[3].relit and b.judge.records[8].relit and not b.judge.records[1].relit


def test_finish_with_leftovers_says_so():
    b = Bench()
    b.at_exit(1, 2, 3, 4, 5, 6, 7, 8)
    b.guide.finish()
    assert b.said[-1] == "점검을 끝냅니다. 2곳이 빠진 채로 남았습니다."


def test_never_claims_that_all_is_normal():
    import inspect
    from cracktern import guide, model
    spoken = [line for m in (guide, model) for line in inspect.getsource(m).splitlines() if "say(" in line or '습니다."' in line]
    assert spoken and not any(w in line for w in ("정상", "다 봤", "안전합니다") for line in spoken)


def test_crack_point_asks_to_come_closer_only_when_held():
    b = Bench()
    b.run(1, door=True)
    b.run(0.5, measures=far(6, 120))
    b.run(2)
    assert len(b.said) == 1
    b.run(3, measures=far(6, 120))
    assert b.said[1:] == ["더 가까이 비춰 주세요."]
    b.run(2)
    b.run(8, measures=far(3, 260))  # 일반 지점을 멀리서 스친 것은 말하지 않는다
    assert len(b.said) == 2


def test_glare_asks_for_other_angle():
    b = Bench()
    b.run(1, door=True)
    b.run(2, measures=far(3, 100, "glare"))
    assert b.said[1:] == ["빛이 반사됩니다. 다른 각도로 비춰 주세요."]


def test_anomaly_buzzes_twice():
    b = Bench()
    b.guide.anomaly("water", b.judge.records[10].point)
    b.guide.anomaly("water", b.judge.records[5].point)
    assert b.buzzed == [BUZZ_TWICE] * 2 and b.said == ["바닥에 물이 있습니다.", "물이 있습니다."]


def test_josa():
    assert josa("배관", "을", "를") == "배관을" and josa("밸브", "은", "는") == "밸브는"
