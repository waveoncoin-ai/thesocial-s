@echo off
setlocal
cd /d "%~dp0" || exit /b 1
if not exist ".venv\Scripts\python.exe" (
  echo Run ..\scripts\setup.ps1 from PowerShell first.
  pause
  exit /b 1
)
".venv\Scripts\python.exe" -m app.push_sender
if errorlevel 1 pause
