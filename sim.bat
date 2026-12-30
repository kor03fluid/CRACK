@echo off
rem 모의 방으로 실행한다. 웹캠과 랜턴이 없어도 된다. 더블클릭해서 켠다 (CP949, CRLF)
if not exist "%~dp0run.bat" goto zipped
call "%~dp0run.bat" --sim --open
exit /b %errorlevel%

:zipped
echo.
echo  압축을 먼저 풀어야 합니다.
echo  ZIP 파일을 마우스 오른쪽 단추로 눌러 [압축 풀기]를 고른 뒤, 풀린 폴더에서 다시 실행하세요.
echo.
pause
exit /b 1
