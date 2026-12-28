@echo off
setlocal
cd /d "%~dp0"
set "ENV=%LOCALAPPDATA%\Hedin\env312"
if exist "%ENV%\Scripts\python.exe" goto deps
py -3.12 -m venv "%ENV%" 2>nul && goto deps
echo Python 3.12 is required. Install with Windows Package Manager?
choice /C YN
if errorlevel 2 exit /b
winget install -e --id Python.Python.3.12 --scope user || goto fail
"%LOCALAPPDATA%\Programs\Python\Python312\python.exe" -m venv "%ENV%" || goto fail
:deps
set "PY=%ENV%\Scripts\python.exe"
if exist "%ENV%\ready01" goto run
"%PY%" -m pip install -r requirements.txt || goto fail
echo ready>"%ENV%\ready01"
:run
"%PY%" app.py || goto fail
exit /b
:fail
echo Start failed. Check internet and Python 3.12 with tkinter.
pause
