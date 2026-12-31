@echo off
setlocal
cd /d "%~dp0"
set "ENV=%LOCALAPPDATA%\HedinVision\cpu1"
if exist "%ENV%\Scripts\python.exe" goto deps
for %%V in (3.12 3.13 3.11 3.10) do (
 py -%%V -c "import tkinter,struct;assert struct.calcsize('P')==8" >nul 2>&1
 if not errorlevel 1 (
  py -%%V -m venv "%ENV%"
  if errorlevel 1 goto failed
  goto deps
 )
)
python -c "import tkinter,struct,sys;assert (3,10) <= sys.version_info[:2] <= (3,13) and struct.calcsize('P')==8" >nul 2>&1
if errorlevel 1 (
 echo Install Python 3.12 x64 with Tk and pip from python.org, then retry.
 goto failed
)
python -m venv "%ENV%"
if errorlevel 1 goto failed
:deps
"%ENV%\Scripts\python.exe" -c "import cv2,numpy" >nul 2>&1
if errorlevel 1 (
 "%ENV%\Scripts\python.exe" -m pip install --only-binary=:all: opencv-python==4.11.0.86 numpy==2.2.6
 if errorlevel 1 goto failed
)
if not "%~1"=="" goto archive
"%ENV%\Scripts\python.exe" laptop.py
if errorlevel 1 goto failed
exit /b 0
:archive
"%ENV%\Scripts\python.exe" laptop.py --archive "%~1" --csv "%~dpn1-report-%RANDOM%.csv"
if errorlevel 1 goto failed
echo Report saved beside the video file.
pause
exit /b 0
:failed
pause
exit /b 1
