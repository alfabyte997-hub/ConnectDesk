@echo off
title ConnectDesk Launcher
set "PATH=%ProgramFiles%\nodejs;%ProgramFiles%\PostgreSQL\17\bin;%PATH%"
cd /d "%~dp0"

echo Starting ConnectDesk backend server on http://localhost:4000 ...
start "ConnectDesk Backend (Port 4000)" cmd /k "npm.cmd run dev:server"

timeout /t 3 /nobreak >nul

echo Starting ConnectDesk web frontend on http://localhost:5173 ...
start "ConnectDesk Web (Port 5173)" cmd /k "npm.cmd run dev:web"

timeout /t 4 /nobreak >nul
start http://localhost:5173
