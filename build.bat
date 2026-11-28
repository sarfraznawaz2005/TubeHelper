@echo off
REM Builds the production app: one portable exe in the "release" folder. No installer.
REM Add -Clean to delete old output first:  build.bat -Clean
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0build.ps1" %*
if errorlevel 1 (
  echo.
  echo BUILD FAILED. See the error above.
  pause
  exit /b 1
)
echo.
echo Build finished. Files are in "%~dp0release"
pause
