@echo off
rem Stop Core Work Hub: stops the hub helper on this PC, and ends it if it is stuck.
rem Double-click the Core Work Hub icon afterwards to start it again.
setlocal
set "HUB=%~dp0."
set "PY="
where python >nul 2>nul && set "PY=python"
if not defined PY where py >nul 2>nul && set "PY=py -3"
if not defined PY (echo Python 3 was not found on this PC. & pause & exit /b 1)
%PY% "%HUB%\app\hub_server.py" --folder "%HUB%" --stop
echo.
echo You can close this window. Double-click the Core Work Hub icon to start it again.
timeout /t 8 >nul
