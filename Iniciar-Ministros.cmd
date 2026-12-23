@echo off
rem Abre Ministros sin ventana. Si ya estaba abierto, lo reinicia con los últimos cambios.
rem Para cerrarlo: Iniciar-Ministros.cmd detener
start "" wscript.exe "%~dp0server\scripts\start-hidden.vbs" %*
