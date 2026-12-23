@echo off
setlocal
rem %~dp0 usa la carpeta del lanzador aunque Windows lo ejecute desde System32.
rem El servidor corre con permisos normales. Windows pide permiso solo para controlar Tailscale.
cd /d "%~dp0"
node "%~dp0server\scripts\launch-windows.js"
rem Mantiene visible el diagnóstico cuando el arranque falla.
if errorlevel 1 pause
