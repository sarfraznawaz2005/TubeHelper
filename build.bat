@echo off
REM Builds the production app, unpacked. Run release\win-unpacked\TubeHelper.exe. No single-file exe, no installer.
REM Add -Clean to delete old output first:  build.bat -Clean
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0build.ps1" %*
if errorlevel 1 (
  echo.
  echo BUILD FAILED. See the error above.
  pause
  exit /b 1
)
echo.
echo Build finished. Run "%~dp0release\win-unpacked\TubeHelper.exe"
pause
