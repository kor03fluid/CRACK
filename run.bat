@echo off
rem 윈도우 실행 파일. 파이썬이 없어도 된다. 처음 한 번 파이썬과 패키지를 이 폴더 안의 .python에 내려받는다
rem   run.bat                              실제 랜턴
rem   run.bat --sim --open                 모의 방(sim.bat과 같다)
rem   run.bat check, markers, register     도구
rem 이 파일은 CP949, CRLF로 저장한다. 그래야 한국어 윈도우의 cmd가 한글을 바르게 보여 준다
setlocal
pushd "%~dp0"
if not exist requirements.txt goto zipped
set "SYS=%SystemRoot%\System32"
set "PY=.python\tools\python.exe"
rem PC에 이미 있는 다른 파이썬의 설정이 끼어들지 않게 한다
set "PYTHONHOME="
set "PYTHONPATH="
set "PYTHONNOUSERSITE=1"
echo  Cracktern을 시작하는 중입니다.
if exist .python\ready if exist "%PY%" goto packages

echo.
echo  처음 한 번만 준비합니다. 파이썬과 필요한 패키지(약 90MB)를 이 폴더 안에 내려받습니다.
echo  몇 분 걸립니다. 창을 닫지 마세요.
echo.
echo  [1/2] 파이썬
if not exist .python mkdir .python
"%SYS%\curl.exe" -fL --retry 3 -# -o .python\python.zip https://api.nuget.org/v3-flatcontainer/python/3.12.10/python.3.12.10.nupkg
if %errorlevel% neq 0 goto failed
"%SYS%\tar.exe" -xf .python\python.zip -C .python tools
if %errorlevel% neq 0 goto failed
del .python\python.zip
>.python\ready echo 3.12.10

:packages
"%PY%" -c "import cv2, numpy, serial, superb_ai" >nul 2>nul
if %errorlevel% equ 0 goto start
echo.
echo  [2/2] 필요한 패키지
"%PY%" -m pip install --disable-pip-version-check --no-warn-script-location -r requirements.txt
if %errorlevel% neq 0 goto failed
"%PY%" -c "import cv2, numpy, serial, superb_ai"
if %errorlevel% neq 0 goto broken
echo.
echo  준비가 끝났습니다.
echo.

:start
if "%~1"=="" goto lantern
"%PY%" -m cracktern %*
goto end

:lantern
"%PY%" -m cracktern --open

:end
set "CODE=%errorlevel%"
if not "%CODE%"=="0" pause
popd
exit /b %CODE%

:zipped
echo.
echo  압축을 먼저 풀어야 합니다.
echo  ZIP 파일을 마우스 오른쪽 단추로 눌러 [압축 풀기]를 고른 뒤, 풀린 폴더에서 다시 실행하세요.
echo.
pause
exit /b 1

:failed
echo.
echo  준비하지 못했습니다. 바로 위에 나온 오류를 확인하세요.
echo  인터넷 연결과 남은 디스크 용량(1GB)을 확인한 뒤 다시 실행하면 이어서 준비합니다.
echo.
pause
popd
exit /b 1

:broken
echo.
echo  패키지를 불러오지 못했습니다. 이 폴더의 .python 폴더를 지우고 다시 실행하세요.
echo  윈도우 N이나 KN 에디션이면 설정의 [선택적 기능]에서 [미디어 기능 팩]을 먼저 추가하세요.
echo.
pause
popd
exit /b 1
