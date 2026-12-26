@echo off
title AETHER Server
cd /d "%~dp0"

if not exist "node_modules" (
  echo [AETHER] Installing server dependencies...
  call npm install
)

if not exist "frontend\node_modules" (
  echo [AETHER] Installing frontend dependencies...
  call npm --prefix frontend install
)

if not exist "public\index.html" (
  echo [AETHER] Building frontend...
  call npm --prefix frontend run build
)

if "%PORT%"=="" set PORT=3210
if "%HTTPS_PORT%"=="" set HTTPS_PORT=3211

echo Starting AETHER Server (HTTP: %PORT%, HTTPS: %HTTPS_PORT%)...
node server.js
pause
