@echo off
setlocal
cd /d "%~dp0geo-texture-app" || exit /b 1
call npm.cmd run dev -- --hostname 127.0.0.1 --port 3012
if errorlevel 1 pause
