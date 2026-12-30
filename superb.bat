@echo off
rem Superb AI 연결을 확인한다. 더블클릭해서 켠다 (CP949, CRLF)
if not exist "%~dp0run.bat" goto zipped
call "%~dp0run.bat" superb %*
set "CODE=%errorlevel%"
rem 안 됐을 때는 run.bat이 이미 멈춰서 보여준다
if "%CODE%"=="0" pause
exit /b %CODE%

:zipped
echo.
echo  압축을 먼저 풀어야 합니다.
echo  ZIP 파일을 마우스 오른쪽 단추로 눌러 [압축 풀기]를 고른 뒤, 풀린 폴더에서 다시 실행하세요.
echo.
pause
exit /b 1
