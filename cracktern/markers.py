"""지점 찾기. 인쇄 표식(ArUco)을 읽어 몇 번 지점인지, 거리와 방향이 어떤지 계산한다.

표식 좌표: 가운데가 원점, x 오른쪽, y 위, z 표식 앞쪽. 단위 cm.
방 좌표(room.toml): x는 왼쪽 벽에서, y는 문이 있는 벽에서, z는 바닥에서.
"""

import math

import cv2
import numpy as np

DICTIONARY = cv2.aruco.getPredefinedDictionary(cv2.aruco.DICT_5X5_50)
MODULES = 7  # 검은 테두리를 포함한 한 변의 칸 수

# 벽마다 표식의 [오른쪽, 위, 앞]이 방에서 어느 쪽인지. 열이 축이다
WALL_AXES = {
    "back": np.array([[1, 0, 0], [0, 0, 1], [0, -1, 0]], float).T,
    "door": np.array([[-1, 0, 0], [0, 0, 1], [0, 1, 0]], float).T,
    "right": np.array([[0, -1, 0], [0, 0, 1], [-1, 0, 0]], float).T,
    "left": np.array([[0, 1, 0], [0, 0, 1], [1, 0, 0]], float).T,
    "floor": np.array([[1, 0, 0], [0, 1, 0], [0, 0, 1]], float).T,
}


def focal_px(width, height, hfov_deg):
    """화각은 화면의 긴 쪽 기준이다. 그래서 웹캠을 세워 달아도 같은 값을 쓴다."""
    return max(width, height) / 2 / math.tan(math.radians(hfov_deg) / 2)


def camera_matrix(width, height, hfov_deg):
    f = focal_px(width, height, hfov_deg)
    return np.array([[f, 0, width / 2], [0, f, height / 2], [0, 0, 1]])


class Marker:
    """화면에서 찾은 표식 하나."""

    def __init__(self, point, corners, poses, k):
        self.point = point
        self.corners = corners  # 4x2, 왼쪽 위부터 시계 방향
        self.poses = poses      # [(R, t, 오차)], 오차가 작은 것부터
        self.k = k

    @property
    def distance(self):
        return float(np.linalg.norm(self.poses[0][1]))

    def project(self, pts):
        """표식 평면 위의 점(cm, Nx2) → 화면 픽셀(Nx2). 카메라 뒤로 가는 점은 nan."""
        r, t, _ = self.poses[0]
        cam = pts @ r[:, :2].T + t
        z = np.where(cam[:, 2] > 1.0, cam[:, 2], np.nan)
        return np.stack([self.k[0, 0] * cam[:, 0] / z + self.k[0, 2],
                         self.k[1, 1] * cam[:, 1] / z + self.k[1, 2]], axis=1)

    def views(self):
        """방 안에서 카메라의 (위치, 향한 각도, 오차) 후보. 각도는 맞은편 벽이 0도, 오른쪽이 +."""
        axes = WALL_AXES[self.point.wall]
        origin = np.array([self.point.x, self.point.y, self.point.z])
        out = []
        for r, t, err in self.poses:
            pos = origin + axes @ (-r.T @ t)
            forward = axes @ r.T[:, 2]
            out.append((pos[:2], math.degrees(math.atan2(forward[0], forward[1])), err))
        return out


class MarkerFinder:
    def __init__(self, room, hfov_deg):
        self.points = room.by_id
        self.hfov = hfov_deg
        p = cv2.aruco.DetectorParameters()
        p.cornerRefinementMethod = cv2.aruco.CORNER_REFINE_SUBPIX
        p.minMarkerPerimeterRate = 0.04   # FHD에서 한 변 약 19픽셀. 5m 넘게 떨어진 표식은 필요 없다
        p.errorCorrectionRate = 0.3       # 잘못 읽어 안 비춘 곳을 비췄다고 하는 것이 가장 위험하다
        self._detector = cv2.aruco.ArucoDetector(DICTIONARY, p)

    def find(self, gray):
        """{지점 번호: Marker}. 방에 없는 번호는 버린다."""
        corners, ids, _ = self._detector.detectMarkers(gray)
        out = {}
        if ids is None:
            return out
        h, w = gray.shape[:2]
        k = camera_matrix(w, h, self.hfov)
        for c, pid in zip(corners, np.asarray(ids).ravel()):
            point = self.points.get(int(pid))
            if point is None:
                continue
            c = c.reshape(4, 2).astype(np.float64)
            poses = _poses(c, point.marker_cm, k)
            if not poses:
                continue
            m = Marker(point, c, poses, k)
            if point.id not in out or m.distance < out[point.id].distance:
                out[point.id] = m
        return out


def _poses(corners, size, k):
    s = size / 2
    obj = np.array([[-s, s, 0], [s, s, 0], [s, -s, 0], [-s, -s, 0]], float)
    n, rvecs, tvecs, errs = cv2.solvePnPGeneric(obj, corners.reshape(4, 1, 2), k, None,
                                                flags=cv2.SOLVEPNP_IPPE_SQUARE)
    out = []
    for i in range(n):
        t = np.asarray(tvecs[i], float).ravel()
        if t[2] > 0 and np.isfinite(t).all():
            out.append((cv2.Rodrigues(rvecs[i])[0], t, float(np.asarray(errs[i]).ravel()[0])))
    return sorted(out, key=lambda p: p[2])
