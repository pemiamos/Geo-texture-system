@echo off
setlocal
cd /d "%~dp0geo-texture-app" || exit /b 1
call npm.cmd run dev
if errorlevel 1 pause
