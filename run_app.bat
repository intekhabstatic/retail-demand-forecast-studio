@echo off
setlocal
cd /d "%~dp0"
if not exist ".venv\Scripts\python.exe" (
  py -m venv .venv
  if errorlevel 1 goto :error
)
".venv\Scripts\python.exe" -c "import fastapi,uvicorn,pandas,numpy,sklearn,multipart" >nul 2>&1
if errorlevel 1 (
  ".venv\Scripts\python.exe" -m pip install -r requirements.txt
  if errorlevel 1 goto :error
)
start "Meridian Retail Demand Studio" http://127.0.0.1:8000
".venv\Scripts\python.exe" -m uvicorn main:app --app-dir backend --host 127.0.0.1 --port 8000
goto :end
:error
echo Setup failed. Install Python 3.10 or newer, then run this file again.
pause
:end
endlocal
