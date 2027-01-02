@echo off
rem MayAIStudio (student): runs start-windows.ps1 next to this file.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0start-windows.ps1"
if errorlevel 1 pause
