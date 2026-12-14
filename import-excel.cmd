@echo off
rem Import the old Excel DATA sheet. Optional argument: path to the .xlsx file.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\import-excel.ps1" -Workbook "%~1"
pause
