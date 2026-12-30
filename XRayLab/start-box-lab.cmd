@echo off
setlocal
cd /d "%~dp0"
if not exist ".box-env\Scripts\python.exe" (
  py -3 -m venv .box-env || goto error
)
".box-env\Scripts\python.exe" -c "import PIL" >nul 2>nul || ".box-env\Scripts\python.exe" -m pip install "Pillow>=11,<13" || goto error
if exist "box.onnx" (
  ".box-env\Scripts\python.exe" -m pip install -r requirements-box.txt || goto error
  ".box-env\Scripts\python.exe" box_server.py --open --model box.onnx 0
) else (
  ".box-env\Scripts\python.exe" box_server.py --open
)
:error
pause
