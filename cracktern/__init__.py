import os
import sys

# 윈도우에서 출력을 파일로 돌리거나 영어 콘솔에서 켜면 한글을 못 적어 프로그램이 멈출 수 있다. 그때는 ?로 적는다
for _stream in (sys.stdout, sys.stderr):
    if hasattr(_stream, "reconfigure"):
        _stream.reconfigure(errors="replace")

# 카메라가 없으면 OpenCV가 2초마다 영어 경고를 쏟아내 우리 안내가 묻힌다. 카메라 오류는 우리가 따로 알린다. cv2를 부르기 전에 정해야 한다
os.environ.setdefault("OPENCV_LOG_LEVEL", "FATAL")
