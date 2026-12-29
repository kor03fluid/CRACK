"""표식 인쇄용 파일을 만든다: python -m cracktern.print_markers

markers.html을 브라우저로 열어 A4, 배율 100%("실제 크기")로 인쇄한다. 인쇄한 뒤 검은 테두리의 한 변을 자로 잰다.
"""

import argparse
import html
import sys

import cv2

from . import config
from .markers import DICTIONARY, MODULES

STYLE = """
@page{size:A4;margin:10mm}body{margin:0;font:12pt "Malgun Gothic","Apple SD Gothic Neo",sans-serif}
.sheet{break-after:page;break-inside:avoid;padding-top:12mm}
.sheet:last-child{break-after:auto}svg{display:block}p{margin:4mm 0 0 8mm}
"""


def svg(marker_id, size_cm):
    """바깥에 흰 여백 한 칸을 둔 표식. 여백까지 함께 오려 붙여야 읽힌다."""
    bits = cv2.aruco.generateImageMarker(DICTIONARY, marker_id, MODULES)
    total = MODULES + 2
    mm = size_cm * 10 * total / MODULES
    cells = "".join(f"M{x + 1} {y + 1}h1v1h-1z" for y in range(MODULES) for x in range(MODULES) if bits[y, x] == 0)
    return (f'<svg width="{mm:.2f}mm" height="{mm:.2f}mm" viewBox="0 0 {total} {total}" shape-rendering="crispEdges">'
            f'<rect x=".01" y=".01" width="{total - .02}" height="{total - .02}" fill="#fff" stroke="#bbb" '
            f'stroke-width=".02" stroke-dasharray=".1 .1"/><path d="{cells}"/></svg>')


def page(room):
    sheets = []
    for p in [room.door, *room.points]:
        note = f"{p.id}번 {html.escape(p.name)} · 검은 테두리 한 변 {p.marker_cm:g}cm · 위아래를 지켜 붙이세요"
        if p.crack:
            note += " · 균열 지점"
        sheets.append(f'<div class="sheet">{svg(p.id, p.marker_cm)}<p>▲ 위 · {note}</p></div>')
    return (f'<!doctype html><html lang="ko"><meta charset="utf-8"><title>Cracktern 표식 {len(sheets)}장</title>'
            f"<style>{STYLE}</style>{''.join(sheets)}</html>")


def main(argv=None):
    a = argparse.ArgumentParser(prog="python -m cracktern.print_markers", description="표식 인쇄용 파일 만들기")
    a.add_argument("--room", default="room.toml")
    a.add_argument("--out", default="markers.html")
    a = a.parse_args(argv)
    try:
        room = config.load_room(a.room)
        with open(a.out, "w", encoding="utf-8") as f:
            f.write(page(room))
    except (ValueError, OSError) as e:
        sys.exit(str(e))
    print(f"{a.out}: 표식 {len(room.points) + 1}장. 배율 100%로 인쇄하세요.")


if __name__ == "__main__":
    main()
