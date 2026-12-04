@echo off
setlocal
cd /d "%~dp0"
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoProfile -File "%~dp0server.ps1" %*
if errorlevel 1 (
  echo.
  echo Prompt Chest could not start. See .runtime\startup-error.txt.
  pause
)
endlocal
