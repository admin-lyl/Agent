@echo off
setlocal
cd /d "%~dp0"

powershell.exe -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\dev\start.ps1" %*
if errorlevel 1 (
  echo.
  echo Startup failed. See the error above and try again.
  pause
)
