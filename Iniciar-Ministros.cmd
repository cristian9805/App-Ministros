@echo off
rem %~dp0 usa la carpeta del lanzador aunque Windows lo ejecute desde System32.
node "%~dp0server\scripts\launch-windows.js"
rem Mantiene visible el diagnóstico cuando el arranque falla.
if errorlevel 1 pause
