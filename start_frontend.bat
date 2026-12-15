@echo off
setlocal
cd /d "%~dp0"
echo Starting the PROC_MONITOR real-kernel frontend...
start "PROC_MONITOR backend" cmd /k node server.js
timeout /t 2 /nobreak >nul
start "" http://127.0.0.1:8090
