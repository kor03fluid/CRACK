@echo off
rem Windows launcher. First run creates .venv and installs packages.
rem   run.bat                         real lantern
rem   run.bat --sim                   simulated room
rem   run.bat check ^| markers ^| register   tools
setlocal
cd /d "%~dp0"
set "PY=.venv\Scripts\python.exe"
if exist "%PY%" goto packages

set "TEST=import sys;sys.exit(sys.version_info<(3,12))"
set "BASE=py -3"
%BASE% -c "%TEST%" >nul 2>nul
if %errorlevel% equ 0 goto create
set "BASE=python"
%BASE% -c "%TEST%" >nul 2>nul
if %errorlevel% neq 0 goto nopython

:create
echo First run: creating .venv ...
%BASE% -m venv .venv
if %errorlevel% neq 0 goto failed

:packages
"%PY%" -c "import cv2, numpy, serial, superb_ai" >nul 2>nul
if %errorlevel% equ 0 goto start
echo Installing packages. This takes a few minutes the first time ...
"%PY%" -m pip install --disable-pip-version-check -r requirements.txt
if %errorlevel% neq 0 goto failed
"%PY%" -c "import cv2, numpy, serial, superb_ai"
if %errorlevel% neq 0 goto failed

:start
if "%~1"=="" goto lantern
"%PY%" -m cracktern %*
goto end

:lantern
"%PY%" -m cracktern --open

:end
set "CODE=%errorlevel%"
if not "%CODE%"=="0" pause
exit /b %CODE%

:nopython
echo Python 3.12 or newer is required: https://www.python.org/downloads/
pause
exit /b 1

:failed
echo Setup failed. Check the message above, delete the .venv folder and try again.
pause
exit /b 1
