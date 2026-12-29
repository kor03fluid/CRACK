"""안내. 점검 순서를 관리하고, 언제 떨리고 무슨 말을 할지 정한다.

점검 중에는 이상만 알리고, 빠진 곳은 출입구에서 한꺼번에 알린다.
"정상"이나 "다 봤습니다"라고 하지 않는다. 비췄다고 해서 사람이 본 것은 아니기 때문이다.
"""

from .heading import direction_word
from .model import ANOMALIES, Phase, State

BUZZ_TWICE = 1   # 짧게 두 번: 이상 발견
BUZZ_LONG = 2    # 길게: 빠진 곳 있음

DOOR_GAP_S = 0.25
HINT_GAP_S = 0.5  # 표식을 이만큼까지 놓쳐도 계속 비추는 것으로 본다
ALL_LIT = "안 비춘 곳이 없습니다."


def josa(word, with_final, without):
    """받침에 맞는 조사. josa("배관", "을", "를") → "배관을"."""
    code = ord(word[-1]) - 0xAC00
    has_final = code % 28 != 0 if 0 <= code < 11172 else word[-1] in "013678lmnr"
    return word + (with_final if has_final else without)


class Guide:
    """say(text), buzz(pattern)를 부른다. aiming은 방향 떨림을 켤지 여부."""

    def __init__(self, cfg, judge, say, buzz):
        self.cfg = cfg
        self.judge = judge
        self.say = say
        self.buzz = buzz
        self.reset()

    def reset(self):
        self.phase = Phase.READY
        self.target = None
        self.aiming = False
        self._door_since = 0.0   # 출입구 표식을 비추기 시작한 시각
        self._door_t = None      # 마지막으로 비춘 시각
        self._door_used = False  # 지금 보고 있는 출입구 표식에 이미 반응했다
        self._aim_since = 0.0
        self._hint = {}          # (지점, 이유) → [시작 시각, 마지막 시각]
        self._hint_said = -1e9

    # ---- 매 장면 ----

    def step(self, t, door_seen, measures, filled, relative, gyro):
        """relative(point) → 돌려야 할 각도 또는 None. gyro: 몸을 돌리는 것을 자이로로 알 수 있는지."""
        if self._door_event(t, door_seen):
            if self.phase is Phase.READY:
                self.start()
            elif self.phase in (Phase.INSPECT, Phase.RELIGHT) and any(r.seen for r in self.judge.records.values()):
                self.check(t, relative)
        if self.phase is Phase.RELIGHT:
            for i in filled:
                self.judge.records[i].relit = True
            self._relight(t, relative, gyro)
        if self.phase in (Phase.INSPECT, Phase.RELIGHT):
            self._hints(t, measures)

    def _door_event(self, t, seen):
        """출입구 표식을 새로 비췄을 때 한 번만 True. 계속 보고 있거나 잠깐 놓친 것은 세지 않는다."""
        if not seen:
            return False
        away = float("inf") if self._door_t is None else t - self._door_t
        if away > self.cfg.door_gap_s:
            self._door_used = False
        if away > DOOR_GAP_S:
            self._door_since = t
        self._door_t = t
        if self._door_used or t - self._door_since < self.cfg.door_hold_s:
            return False
        self._door_used = True
        return True

    # ---- 단계 ----

    def start(self):
        self.phase = Phase.INSPECT
        self.say(f"점검을 시작합니다. {len(self.judge.records)}곳입니다.")

    def check(self, t, relative):
        """나가기 전 확인. 출입구 표식이나 화면의 단추로 부른다."""
        left = self.judge.leftovers()
        if not left:
            self.finish()
            return
        self.phase = Phase.RELIGHT
        self.buzz(BUZZ_LONG)
        self.say(self._summary(left, relative))
        self._aim_at(left[0].point, t)

    def finish(self):
        """남은 곳이 있어도 끝낼 수 있다. 그때는 점검표에 그대로 남는다."""
        if self.phase is Phase.DONE:
            return
        self.phase = Phase.DONE
        self.target, self.aiming = None, False
        left = self.judge.leftovers()
        self.say(f"점검을 끝냅니다. {len(left)}곳이 빠진 채로 남았습니다." if left else ALL_LIT)

    def _summary(self, left, relative):
        parts = []
        for r in left[:self.cfg.speak_max]:
            p = r.point
            if r.state is State.FAST:
                parts.append(f"{p.id}번 {josa(p.name, '은', '는')} 너무 빨리 지나갔습니다.")
            else:
                rel = relative(p)
                where = f"{p.id}번" if rel is None else direction_word(rel)
                parts.append(f"{where} {josa(p.name, '을', '를')} 안 비췄습니다.")
        if len(left) > self.cfg.speak_max:
            parts.append(f"그 밖에 {len(left) - self.cfg.speak_max}곳이 더 있습니다.")
        return " ".join(parts)

    # ---- 다시 비추기 ----

    def _aim_at(self, point, t):
        self.target = point
        self._aim_since = t
        self.aiming = False

    def _relight(self, t, relative, gyro):
        left = self.judge.leftovers()
        if not left:
            self.finish()
            return
        if self.judge.records[self.target.id].done:
            p = left[0].point
            self._aim_at(p, t)
            rel = relative(p)
            where = "" if rel is None else direction_word(rel) + " "
            self.say(f"다음은 {where}{p.id}번 {p.name}입니다.")
        # 자이로가 없으면 몸을 돌린 것을 알 수 없어 떨림을 멈출 때를 못 정한다. 그때는 켜지 않는다
        rel = relative(self.target) if gyro else None
        # 멈출 때와 다시 떨 때의 각도를 다르게 두어 경계에서 떨림이 끊겼다 이어졌다 하지 않게 한다
        edge = self.cfg.aim_deg if self.aiming else self.cfg.aim_deg * 1.5
        self.aiming = rel is not None and abs(rel) > edge and t - self._aim_since < self.cfg.guide_max_s

    # ---- 그 자리에서 고칠 수 있는 것 ----

    def _hints(self, t, measures):
        """균열 지점을 멀리서 비추거나, 빛이 반사될 때. 잠깐 스친 것에는 말하지 않는다."""
        for i, m in measures.items():
            r = self.judge.records[i]
            near_crack = m.reason == "far" and r.point.crack and m.distance <= self.judge.cfg.max_distance_cm
            if not r.done and (near_crack or m.reason == "glare"):
                self._hint.setdefault((i, m.reason), [t, t])[1] = t
        self._hint = {k: v for k, v in self._hint.items()
                      if t - v[1] < HINT_GAP_S and not self.judge.records[k[0]].done}
        if t - self._hint_said < self.cfg.hint_repeat_s:
            return
        for (_, reason), (since, _) in self._hint.items():
            if t - since >= self.cfg.hint_after_s:
                self._hint_said = t
                self.say("더 가까이 비춰 주세요." if reason == "far" else "빛이 반사됩니다. 다른 각도로 비춰 주세요.")
                return

    def anomaly(self, cls, point):
        """새 이상을 찾았을 때 한 번."""
        self.buzz(BUZZ_TWICE)
        self.say(("바닥에 " if cls == "water" and point.wall == "floor" else "") + ANOMALIES[cls][1])
