@echo off
REM Runs the dev version: no production build, live reload for the screens.
cd /d "%~dp0"
where node >nul 2>nul || (echo Node.js is not installed. Get it from https://nodejs.org & pause & exit /b 1)
if not exist node_modules (
  echo Installing packages...
  call npm ci || (pause & exit /b 1)
)
if not exist node_modules\electron\dist\electron.exe (
  echo Downloading Electron...
  node node_modules\electron\install.js || (pause & exit /b 1)
)
call npm run dev
