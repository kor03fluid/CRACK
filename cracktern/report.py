"""점검표. 지점마다 결과와 판정에 쓴 사진만 남기고, 원본 영상은 저장하지 않는다.

logs/<시작 시각>/report.html   점검표(인쇄용)
logs/<시작 시각>/points.csv    같은 내용의 표
logs/<시작 시각>/photos/*.jpg

바뀔 때마다 다시 쓰므로 도중에 꺼져도 그때까지의 기록이 남는다. 디스크 쓰기는 전용 스레드가 한다.
"""

import csv
import html
import io
import os
import queue
import sys
import threading
import time

import cv2

from .judge import seconds, why
from .model import ANOMALIES

COLUMNS = ("번호", "지점", "결과", "비춘 시간(초)", "참고", "이상")


def result(record):
    return "다시 비춤" if record.done and record.relit else record.state.value


def rows(records):
    return [(r.point.id, r.point.name, result(r), seconds(r), why(r),
             ", ".join(ANOMALIES[a][0] for a in r.anomalies)) for r in records]


def csv_bytes(records):
    out = io.StringIO()
    w = csv.writer(out)
    w.writerow(COLUMNS)
    w.writerows(rows(records))
    return out.getvalue().encode("utf-8-sig")  # BOM이 있어야 엑셀에서 한글이 보인다


STYLE = """
body{font:15px/1.6 "Pretendard","Apple SD Gothic Neo","Malgun Gothic",sans-serif;color:#1b1f23;max-width:960px;margin:32px auto;padding:0 20px}
h1{font-size:26px;margin:0 0 4px}p{margin:4px 0}
table{border-collapse:collapse;width:100%;margin-top:20px}
th,td{text-align:left;padding:8px 10px;border-bottom:1px solid #d5dadf;vertical-align:top}
th{font-size:13px;color:#59636b}td img{max-width:160px;max-height:128px;margin:0 6px 4px 0;border-radius:3px}
.left td:nth-child(3){color:#a11717;font-weight:700}.odd{color:#a11717;font-weight:700}
@media print{body{margin:0}tr{break-inside:avoid}}
"""


def report_html(room_name, started, ended, records, photos):
    e = html.escape
    left = sum(not r.done for r in records)
    odd = sum(len(r.anomalies) for r in records)
    summary = (f"{len(records)}곳 가운데 {left}곳이 빠진 채로 남았습니다." if left
               else "안 비춘 곳이 없습니다.") + (f" 이상이 의심되는 것은 {odd}건입니다." if odd else "")
    body = []
    for r, row in zip(records, rows(records)):
        cells = "".join(f"<td>{e(str(c))}</td>" for c in row[:5])
        pics = "".join(f'<img src="{e(p)}" alt="{e(r.point.name)}">' for p in photos.get(r.point.id, []))
        cells += f'<td class="odd">{e(row[5])}</td><td>{pics}</td>'
        body.append(f'<tr{"" if r.done else " class=left"}>{cells}</tr>')
    head = "".join(f"<th>{c}</th>" for c in (*COLUMNS, "사진"))
    return (f'<!doctype html><html lang="ko"><meta charset="utf-8"><title>점검표 {e(started)}</title>'
            f"<style>{STYLE}</style><h1>{e(room_name)} 점검표</h1>"
            f"<p>{e(started)} ~ {e(ended or '점검 중')}</p><p><b>{summary}</b></p>"
            f"<table><tr>{head}</tr>{''.join(body)}</table>"
            "<p>비춘 곳은 빛이 충분히 닿았다는 뜻이며, 이상이 없다는 뜻은 아닙니다. "
            "이상으로 의심되는 곳은 전문가의 확인이 필요합니다.</p></html>").encode()


class Report:
    def __init__(self, base_dir, room_name):
        self.base = base_dir
        self.room_name = room_name
        self.dir = None
        self.error = None
        self._q = queue.Queue()
        self._thread = threading.Thread(target=self._loop, daemon=True, name="report")
        self._thread.start()

    def begin(self):
        name = time.strftime("%Y%m%d-%H%M%S")
        n, path = 1, os.path.join(self.base, name)
        while os.path.exists(path):
            n += 1
            path = os.path.join(self.base, f"{name}-{n}")
        self.dir, self.photos = None, {}
        self.started = time.strftime("%Y-%m-%d %H:%M")
        try:
            os.makedirs(os.path.join(path, "photos"))
            self.dir, self.error = path, None
        except OSError as e:  # 기록을 못 남겨도 점검과 안내는 계속한다
            self.error = str(e)

    def photo(self, pid, tag, image, box=None):
        if self.dir is None:
            return
        name = f"photos/{pid:02d}-{tag}.jpg"
        self.photos.setdefault(pid, []).append(name)
        if box is not None:
            image = image.copy()
            cv2.rectangle(image, (int(box.x1), int(box.y1)), (int(box.x2), int(box.y2)), (40, 40, 230), 4)
        self._q.put((os.path.join(self.dir, name), lambda: _jpeg(image)))

    def save(self, records, ended=False):
        if self.dir is None:
            return
        records = list(records)
        page = report_html(self.room_name, self.started, time.strftime("%H:%M") if ended else None,
                           records, self.photos)
        table = csv_bytes(records)
        self._q.put((os.path.join(self.dir, "report.html"), lambda: page))
        self._q.put((os.path.join(self.dir, "points.csv"), lambda: table))

    def _loop(self):
        while (item := self._q.get()) is not None:
            path, make = item
            try:
                with open(path, "wb") as f:
                    f.write(make())
                self.error = None
            except Exception as e:
                self.error = str(e)
                print(f"[점검표] 저장 실패: {e}", file=sys.stderr, flush=True)

    def close(self):
        self._q.put(None)
        self._thread.join(timeout=5)


def _jpeg(image):
    ok, jpg = cv2.imencode(".jpg", image, [cv2.IMWRITE_JPEG_QUALITY, 88])  # imwrite는 윈도우 한글 경로에서 실패한다
    if not ok:
        raise OSError("사진 변환 실패")
    return jpg.tobytes()
