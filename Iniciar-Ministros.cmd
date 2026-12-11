@echo off
setlocal
rem %~dp0 usa la carpeta del lanzador aunque Windows lo ejecute desde System32.
if /i not "%~1"=="--elevated" (
  powershell.exe -NoProfile -Command "$identity = [Security.Principal.WindowsIdentity]::GetCurrent(); $principal = New-Object Security.Principal.WindowsPrincipal($identity); if (-not $principal.IsInRole([Security.Principal.WindowsBuiltInRole]::Administrator)) { Start-Process -FilePath '%~f0' -ArgumentList '--elevated' -Verb RunAs; exit 1 }"
  if errorlevel 1 exit /b 1
)
cd /d "%~dp0"
node "%~dp0server\scripts\launch-windows.js"
rem Mantiene visible el diagnóstico cuando el arranque falla.
if errorlevel 1 pause
