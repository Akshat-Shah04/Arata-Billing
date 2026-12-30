@echo off
rem Sets a new administrator password when the old one is lost. In the Start menu as "Reset administrator password".
rem Needs Windows administrator rights, so it asks for them if they are missing.
net session >nul 2>&1
if errorlevel 1 (
  powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
  exit /b
)
setlocal
title Reset administrator password
set "APP=%~dp0.."

echo.
echo  RESET ADMINISTRATOR PASSWORD
echo  ----------------------------
echo  Your clients, bills and settings are not touched. Only the password changes.
echo  The software is closed for a moment while this window is open.
echo.
"%APP%\service\billing-service.exe" stopwait >nul 2>&1

pushd "%APP%\server"
"%APP%\node\node.exe" dist\scripts\resetPassword.js
popd

echo.
echo  Starting the software again...
"%APP%\service\billing-service.exe" start >nul 2>&1
echo  You can close this window and log in after a few seconds.
echo.
pause
endlocal
