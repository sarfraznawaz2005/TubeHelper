# Builds the production Windows app, unpacked (no single-file exe, no installer).
# Run it from: release\win-unpacked\TubeHelper.exe
# Usage:  .\build.ps1            (or double-click build.bat)
#         .\build.ps1 -Clean     (delete old build output first)
param([switch]$Clean)

$ErrorActionPreference = "Stop"
Set-Location -Path $PSScriptRoot

function Step($text) { Write-Host "`n==> $text" -ForegroundColor Cyan }
function Run($exe, [string[]]$argv) {
  & $exe @argv
  if ($LASTEXITCODE -ne 0) { throw "Failed: $exe $($argv -join ' ') (exit code $LASTEXITCODE)" }
}

Step "Checking Node.js"
if (-not (Get-Command node -ErrorAction SilentlyContinue)) { throw "Node.js is not installed. Get it from https://nodejs.org (version 22 or newer)." }
$nodeMajor = [int]((node -v).TrimStart("v").Split(".")[0])
if ($nodeMajor -lt 22) { throw "Node.js 22 or newer is needed. You have $(node -v)." }
Write-Host "Node $(node -v), npm $(npm -v)"

if ($Clean) {
  Step "Deleting old output (dist, release)"
  foreach ($d in @("dist", "release")) { if (Test-Path $d) { Remove-Item -Recurse -Force $d } }
}

if (-not (Test-Path "node_modules")) {
  Step "Installing packages (npm ci)"
  Run "npm" @("ci")
}

if (-not (Test-Path "node_modules\electron\dist\electron.exe")) {
  Step "Downloading Electron"
  Run "node" @("node_modules\electron\install.js")
}

Step "Type check"
Run "npm" @("run", "typecheck")

Step "Build app code"
Run "npm" @("run", "build")

Step "Package unpacked app"
Run "npx" @("electron-builder", "--win", "--dir", "--publish", "never")

Step "Done"
$exe = Get-ChildItem "release\win-unpacked" -Filter "*.exe" | Select-Object -First 1
if (-not $exe) { throw "No exe found in release\win-unpacked." }
Write-Host ("  Run: {0}" -f $exe.FullName) -ForegroundColor Green
