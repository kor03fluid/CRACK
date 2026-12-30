"""이상 찾기. Superb AI 플랫폼의 비전 모델을 쓴다(공식 SDK superb-ai).

provider = "zero"        ZERO에 이상 5종을 글로 적어 보내 찾는다. 학습이 필요 없다.
provider = "deployment"  플랫폼에서 라벨 9종으로 학습해 배포한 모델을 쓴다.

사진은 인터넷으로 Superb AI 서버에 보내진다. 인증은 환경 변수로만 받는다:
SUPERB_AI_API_KEY, SUPERB_AI_TENANT
"""

import base64
import os
import threading
import time
from collections import deque
from concurrent.futures import ThreadPoolExecutor

import cv2

from .config import check_prompts
from .model import ANOMALIES, TARGETS, Box

KEY, TENANT = "SUPERB_AI_API_KEY", "SUPERB_AI_TENANT"
# ZERO는 여럿이 나눠 쓰는 서버라 워크스페이스마다 한도가 있다. 한꺼번에 30장, 그 뒤로는 2초에 1장
# https://docs.bdai.superb-ai.com/limits
ZERO_BUDGET = (30, 0.5)


class DetectorError(Exception):
    """화면에 그대로 보여줄 수 있는 검출 실패 이유."""


class RateLimited(DetectorError):
    """요청 한도 초과. 보내는 속도를 낮춘다."""


def prepare(image, width, center=None):
    """모델에 넣을 사진과 (배율, 왼쪽, 위). center를 주면 줄이지 않고 그 둘레를 잘라 낸다(균열용)."""
    h, w = image.shape[:2]
    if w <= width:
        return image, (1.0, 0, 0)
    if center is None:
        size = (width, round(h * width / w))
        return cv2.resize(image, size, interpolation=cv2.INTER_AREA), (w / width, 0, 0)
    ch = min(h, round(width * 9 / 16))
    x = min(max(int(center[0]) - width // 2, 0), w - width)
    y = min(max(int(center[1]) - ch // 2, 0), h - ch)
    return image[y:y + ch, x:x + width], (1.0, x, y)


def to_boxes(predictions, names, place, score_min):
    """names: 서버가 돌려주는 이름(소문자) → 우리 이름."""
    scale, ox, oy = place
    out = []
    for p in predictions:
        cls = names.get((p.class_name or "").strip().lower())
        if cls is None:  # 조용히 버리면 이상을 놓치고도 모른다
            raise DetectorError(f"모르는 이름의 검출 결과: {p.class_name!r}. 라벨 이름을 확인하세요")
        if cls in TARGETS or p.confidence < score_min:
            continue
        g = p.geometry
        if g.type != "bbox":
            raise DetectorError(f"박스가 아닌 검출 결과: {g.type}")
        out.append(Box(cls, p.confidence, g.x * scale + ox, g.y * scale + oy,
                       (g.x + g.w) * scale + ox, (g.y + g.h) * scale + oy))
    return out


def explain(e):
    """SDK 예외 → 사용자가 할 일을 알 수 있는 문장."""
    import superb_ai as s

    for kind, text in ((s.AuthenticationError, "API 키가 맞지 않음(SUPERB_AI_API_KEY 확인)"),
                       (s.ForbiddenError, "권한 없음(ZERO와 배포 모델은 워크스페이스 관리자만 사용. SUPERB_AI_TENANT도 확인)"),
                       (s.ConflictError, "배포한 모델이 멈췄거나 실패함(플랫폼에서 다시 배포)"),
                       (s.NotFoundError, "모델을 찾지 못함(SUPERB_AI_TENANT와 deployment_id 확인)"),
                       (s.UnavailableError, "모델이 준비 중이거나 운영 시간이 아님"),
                       (s.RateLimitError, "요청 한도 초과(보내는 속도를 자동으로 낮춤)"),
                       (s.APIConnectionError, "Superb AI 서버에 연결하지 못했거나 응답이 늦음")):
        if isinstance(e, kind):
            return f"{text} · {e}"
    return f"Superb AI 오류 · {e}"


def credentials(env=None):
    """환경 변수의 (키, 테넌트). 붙여 넣을 때 딸려 온 빈칸과 따옴표는 뗀다. 오류 문장에 키를 넣지 않는다."""
    env = os.environ if env is None else env
    key, tenant = (env.get(name, "").strip().strip("\"'").strip() for name in (KEY, TENANT))
    missing = [name for name, value in ((KEY, key), (TENANT, tenant)) if not value]
    if missing:
        raise ValueError(f"Superb AI 인증 정보가 없습니다. 환경 변수 {', '.join(missing)}를 설정하고 창을 새로 여세요.")
    if not (key.isascii() and key.isprintable()) or " " in key:
        raise ValueError(f"{KEY}에 한글이나 빈칸이 섞여 있습니다. 키를 다시 복사해 넣으세요.")
    if not all(c.isascii() and (c.isalnum() or c in "-_") for c in tenant):
        raise ValueError(f"{TENANT}에는 주소가 아니라 워크스페이스의 짧은 영문 이름(예: acme)만 적으세요.")
    return key, tenant


def connect(timeout):
    """늦게 온 답은 쓸모가 없으므로 다시 시도하지 않고 다음 장면을 보낸다."""
    key, tenant = credentials()
    from superb_ai import Client

    return Client(api_key=key, tenant=tenant, timeout=timeout, max_retries=0)


class SuperbDetector:
    def __init__(self, cfg, client=None):
        self.cfg = cfg
        self.budget = ZERO_BUDGET if cfg.provider == "zero" else None
        if cfg.provider == "zero":
            check_prompts(cfg.prompts)
            self._texts = [t.strip() for t in cfg.prompts.values()]
            self._names = {t.strip().lower(): c for c, t in cfg.prompts.items()}
            if not all(self._texts) or len(self._names) != len(self._texts):
                raise ValueError("config: detector.prompts에 빈 문구나 같은 문구가 있음")
        elif cfg.provider == "deployment":
            if not cfg.deployment_id:
                raise ValueError("config: detector.deployment_id가 비어 있음")
            self._names = {c: c for c in (*ANOMALIES, *TARGETS)}
        else:
            raise ValueError(f'config: detector.provider는 "zero", "deployment", "none" 가운데 하나: {cfg.provider}')
        self._client = client or self._connect()

    def _connect(self):
        try:
            return connect(self.cfg.timeout_s)
        except ValueError as e:
            raise ValueError(f'{e}\n이상 찾기 없이 실행하려면 config.toml에서 provider = "none"으로 바꾸세요.') from e

    def detect(self, frame, center=None):
        from superb_ai import APIError, RateLimitError

        c = self.cfg
        image, place = prepare(frame.image, c.input_width, center)
        ok, jpg = cv2.imencode(".jpg", image, [cv2.IMWRITE_JPEG_QUALITY, c.jpeg_quality])
        if not ok:
            raise DetectorError("사진을 JPEG로 바꾸지 못함")
        data = base64.b64encode(jpg.tobytes()).decode()
        try:
            if c.provider == "zero":
                r = self._client.foundation.predict("zero", image={"image_b64": data},
                                                    text_prompts=self._texts, confidence=c.score)
            else:
                r = self._client.deployments.predict(c.deployment_id, image_b64=data, confidence=c.score)
        except APIError as e:
            raise (RateLimited if isinstance(e, RateLimitError) else DetectorError)(explain(e)) from e
        return to_boxes(r.predictions, self._names, place, c.score)


def assign(boxes, areas):
    """이상 박스를 가장 가까운 점검 영역에 붙인다. {지점: {이상: 가장 확실한 박스}}

    areas: {지점: (가운데 픽셀, 반지름 픽셀, 균열 지점인지)}. 어느 영역과도 먼 박스는 버린다.
    균열은 40cm 안에서 비춘 균열 지점에서만 인정한다. 멀리서는 그림자나 긁힌 자국과 구분이 안 된다.
    """
    out = {i: {} for i in areas}
    for b in boxes:
        x, y = b.center
        best = None
        for i, ((cx, cy), radius, crack) in areas.items():
            d = ((x - cx) ** 2 + (y - cy) ** 2) ** 0.5
            if d <= 1.5 * radius and (b.cls != "crack" or crack) and (best is None or d / radius < best[0]):
                best = (d / radius, i)
        if best is not None:
            found = out[best[1]]
            if b.cls not in found or b.score > found[b.cls].score:
                found[b.cls] = b
    return out


class AnomalyFinder:
    """밝고 또렷한 장면만 모델에 보내고, 같은 이상이 5장면 중 3장면 이상에서 보일 때만 알린다.

    답을 기다리는 동안 비춤 판정이 멈추지 않도록 따로 돈다. inline이면 그 자리에서 답을 받는다(시험용).

    보낼 수 있는 사진 수에 한도가 있으면(detector.budget) 한 지점에서 다 쓰지 않게 나눈다. 지점마다 window장까지 먼저
    보내고, 그 뒤로는 한도가 가득 차서 안 쓰면 버려질 때만 더 보낸다.
    """

    def __init__(self, cfg, detector, inline=False, clock=time.monotonic):
        self.cfg = cfg
        self.detector = detector
        self.error = None
        self._pool = None if inline or detector is None else ThreadPoolExecutor(cfg.parallel, "detector")
        self._lock = threading.Lock()
        self._busy = 0
        self._next_t = 0.0
        self._gap = 1.0 / cfg.max_fps
        self._clock = clock
        self._budget = getattr(detector, "budget", None)
        self._tokens = float(self._budget[0]) if self._budget else 0.0
        self._filled_at = clock()
        self.reset()

    def reset(self):
        with self._lock:
            self._run = object()     # 앞 점검에서 보낸 사진의 답이 새 점검에 섞이지 않게 한다
            self._results = []
            self._sent = {}          # 지점 → 답을 받았거나 기다리는 장면 수
        self._votes = {}             # 지점 → 최근 장면들의 {이상: 박스}
        self._known = set()
        self._next_t = 0.0           # 영상을 다시 틀면 시각이 처음으로 돌아간다

    def offer(self, frame, areas, center=None):
        if self.detector is None or not areas or frame.t < self._next_t:
            return
        with self._lock:
            if self._busy >= self.cfg.parallel:
                return
            if not self._spend(areas):
                return
            self._busy += 1
            for i in areas:
                self._sent[i] = self._sent.get(i, 0) + 1
        self._next_t = frame.t + self._gap
        if self._pool is None:
            self._work(self._run, frame, areas, center)
        else:
            self._pool.submit(self._work, self._run, frame, areas, center)

    def _spend(self, areas):
        """이 장면에 한도를 한 장 쓸지 정한다. 서버의 한도는 실제 시각으로 차므로 장면 시각을 쓰지 않는다."""
        if self._budget is None:
            return True
        burst, per_s = self._budget
        now = self._clock()
        self._tokens = min(burst, self._tokens + (now - self._filled_at) * per_s)
        self._filled_at = now
        needed = any(self._sent.get(i, 0) < self.cfg.window for i in areas)
        if self._tokens < (1 if needed else burst):
            if needed:  # 조용히 넘기면 이상을 안 찾은 지점을 찾은 것으로 안다
                self.error = "Superb AI 사용 한도를 다 써서 2초에 1장쯤만 봅니다. 잠시 쉬면 다시 빨라집니다"
            return False
        self._tokens -= 1
        return True

    def _work(self, run, frame, areas, center):
        # 실패하면 천천히 보내고, 답이 오면 절반씩 원래 속도로 돌아간다
        found, error, limited, gap = None, None, False, max(1.0 / self.cfg.max_fps, self._gap / 2)
        try:
            found = assign(self.detector.detect(frame, center), areas)
        except RateLimited as e:
            error, limited, gap = str(e), True, min(max(self._gap * 2, 0.5), 5.0)
        except Exception as e:  # 이상 찾기가 멈춰도 비춤 판정은 계속해야 한다
            error, gap = str(e) or type(e).__name__, max(self._gap, 0.5)
        with self._lock:
            self._busy -= 1
            self.error, self._gap = error, gap
            if limited:  # 같은 워크스페이스의 다른 사람이 이미 썼을 수 있다
                self._tokens = 0.0
            if run is self._run:
                if found is not None:
                    self._results.append((frame, found))
                else:  # 답을 못 받은 장면은 본 것으로 세지 않는다
                    for i in areas:
                        self._sent[i] -= 1

    def collect(self):
        """새로 확인된 이상 [(지점, 이상, 박스, 장면)]."""
        with self._lock:
            results, self._results = self._results, []
        out = []
        for frame, found in sorted(results, key=lambda r: r[0].t):
            for i, boxes in found.items():
                votes = self._votes.setdefault(i, deque(maxlen=self.cfg.window))
                votes.append(boxes)
                for cls, box in boxes.items():
                    if (i, cls) not in self._known and sum(cls in v for v in votes) >= self.cfg.confirm:
                        self._known.add((i, cls))
                        out.append((i, cls, box, frame))
        return out

    def status(self):
        return {"enabled": self.detector is not None, "error": self.error}

    def close(self):
        if self._pool is not None:
            self._pool.shutdown(wait=False, cancel_futures=True)
