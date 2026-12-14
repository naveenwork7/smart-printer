@echo off
REM Edit these four lines once, then double-click this file to start printing.
set SERVER_URL=https://YOUR-SERVICE.onrender.com
set AGENT_KEY=paste-the-key-from-render
set BRANCH=MAIN
set PRINTER=
cd /d %~dp0
if not exist node_modules call npm install
node agent.js
pause
