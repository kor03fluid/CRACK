import pytest

from cracktern.heading import Heading, direction_word, wrap
from cracktern.markers import MarkerFinder
from cracktern.sim import DarkRoom

from helpers import Scene, demo_room


@pytest.fixture(scope="module")
def scene():
    return Scene()


def see(scene, pid, turn=0.0):
    return scene.finder.find(scene.shoot(pid, 120, turn=turn))


@pytest.mark.parametrize("pid,yaw", [(5, 0), (8, 90), (0, 180), (3, -90)])
@pytest.mark.parametrize("turn", [0, 20, -20])
def test_wall_marker_gives_heading(scene, pid, yaw, turn):
    h = Heading()
    h.update(see(scene, pid, turn), None)
    assert abs(wrap(h.now(None) - yaw - turn)) < 10


@pytest.mark.parametrize("pid", [0, 3, 5, 8])
def test_upright_webcam_measures_the_same(scene, pid):
    wide, tall = Heading(), Heading()
    a, b = see(scene, pid), see(Scene(size=(450, 800)), pid)
    wide.update(a, None)
    tall.update(b, None)
    assert b[pid].distance == pytest.approx(a[pid].distance, rel=0.02)
    assert abs(wrap(tall.now(None) - wide.now(None))) < 5


def test_gyro_carries_heading_until_next_marker(scene):
    h = Heading()
    h.update(see(scene, 0), 10.0)
    assert abs(wrap(h.now(100.0) - 90)) < 6   # 왼쪽(반시계)으로 90도 돌면 오른쪽 벽을 본다
    assert abs(wrap(h.now(-80.0) + 90)) < 6


def test_gyro_restart_does_not_turn_the_heading(scene):
    h = Heading()
    h.update(see(scene, 0), 100.0)
    h.update({}, None)                       # ESP32가 끊김
    assert not h.tracking(None)
    h.update({}, 0.0)                        # 다시 켜져 0부터 셈
    assert abs(wrap(h.now(0.0) - 180)) < 6 and not h.tracking(0.0)
    h.update(see(scene, 8), 5.0)             # 벽 표식을 보면 다시 이어 간다
    assert h.tracking(5.0) and abs(wrap(h.now(-5.0) - 100)) < 6


def test_missed_point_behind_left_of_person_facing_the_door(scene):
    h, room = Heading(), demo_room()
    h.update(see(scene, 0), 0.0)
    assert direction_word(h.relative(room.by_id[8], 0.0)) == "왼쪽 뒤"
    assert direction_word(h.relative(room.by_id[3], 0.0)) == "오른쪽"


def test_unknown_until_a_wall_marker_is_seen():
    room = demo_room()
    h = Heading()
    h.update({}, 0.0)
    assert h.relative(room.by_id[1], 0.0) is None


def test_floor_marker_does_not_set_heading():
    room = demo_room()
    dark, h = DarkRoom(room, {}), Heading()
    p = room.by_id[10]
    img = dark.render(dark.area_center(p) + [0, -52, 80], 0, -57, power=2.0)
    found = MarkerFinder(room, 70.0).find(img[..., 0])
    assert 10 in found
    h.update(found, 0.0)
    assert h.now(0.0) is None
