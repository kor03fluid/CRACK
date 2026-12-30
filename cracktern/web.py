"""점검 화면: 방 지도, 지점별 상태, 실시간 영상, 점검표.

GET  /                 화면
GET  /api/state        현재 상태(JSON)
GET  /stream.mjpg      표식과 점검 영역을 그린 영상
GET  /report/...       이번 점검표(report.html)와 사진
GET  /points.csv       지점 표
POST /api/<명령>       check 나가기 전 확인, finish 끝내기, restart 새 점검
"""

import ipaddress
import json
import os
import re
import sys
import threading
import time
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer

import cv2
import numpy as np

from .judge import area_grid

STATIC = os.path.join(os.path.dirname(__file__), "static", "index.html")
STREAM_GAP_S = 0.1
STREAM_SIDE = 960  # 화면에 보내는 영상의 긴 쪽
GOOD, BAD, DOOR, IDLE = (170, 230, 255), (60, 170, 240), (220, 170, 90), (170, 170, 170)


def host_allowed(header):
    """IP 주소와 localhost만 받는다. 다른 웹사이트가 자기 도메인을 이 주소로 돌려 카메라 영상을 읽는 것을 막는다."""
    h = (header or "").strip().lower()
    h = h[1:h.find("]")] if h.startswith("[") else h.rsplit(":", 1)[0]
    try:
        ipaddress.ip_address(h)
        return True
    except ValueError:
        return h == "localhost"


def draw(latest):
    frame, markers, measures = latest
    h, w = frame.image.shape[:2]
    s = min(1.0, STREAM_SIDE / max(w, h))
    img = cv2.resize(frame.image, None, fx=s, fy=s, interpolation=cv2.INTER_AREA) if s < 1 else frame.image.copy()
    for i, m in markers.items():
        measure = measures.get(i)
        color = DOOR if m.point.id == 0 else IDLE if measure is None else BAD if measure.reason else GOOD
        cv2.polylines(img, [np.int32(m.corners * s)], True, color, 2)
        if m.point.id:
            grid = area_grid(m.point)
            (x0, y0), (x1, y1) = grid.min(axis=0), grid.max(axis=0)
            px = m.project(np.array([[x0, y0], [x1, y0], [x1, y1], [x0, y1]]))
            if np.isfinite(px).all():
                cv2.polylines(img, [np.int32(np.clip(px * s, -9999, 9999))], True, color, 2)
        x, y = (m.corners.min(axis=0) * s).astype(int)
        cv2.putText(img, str(m.point.id) if m.point.id else "EXIT", (int(x), max(18, int(y) - 6)),
                    cv2.FONT_HERSHEY_SIMPLEX, 0.7, color, 2)
    return img


def make_handler(pipeline):
    class Handler(BaseHTTPRequestHandler):
        def log_message(self, *a):
            pass

        def _send(self, body, ctype, **headers):
            self.send_response(200)
            self.send_header("Content-Type", ctype)
            self.send_header("Content-Length", str(len(body)))
            self.send_header("Cache-Control", "no-store")
            for k, v in headers.items():
                self.send_header(k.replace("_", "-"), v)
            self.end_headers()
            self.wfile.write(body)

        def do_GET(self):
            if not host_allowed(self.headers.get("Host")):
                return self.send_error(403)
            path = self.path.split("?", 1)[0]
            try:
                if path == "/":
                    with open(STATIC, "rb") as f:
                        self._send(f.read(), "text/html; charset=utf-8")
                elif path == "/api/state":
                    self._send(json.dumps(pipeline.state(), ensure_ascii=False).encode(), "application/json")
                elif path == "/points.csv":
                    self._send(pipeline.csv(), "text/csv; charset=utf-8",
                               Content_Disposition='attachment; filename="points.csv"')
                elif path == "/stream.mjpg":
                    self._stream()
                elif (m := re.fullmatch(r"/report/(report\.html|photos/[\w-]+\.jpg)", path)) and pipeline.report.dir:
                    with open(os.path.join(pipeline.report.dir, m[1]), "rb") as f:
                        self._send(f.read(), "image/jpeg" if m[1].endswith("jpg") else "text/html; charset=utf-8")
                else:
                    self.send_error(404)
            except FileNotFoundError:
                self.send_error(404)
            except ConnectionError:  # 브라우저가 창을 닫음
                pass

        def do_POST(self):
            # 다른 웹사이트는 이 헤더를 붙여 보낼 수 없다. 그래서 남의 페이지가 점검을 지우지 못한다
            if not host_allowed(self.headers.get("Host")) or self.headers.get("X-Cracktern") != "1":
                return self.send_error(403)
            m = re.fullmatch(r"/api/(\w+)", self.path)
            if m and pipeline.command(m[1]):
                self._send(b"{}", "application/json")
            else:
                self.send_error(404)

        def _stream(self):
            self.send_response(200)
            self.send_header("Content-Type", "multipart/x-mixed-replace; boundary=frame")
            self.send_header("Cache-Control", "no-store")
            self.end_headers()
            seq = -1
            while True:
                latest = pipeline.latest
                if latest is not None and latest[0].seq != seq:
                    seq = latest[0].seq
                    ok, jpg = cv2.imencode(".jpg", draw(latest), [cv2.IMWRITE_JPEG_QUALITY, 75])
                    if ok:
                        self.wfile.write(b"--frame\r\nContent-Type: image/jpeg\r\nContent-Length: %d\r\n\r\n"
                                         % len(jpg) + jpg.tobytes() + b"\r\n")
                time.sleep(STREAM_GAP_S)

    return Handler


class Server(ThreadingHTTPServer):
    daemon_threads = True
    # 윈도우에서 이 값이 켜져 있으면 프로그램을 두 번 켜도 같은 포트를 함께 잡아 어느 쪽 화면인지 알 수 없다
    allow_reuse_address = sys.platform != "win32"


def serve(pipeline, host, port):
    server = Server((host, port), make_handler(pipeline))
    threading.Thread(target=server.serve_forever, daemon=True, name="web").start()
    return server
