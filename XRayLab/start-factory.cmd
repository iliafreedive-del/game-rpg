@echo off
cd /d "%~dp0"
if not exist ".factory\Scripts\python.exe" py -3.12 -m venv .factory
if errorlevel 1 goto failed
.factory\Scripts\python.exe -m pip install -r requirements-factory.txt
if errorlevel 1 goto failed
if "%~1"=="" (
.factory\Scripts\python.exe factory.py
) else (
.factory\Scripts\python.exe factory.py --source "%~1"
)
:failed
pause
