@echo off
rem Development copy on this machine only: its own database (Docker), API on https://localhost:8444
rem and the web app on http://localhost:5173. The office server (start-lan.cmd) is not touched.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\dev.ps1"
pause
