@echo off
REM ============================================================
REM  Pharmy — stop servers
REM  Kills whatever is listening on the backend (8000) and
REM  frontend (3000) ports, so you don't have to hunt for windows.
REM  Also tries to close the launcher's service windows by title.
REM ============================================================
setlocal

set "BACKEND_PORT=8000"
set "FRONTEND_PORT=3000"

echo.
echo  Pharmy — stopping servers
echo  ==========================
echo.

set "KILLED=0"

REM --- Kill by listening port (works even without a window) -------------
for %%P in (%FRONTEND_PORT% %BACKEND_PORT%) do (
    call :kill_port %%P
)

REM --- Also close the launcher's named service windows (best-effort) ----
REM taskkill by window title isn't built in; we rely on port killing above,
REM which is reliable. The windows will close once their process dies.

net session >nul 2>nul
if errorlevel 1 (
    echo.
    echo  [note] You are not running as Administrator. If a process
    echo         wouldn't die, re-run from an elevated prompt.
)

echo.
if "%KILLED%"=="0" (
    echo  Nothing was listening on ports %FRONTEND_PORT%/%BACKEND_PORT%.
) else (
    echo  Done. Stopped %KILLED% process(es).
)
echo.
pause
endlocal
exit /b 0


REM ============================================================
REM  Subroutines
REM ============================================================

REM --- kill_port <port> : kill every PID LISTENING on the port ---
:kill_port
set "FOUND=0"
REM Use a temp file so the for-loop body can read the PIDs reliably.
set "KILL_LIST=%TEMP%\pharmy_kill_%~1.txt"
netstat -ano | findstr ":%~1 " | findstr "LISTENING" > "%KILL_LIST%"
for /f "tokens=5" %%PID in (%KILL_LIST%) do (
    if not "%%PID"=="" (
        echo [kill] port %~1 ^<- PID %%PID
        taskkill /F /PID %%PID >nul 2>nul
        set "FOUND=1"
        set /a KILLED+=1
    )
)
del "%KILL_LIST%" >nul 2>nul
if "%FOUND%"=="0" echo [skip] nothing listening on port %~1
exit /b 0
