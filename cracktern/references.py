"""지점마다 천천히 비췄을 때의 선명도. python -m cracktern.register 가 만들고, 비춤 판정이 기준으로 쓴다."""

import json
import os

PATH = "reference.json"


def load(path=PATH):
    """{지점 번호: 선명도}. 파일이 없으면 빈 값."""
    if not os.path.exists(path):
        return {}
    try:
        with open(path, encoding="utf-8") as f:
            out = {int(k): float(v) for k, v in json.load(f).items()}
        if not all(v > 0 for v in out.values()):
            raise ValueError
        return out
    except (ValueError, TypeError, AttributeError) as e:
        raise ValueError(f"{path}을 읽을 수 없음. 지우고 python -m cracktern.register 를 다시 실행하세요") from e


def save(values, path=PATH):
    with open(path, "w", encoding="utf-8") as f:
        json.dump({str(k): round(v, 5) for k, v in sorted(values.items())}, f, indent=1)
