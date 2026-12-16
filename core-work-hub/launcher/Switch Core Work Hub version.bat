@echo off
rem Lists the versions kept in versions\, checks the one you pick against its checksums and makes it live.
rem Also how to roll back: pick the earlier one. Managers only (only they can change index.html and app\).
setlocal
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0app\Update-Hub.ps1" -HubFolder "%~dp0."
pause
