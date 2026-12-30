import argparse
import os
import sys
import webbrowser

from . import config, references
from .detector import AnomalyFinder, SuperbDetector
from .link import LanternLink, NoLink
from .pipeline import Pipeline
from .report import Report
from .voice import Voice
from .web import serve


TOOLS = {"check": "웹캠 시험", "markers": "표식 인쇄 파일 만들기", "register": "지점별 기준 사진",
         "superb": "Superb AI 연결 확인"}


def parse_args(argv=None):
    p = argparse.ArgumentParser(prog="python -m cracktern", description="Cracktern: 안 비춘 곳을 알려주는 AI 랜턴",
                                epilog="도구: " + ", ".join(f"python -m cracktern {k} ({v})" for k, v in TOOLS.items()))
    p.add_argument("--config", default="config.toml")
    p.add_argument("--room", default="room.toml")
    p.add_argument("--sim", action="store_true", help="웹캠과 랜턴 없이 모의 방으로 실행")
    p.add_argument("--camera", help="카메라 번호 또는 영상 파일. 안 적으면 config.toml의 device")
    p.add_argument("--record", metavar="파일.avi", help="카메라 영상을 저장(학습 사진, 시연 대비용)")
    p.add_argument("--port", help="ESP32 포트: auto, none, COM5 등")
    p.add_argument("--no-voice", action="store_true")
    p.add_argument("--web-port", type=int)
    p.add_argument("--open", action="store_true", help="화면을 브라우저로 연다")
    return p.parse_args(argv)


def open_server(pipeline, cfg, fixed=False):
    """정한 포트를 다른 프로그램이 쓰고 있으면 빈 포트로 연다. --web-port로 직접 적은 포트(fixed)는 바꾸지 않는다."""
    try:
        return serve(pipeline, cfg.web.host, cfg.web.port)
    except OSError:
        if fixed:
            raise
        server = serve(pipeline, cfg.web.host, 0)
        print(f"포트 {cfg.web.port}번을 다른 프로그램이 쓰고 있어 {server.server_port}번으로 엽니다.", flush=True)
        return server


def main(argv=None):
    argv = sys.argv[1:] if argv is None else argv
    if argv and argv[0] in TOOLS:
        from . import check, check_superb, print_markers, register
        return {"check": check, "markers": print_markers, "register": register,
                "superb": check_superb}[argv[0]].main(argv[1:])
    a = parse_args(argv)
    if a.record and os.path.exists(a.record):
        sys.exit(f"이미 있는 파일이라 덮어쓰지 않습니다: {a.record}")
    try:
        cfg = config.load(a.config) if os.path.exists(a.config) else config.Config()
        room = config.load_room(a.room)
        if a.port:
            cfg.link.port = a.port
        if a.web_port is not None:
            cfg.web.port = a.web_port
        if a.sim:
            from .sim import SimCamera, SimLink
            camera = SimCamera(room)
            cfg.camera.hfov_deg = 70.0
            link, detector, refs = SimLink(camera), camera, {}
        else:
            from .capture import Camera, source
            detector = None if cfg.detector.provider == "none" else SuperbDetector(cfg.detector)
            camera = Camera(source(a.camera, cfg.camera), cfg.camera, a.record)
            link = NoLink() if cfg.link.port == "none" else LanternLink(cfg.link)
            refs = references.load()
    except (ValueError, OSError) as e:
        sys.exit(str(e))

    voice = Voice(cfg.guide.voice and not a.no_voice)
    report = Report(cfg.log_dir, room.name)
    anomalies = AnomalyFinder(cfg.detector, detector)
    pipeline = Pipeline(cfg, room, camera, anomalies, link, voice, report, refs)
    try:
        server = open_server(pipeline, cfg, fixed=a.web_port is not None)
    except OSError as e:
        report.close()
        sys.exit(f"웹 화면을 열 수 없음(포트 {cfg.web.port}): {e}")
    if a.sim:
        print("모의 방으로 실행합니다. 이상 찾기는 모델이 아니라 정답 위치를 보여주는 모의 검출입니다.", flush=True)
    elif detector is not None:
        print("카메라 사진을 Superb AI 서버로 보내 이상을 찾습니다.", flush=True)
    else:
        print('이상 찾기는 꺼져 있습니다(config.toml의 provider = "none").', flush=True)
    voice.start()
    link.start()
    camera.start()
    print(f"화면: http://{cfg.web.host}:{server.server_port}  끝내기: Ctrl+C", flush=True)
    if a.open:
        webbrowser.open(f"http://127.0.0.1:{server.server_port}")
    try:
        pipeline.run()
    except KeyboardInterrupt:
        pass
    finally:
        pipeline.stop()
        camera.stop()
        link.stop()
        voice.stop()
        server.shutdown()
        anomalies.close()
        report.close()
        if report.dir:
            print(f"점검표: {os.path.join(report.dir, 'report.html')}", flush=True)


if __name__ == "__main__":
    main()
