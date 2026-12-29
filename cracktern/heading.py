"""지금 어디에 서서 어디를 향하는지. 벽 표식으로 맞추고, 그 사이는 자이로로 이어 간다."""

import math

SECTORS = ("앞", "오른쪽 앞", "오른쪽", "오른쪽 뒤", "뒤", "왼쪽 뒤", "왼쪽", "왼쪽 앞")


def wrap(deg):
    """-180 이상 180 미만."""
    return (deg + 180) % 360 - 180


def direction_word(rel_deg):
    return SECTORS[round((rel_deg % 360) / 45) % 8]


class Heading:
    """각도는 맞은편 벽이 0도, 시계 방향이 +. yaw는 자이로가 더해 온 각도(반시계 방향이 +)."""

    def __init__(self):
        self.pos = None
        self._heading = None   # 마지막으로 맞춘 각도
        self._yaw = None       # 그때의 자이로 값

    def now(self, yaw):
        if self._heading is None:
            return None
        if yaw is None or self._yaw is None:
            return self._heading
        return wrap(self._heading - (yaw - self._yaw))

    def update(self, markers, yaw):
        """바닥 표식은 놓인 방향이 틀어지기 쉬워 쓰지 않는다."""
        if yaw is None and self._yaw is not None:
            # ESP32가 끊겼다. 다시 켜지면 각도를 0부터 새로 세므로 벽 표식으로 다시 맞출 때까지 자이로를 쓰지 않는다
            self._yaw = None
        walls = [m for m in markers.values() if m.point.wall != "floor"]
        if not walls:
            return
        view = self._pick(min(walls, key=lambda m: m.distance).views(), self.now(yaw))
        if view is not None:
            self.pos, self._heading, self._yaw = view[0], view[1], yaw

    def tracking(self, yaw):
        """몸을 돌리는 것을 따라가고 있는지. 아니면 마지막으로 벽 표식을 봤을 때의 방향만 안다."""
        return yaw is not None and self._yaw is not None

    @staticmethod
    def _pick(views, current):
        """표식 하나로는 기울기가 두 가지로 풀릴 수 있다. 확실하지 않으면 지금 아는 방향과 가까운 쪽을 고른다."""
        if len(views) == 1 or views[1][2] > 2.0 * views[0][2] + 0.05:
            return views[0]
        if abs(wrap(views[0][1] - views[1][1])) < 20:
            return views[0]
        if current is None:
            return None
        return min(views[:2], key=lambda v: abs(wrap(v[1] - current)))

    def relative(self, point, yaw):
        """지금 향한 방향에서 지점까지 돌려야 할 각도. 오른쪽이 +. 모르면 None."""
        heading = self.now(yaw)
        if heading is None or self.pos is None:
            return None
        dx, dy = point.x - self.pos[0], point.y - self.pos[1]
        if math.hypot(dx, dy) < 20:
            return 0.0
        return wrap(math.degrees(math.atan2(dx, dy)) - heading)
