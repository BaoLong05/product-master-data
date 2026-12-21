@echo off
rem Like dev.cmd, but the web also opens from a phone on the same wifi: https://<IP of this PC>:5173
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\dev.ps1" -Lan
pause
