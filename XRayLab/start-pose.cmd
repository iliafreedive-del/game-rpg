@echo off
cd /d "%~dp0"
if not exist ".pose\Scripts\python.exe" py -3.12 -m venv .pose
if errorlevel 1 goto failed
.pose\Scripts\python.exe -m pip install -r requirements-pose.txt
if errorlevel 1 goto failed
if "%~1"=="" (
.pose\Scripts\python.exe factory.py --pose-only
) else (
.pose\Scripts\python.exe factory.py --pose-only --source "%~1"
)
:failed
pause
