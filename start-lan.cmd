@echo off
rem Build and start Thu vien mau for the office network. Optional argument: the server IP.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\start-lan.ps1" -Ip "%~1"
pause
