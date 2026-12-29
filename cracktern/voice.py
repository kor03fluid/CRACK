"""정해진 문장을 운영체제에 들어 있는 음성으로 읽는다. 추가 패키지가 필요 없다."""

import base64
import queue
import shutil
import subprocess
import sys
import threading


NO_KOREAN = 3  # 윈도우에 한국어 음성이 없을 때의 종료 코드


def command(text):
    """읽기 명령. 쓸 수 있는 음성이 없으면 None."""
    if sys.platform == "win32":
        quoted = text.replace("'", "''")
        script = ("Add-Type -AssemblyName System.Speech;"
                  "$s=New-Object System.Speech.Synthesis.SpeechSynthesizer;"
                  f"if($s.GetInstalledVoices([cultureinfo]'ko-KR').Count -eq 0){{exit {NO_KOREAN}}};"
                  "$s.SelectVoiceByHints('NotSet','NotSet',0,[cultureinfo]'ko-KR');"
                  f"$s.Speak('{quoted}')")
        return ["powershell", "-NoProfile", "-EncodedCommand",
                base64.b64encode(script.encode("utf-16-le")).decode()]
    if sys.platform == "darwin":
        return ["say", "-v", "Yuna", text]
    exe = shutil.which("espeak-ng") or shutil.which("espeak")
    return [exe, "-v", "ko", text] if exe else None


class Voice(threading.Thread):
    """앞말이 끝나기를 기다렸다가 차례로 읽는다. 밀린 말은 오래된 것부터 버린다."""

    def __init__(self, enabled=True):
        super().__init__(daemon=True, name="voice")
        self.enabled = enabled
        self.error = None if enabled else "음성 끔"
        self._queue = queue.Queue(maxsize=4)
        self._proc = None
        self._closing = False

    def say(self, text):
        if not self.enabled:
            return
        while True:
            try:
                self._queue.put_nowait(text)
                return
            except queue.Full:
                try:
                    self._queue.get_nowait()
                except queue.Empty:
                    pass

    def run(self):
        while not self._closing:
            text = self._queue.get()
            if text is None:
                return
            cmd = command(text)
            if cmd is None:
                self.error = "이 컴퓨터에 음성 프로그램이 없음"
                continue
            try:
                self._proc = subprocess.Popen(
                    cmd, stdin=subprocess.DEVNULL, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL,
                    creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
                code = self._proc.wait(timeout=30)
                self.error = (None if code == 0 or self._closing else
                              "한국어 음성이 없음(윈도우 설정 → 시간 및 언어 → 음성에서 추가)" if code == NO_KOREAN else
                              f"음성을 내지 못함(종료 코드 {code})")
            except subprocess.TimeoutExpired:
                self._proc.kill()
            except OSError as e:
                self.error = str(e)

    def stop(self):
        self._closing = True
        self.say(None)
        if self._proc is not None and self._proc.poll() is None:
            self._proc.kill()
