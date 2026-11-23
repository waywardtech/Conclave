@echo off
rem Conclave 2: double-click to start the meeting room.
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js is not installed. Get it from https://nodejs.org and run this again. & pause & exit /b 1)
node bridge\server.mjs --open
pause
