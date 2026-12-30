"""설정과 방 정보. 기본값은 여기 있고, config.toml에 적은 값이 덮어쓴다."""

import math
import tomllib
from dataclasses import dataclass, field, fields

from .model import ANOMALIES, Point

DOOR_ID = 0
WALLS = ("door", "back", "left", "right", "floor")
MAX_ID = 49  # DICT_5X5_50


@dataclass
class CameraCfg:
    device: int = 0              # 카메라 번호. 노트북에 내장 웹캠이 있으면 랜턴 웹캠은 보통 1
    width: int = 1920
    height: int = 1080
    fps: int = 30
    rotate: int = 0              # 웹캠을 세워 달았으면 90이나 270. 장면을 시계 방향으로 이만큼 돌려 바로 세운다
    hfov_deg: float = 70.0       # 화면의 긴 쪽 화각. 세워 달아도 제품에 적힌 가로 화각 그대로다
    exposure_s: float = 1 / 120
    gain: float = -1.0
    autofocus: bool = True


@dataclass
class JudgeCfg:
    max_distance_cm: float = 200.0
    crack_distance_cm: float = 40.0
    brightness_min: float = 60.0
    glare_max: float = 0.2
    sharpness_ratio: float = 0.5
    visible_min: float = 0.8
    need_s: float = 1.0
    max_gap_s: float = 0.25      # 이보다 뜸하게 들어온 두 장면 사이는 비춘 시간으로 세지 않는다


@dataclass
class DetectorCfg:
    provider: str = "none"       # "zero", "deployment", "none"
    deployment_id: str = ""
    score: float = 0.5
    max_fps: float = 6.0
    parallel: int = 4
    timeout_s: float = 3.0
    input_width: int = 1280      # 모델에 보내는 사진의 긴 쪽
    jpeg_quality: int = 90
    window: int = 5
    confirm: int = 3
    prompts: dict = field(default_factory=lambda: {
        "water": "water puddle on the floor",
        "rust": "rust",
        "crack": "crack in the wall",
        "cover_open": "open cover",
        "hole": "hole in the floor",
    })


@dataclass
class GuideCfg:
    voice: bool = True
    door_gap_s: float = 3.0
    door_hold_s: float = 0.8     # 출입구 표식을 이만큼 계속 비춰야 인정한다. 훑고 지나간 것은 세지 않는다
    aim_deg: float = 30.0        # 빠진 지점 쪽으로 이만큼 안에 들어오면 떨림을 멈춘다
    guide_max_s: float = 15.0    # 방향 떨림을 한 번에 이만큼까지만
    hint_after_s: float = 1.0    # "더 가까이" 같은 안내는 이만큼 계속될 때만
    hint_repeat_s: float = 6.0
    speak_max: int = 3           # 빠진 곳을 한 번에 몇 곳까지 말할지


@dataclass
class LinkCfg:
    port: str = "auto"
    baud: int = 115200
    heartbeat_s: float = 0.2


@dataclass
class WebCfg:
    host: str = "127.0.0.1"
    port: int = 8000


@dataclass
class Config:
    camera: CameraCfg = field(default_factory=CameraCfg)
    judge: JudgeCfg = field(default_factory=JudgeCfg)
    detector: DetectorCfg = field(default_factory=DetectorCfg)
    guide: GuideCfg = field(default_factory=GuideCfg)
    link: LinkCfg = field(default_factory=LinkCfg)
    web: WebCfg = field(default_factory=WebCfg)
    log_dir: str = "logs"


@dataclass
class Room:
    name: str
    width: float
    depth: float
    height: float
    door: Point
    points: list

    @property
    def by_id(self):
        return {p.id: p for p in [self.door, *self.points]}


def read_toml(path):
    """메모장에서 저장한 파일도 읽는다. 앞에 BOM이 붙어 있어도 되고, 틀린 곳은 파일 이름과 함께 알린다."""
    with open(path, "rb") as f:
        data = f.read()
    try:
        return tomllib.loads(data.decode("utf-8-sig"))
    except UnicodeDecodeError:
        raise ValueError(f"{path}: 인코딩이 UTF-8이 아님. 메모장의 '다른 이름으로 저장'에서 UTF-8을 고르세요") from None
    except tomllib.TOMLDecodeError as e:
        raise ValueError(f"{path}: 적는 형식이 틀림 ({e})") from None


def load(path):
    return from_dict(read_toml(path))


def from_dict(data):
    cfg = Config()
    _apply(cfg, data, "")
    d = cfg.detector
    if not 1 <= d.confirm <= d.window:
        raise ValueError("config: detector.confirm은 1 이상, detector.window 이하여야 함")
    if cfg.camera.rotate not in (0, 90, 180, 270):
        raise ValueError("config: camera.rotate는 0, 90, 180, 270 가운데 하나여야 함")
    if not 20 <= cfg.camera.hfov_deg <= 150:
        raise ValueError("config: camera.hfov_deg는 20~150이어야 함")
    if cfg.camera.exposure_s <= 0:
        raise ValueError("config: camera.exposure_s는 0보다 커야 함")
    return cfg


def _apply(obj, data, prefix):
    known = {f.name for f in fields(obj)}
    for key, value in data.items():
        name = prefix + key
        if key not in known:
            raise ValueError(f"config: 모르는 항목 {name}")
        current = getattr(obj, key)
        if hasattr(current, "__dataclass_fields__"):
            if not isinstance(value, dict):
                raise ValueError(f"config: {name}은 [{name}] 묶음이어야 함")
            _apply(current, value, name + ".")
            continue
        if isinstance(current, float) and type(value) is int:
            value = float(value)
        if type(value) is not type(current):
            raise ValueError(f"config: {name}은 {type(current).__name__} 값이어야 함")
        setattr(obj, key, value)


def load_room(path):
    return room_from_dict(read_toml(path))


def _number(d, key, where, low=None):
    v = d.get(key)
    if isinstance(v, bool) or not isinstance(v, (int, float)) or not math.isfinite(v):
        raise ValueError(f"room: {where}의 {key}에 숫자를 적어야 함")
    if low is not None and v <= low:
        raise ValueError(f"room: {where}의 {key}는 {low}보다 커야 함")
    return float(v)


def room_from_dict(data):
    size = {k: _number(data, k, "방", 0) for k in ("width", "depth", "height")}
    default_cm = _number({"marker_cm": 10.0, **data}, "marker_cm", "방", 0)

    def point(d, pid, name, where):
        unknown = set(d) - {"id", "name", "x", "y", "z", "wall", "marker_cm", "area", "crack", "brightness_min"}
        if unknown:
            raise ValueError(f"room: {where}에 모르는 항목 {sorted(unknown)}")
        if d.get("wall") not in WALLS:
            raise ValueError(f"room: {where}의 wall은 {', '.join(WALLS)} 가운데 하나여야 함")
        area = d.get("area", [0, 0, 0, 0])
        if not isinstance(area, list) or len(area) != 4:
            raise ValueError(f"room: {where}의 area는 [오른쪽, 아래, 너비, 높이]여야 함")
        area = tuple(_number({"area": v}, "area", where) for v in area)
        if type(d.get("crack", False)) is not bool:
            raise ValueError(f"room: {where}의 crack은 true 또는 false여야 함")
        x, y, z = (_number(d, k, where) for k in "xyz")
        if not (0 <= x <= size["width"] and 0 <= y <= size["depth"] and 0 <= z <= size["height"]):
            raise ValueError(f"room: {where}의 위치가 방 밖임")
        return Point(pid, name, x, y, z, d["wall"],
                     _number({"marker_cm": default_cm, **d}, "marker_cm", where, 0),
                     area, d.get("crack", False),
                     _number(d, "brightness_min", where, 0) if "brightness_min" in d else None)

    if "door" not in data:
        raise ValueError("room: [door]가 없음")
    door = point(data["door"], DOOR_ID, "출입구", "[door]")
    if door.wall == "floor":
        raise ValueError("room: 출입구 표식은 벽에 붙여야 방향을 알 수 있음")
    points = []
    for d in data.get("point", []):
        pid = d.get("id")
        where = f"{pid}번 지점"
        if type(pid) is not int or not 1 <= pid <= MAX_ID:
            raise ValueError(f"room: 지점 id는 1~{MAX_ID} 정수여야 함: {pid!r}")
        if any(p.id == pid for p in points):
            raise ValueError(f"room: {where}이 두 번 있음")
        if not isinstance(d.get("name"), str) or not d["name"].strip():
            raise ValueError(f"room: {where}의 name이 없음")
        p = point(d, pid, d["name"].strip(), where)
        if p.area[2] <= 0 or p.area[3] <= 0:
            raise ValueError(f"room: {where}의 area에 너비와 높이를 0보다 크게 적어야 함")
        points.append(p)
    if not points:
        raise ValueError("room: [[point]]가 하나도 없음")
    return Room(data.get("name", "점검할 방"), size["width"], size["depth"], size["height"], door, points)


def check_prompts(prompts):
    if set(prompts) != set(ANOMALIES):
        raise ValueError(f"config: detector.prompts에는 {', '.join(ANOMALIES)}를 모두 적어야 함")
