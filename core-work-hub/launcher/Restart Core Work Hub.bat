@echo off
rem Restart Core Work Hub: stops the hub helper on this PC (ends it if it is stuck), then starts it again
rem and opens the hub in Edge. Use it when the hub says "Sync problem" or stops updating.
setlocal
set "HUB=%~dp0."
where pythonw >nul 2>nul && (start "" pythonw "%HUB%\app\hub_server.py" --folder "%HUB%" --restart & exit /b 0)
where pyw >nul 2>nul && (start "" pyw -3 "%HUB%\app\hub_server.py" --folder "%HUB%" --restart & exit /b 0)
where python >nul 2>nul && (start "" /min python "%HUB%\app\hub_server.py" --folder "%HUB%" --restart & exit /b 0)
echo Python 3 was not found on this PC. Ask IT to install Python 3.8 or later, then try again.
pause
