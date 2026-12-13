@echo off
rem Edge Conclave Studio: double-click to start the meeting room.
title Edge Conclave Studio
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js is not installed. Get it from https://nodejs.org and run this again. & pause & exit /b 1)
node bridge\server.mjs --open
pause
