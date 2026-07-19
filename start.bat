@echo off
REM ============================================================
REM  Pharmy launcher (robust)
REM  - Reuses already-running servers (no port conflicts).
REM  - Polls each port until it is LISTENING (or times out with a
REM    clear error), so the browser only opens once the app is up.
REM  - Binds the frontend to all interfaces so localhost works on
REM    both IPv4 (127.0.0.1) and IPv6 ([::1]).
REM ============================================================
setlocal enabledelayedexpansion

set "ROOT=%~dp0"
set "BACKEND=%ROOT%backend"
set "FRONTEND=%ROOT%frontend"
set "BACKEND_PORT=8000"
set "FRONTEND_PORT=3000"
REM Seconds to wait for each server to start listening.
set "START_TIMEOUT=30"

REM --- Pre-flight checks -------------------------------------------------
call :check_tool python   || exit /b 1
call :check_tool npm      || exit /b 1

echo.
echo  Pharmy launcher
echo  ===============
echo.

REM --- 1) Backend -------------------------------------------------------
REM Kill any stale process on the backend port so we always get a fresh
REM window (Windows netstat can show stale LISTENING entries after a kill).
call :kill_port "%BACKEND_PORT%"
call :ensure_server "Pharmy Backend"  "%BACKEND_PORT%" "%START_TIMEOUT%" "%BACKEND%" "python -m uvicorn app.main:app --host 0.0.0.0 --port %BACKEND_PORT% --reload"
if errorlevel 1 (
    echo [ERROR] Backend did not start on port %BACKEND_PORT%.
    echo         Open the "Pharmy Backend" window for details.
    pause
    exit /b 1
)

REM --- 2) Frontend ------------------------------------------------------
call :kill_port "%FRONTEND_PORT%"
call :ensure_server "Pharmy Frontend" "%FRONTEND_PORT%" "%START_TIMEOUT%" "%FRONTEND%" "npm run dev -- --host"
if errorlevel 1 (
    echo [ERROR] Frontend did not start on port %FRONTEND_PORT%.
    echo         Open the "Pharmy Frontend" window for details.
    pause
    exit /b 1
)

REM --- 3) Open the app --------------------------------------------------
echo.
echo Opening http://localhost:%FRONTEND_PORT% in your browser ...
start "" http://localhost:%FRONTEND_PORT%

echo.
echo  Backend  : http://localhost:%BACKEND_PORT%/docs  ^(Swagger UI^)
echo  Frontend : http://localhost:%FRONTEND_PORT%
echo.
echo  Close the two service windows (or run stop.bat) to stop the app.
endlocal
exit /b 0


REM ============================================================
REM  Subroutines
REM ============================================================

REM --- check_tool <name> : verify a CLI tool is on PATH ---
:check_tool
where %~1 >nul 2>nul
if errorlevel 1 (
    echo [ERROR] %~1 is not installed or not on PATH.
    pause
    exit /b 1
)
exit /b 0

REM --- kill_port <port> : kill any process listening on the given port ---
:kill_port
for /f "tokens=5" %%p in ('
    netstat -ano ^| findstr ":%~1 " ^| findstr "LISTENING"
') do (
    taskkill /F /PID %%p >nul 2>nul
)
exit /b 0

REM --- ensure_server <title> <port> <timeout_s> <workdir> <launch_cmd> ---
REM       Starts the server, then waits until it is listening.
REM       Returns errorlevel 1 on timeout.
:ensure_server
set "ES_TITLE=%~1"
set "ES_PORT=%~2"
set "ES_TIMEOUT=%~3"
set "ES_DIR=%~4"
set "ES_CMD=%~5"

echo [start] %ES_TITLE% on port %ES_PORT% ...
start "%ES_TITLE%" /D "%ES_DIR%" cmd /k %ES_CMD%

echo [wait]  Waiting for port %ES_PORT% to accept connections ...
set /a ES_TRIES=ES_TIMEOUT
:es_loop
call :is_listening "%ES_PORT%"
if not errorlevel 1 (
    echo [ok]    %ES_TITLE% is up on port %ES_PORT%.
    exit /b 0
)
set /a ES_TRIES-=1
if !ES_TRIES! leq 0 (
    echo [fail]  %ES_TITLE% did not start within %ES_TIMEOUT%s.
    exit /b 1
)
call :sleep_1
goto es_loop

REM --- is_listening <port> : errorlevel 0 if LISTENING, 1 otherwise ---
:is_listening
netstat -ano | findstr ":%~1 " | findstr "LISTENING" >nul
exit /b %errorlevel%

REM --- sleep_1 : ~1 second delay. Uses ping (not timeout) because timeout
REM     breaks when stdin is redirected (piped), e.g. "cmd /c foo.bat | …".
:sleep_1
ping -n 2 127.0.0.1 >nul 2>nul
exit /b 0
