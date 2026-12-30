@echo off
setlocal
cd /d "%~dp0"
for %%F in (train.zip check.zip yolo11n.pt weights.onnx) do (
  if not exist "%%F" (
    echo Missing %%F. See README.md
    goto finish
  )
)
if not exist ".train-env\Scripts\python.exe" (
  py -3.12 -m venv .train-env || goto finish
)
set "PYTHON=.train-env\Scripts\python.exe"
"%PYTHON%" -m pip install -r requirements-detector.txt || goto finish
set "OUT=run-%RANDOM%-%RANDOM%"
"%PYTHON%" train_detector.py --weights yolo11n.pt --base weights.onnx --train train.zip --check check.zip --out "%OUT%" || goto finish
echo Report: %OUT%\report.json
if exist "%OUT%\candidate.onnx" (
  echo Starting local comparison. Use a new test ZIP.
  "%PYTHON%" box_server.py --open --model weights.onnx 1 --model "%OUT%\candidate.onnx" 0
)
:finish
pause
