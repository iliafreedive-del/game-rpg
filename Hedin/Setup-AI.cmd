@echo off
setlocal
echo Optional local AI. Downloads several GB. Requires Ollama.
where ollama >nul 2>nul && goto pull
winget install -e --id Ollama.Ollama || goto fail
set "PATH=%LOCALAPPDATA%\Programs\Ollama;%PATH%"
:pull
ollama pull qwen2.5vl:3b || goto fail
if not exist "%LOCALAPPDATA%\Hedin" mkdir "%LOCALAPPDATA%\Hedin"
echo ready>"%LOCALAPPDATA%\Hedin\vision.ready"
echo Done. Open Start.cmd
pause
exit /b
:fail
echo Start Ollama and retry Setup-AI.cmd
pause
