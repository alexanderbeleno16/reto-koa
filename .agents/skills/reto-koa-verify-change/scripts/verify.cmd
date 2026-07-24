@echo off
setlocal
"%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe" -NoLogo -NoProfile -NonInteractive -ExecutionPolicy Bypass -File "%~dp0verify.ps1" %*
set "verify_exit=%ERRORLEVEL%"
endlocal & exit /b %verify_exit%
