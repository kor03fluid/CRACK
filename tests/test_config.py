import copy
import os
import tomllib

import pytest

from cracktern import config, references
from cracktern.print_markers import page

from helpers import ROOT, demo_room


def room_data():
    with open(os.path.join(ROOT, "room.toml"), "rb") as f:
        return tomllib.load(f)


def test_shipped_files_load():
    cfg = config.load(os.path.join(ROOT, "config.toml"))
    assert cfg.judge == config.JudgeCfg() and cfg.detector == config.DetectorCfg()
    room = demo_room()
    assert len(room.points) == 10 and [p.id for p in room.points if p.crack] == [6]


@pytest.mark.parametrize("data", [
    {"judge": {"need": 1}}, {"judge": {"need_s": "1"}}, {"judge": 3},
    {"detector": {"confirm": 6}}, {"camera": {"hfov_deg": 0}}, {"camera": {"exposure_s": 0}},
    {"camera": {"rotate": 45}},
])
def test_bad_config(data):
    with pytest.raises(ValueError):
        config.from_dict(data)


@pytest.mark.parametrize("change", [
    lambda d: d.pop("door"), lambda d: d.pop("point"), lambda d: d["point"][0].update(id=2),
    lambda d: d["point"][0].update(id=0), lambda d: d["point"][0].update(wall="north"),
    lambda d: d["point"][0].update(x=999), lambda d: d["point"][0].update(area=[0, 0, 0, 10]),
    lambda d: d["point"][0].update(naem="x"), lambda d: d["point"][0].pop("name"),
    lambda d: d["door"].update(wall="floor"), lambda d: d.update(width=0), lambda d: d["point"][0].pop("area"),
    lambda d: d["point"][0].update(area=["a", 0, 10, 10]), lambda d: d["point"][0].update(crack="yes"),
])
def test_bad_room(change):
    d = copy.deepcopy(room_data())
    change(d)
    with pytest.raises(ValueError):
        config.room_from_dict(d)


def test_marker_sheet_has_every_marker_at_real_size():
    html = page(demo_room())
    assert html.count("<svg") == 11
    assert 'width="128.57mm"' in html and 'width="64.29mm"' in html  # 흰 여백까지 9칸


def test_references_round_trip(tmp_path):
    p = tmp_path / "r.json"
    assert references.load(p) == {}
    references.save({3: 0.1234, 1: 0.2}, p)
    assert references.load(p) == {1: 0.2, 3: 0.1234}
    p.write_text("[]")
    with pytest.raises(ValueError):
        references.load(p)
