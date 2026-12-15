@echo off
setlocal
set PORT=8090
for /f "tokens=5" %%P in ('netstat -ano ^| findstr ":%PORT%" ^| findstr "LISTENING"') do (
    echo Stopping PROC_MONITOR backend (PID %%P) on port %PORT%...
    taskkill /PID %%P /F >nul
)
