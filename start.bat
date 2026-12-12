@echo off
setlocal
title Balance Sheet
cd /d "%~dp0"

rem ---- Settings (set these before running to override) ----
if not defined PORT set "PORT=5000"
rem Listen on this computer only. Set HOST=0.0.0.0 to allow other devices on your network.
if not defined HOST set "HOST=127.0.0.1"
if not defined DATA_DIR set "DATA_DIR=%~dp0data"
set "URL=http://localhost:%PORT%"

rem ---- Node.js installed? ----
where node >nul 2>nul
if errorlevel 1 (
  echo.
  echo  Node.js is not installed or not on PATH.
  echo  Install Node.js 22.13 or newer from https://nodejs.org and run this file again.
  echo.
  start "" "https://nodejs.org/en/download"
  pause
  exit /b 1
)

rem ---- Node.js new enough? (built-in SQLite needs 22.13+) ----
node -e "const [a,b]=process.versions.node.split('.').map(Number);process.exit(a>22||(a===22&&b>=13)?0:1)"
if errorlevel 1 (
  echo.
  echo  Your Node.js version is too old. Balance Sheet needs Node.js 22.13 or newer.
  node -v
  echo  Download the latest LTS from https://nodejs.org
  echo.
  pause
  exit /b 1
)

rem ---- Install dependencies on first run ----
if not exist "node_modules\express" (
  echo.
  echo  Installing dependencies, this only happens once...
  call npm install --omit=dev --no-audit --no-fund
  if errorlevel 1 (
    echo.
    echo  Installing dependencies failed. Check your internet connection and try again.
    echo.
    pause
    exit /b 1
  )
)

rem ---- Already running? Just open the browser. ----
netstat -ano | findstr /r /c:":%PORT% .*LISTENING" >nul
if not errorlevel 1 (
  echo  Something is already running on port %PORT%. Opening %URL% ...
  start "" "%URL%"
  timeout /t 3 /nobreak >nul
  exit /b 0
)

echo.
echo  Balance Sheet
echo  ------------------------------------------
echo  Address : %URL%
echo  Data    : %DATA_DIR%\balance-sheet.db
echo  Close this window or press Ctrl+C to stop.
echo  ------------------------------------------
echo.

rem Open the browser once the server has had a moment to start.
start "" /min cmd /c "timeout /t 2 /nobreak >nul && start %URL%"

node --disable-warning=ExperimentalWarning server.js
if errorlevel 1 (
  echo.
  echo  The server stopped with an error. See the message above.
  pause
)
endlocal
