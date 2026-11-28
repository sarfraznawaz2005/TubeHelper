# Builds the production Windows app: one portable .exe in the "release" folder (no installer)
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

Step "Package portable exe"
Run "npx" @("electron-builder", "--win", "--publish", "never")

Step "Done"
Get-ChildItem "release" -Filter "TubeHelper-*.exe" | ForEach-Object {
  Write-Host ("  {0}  ({1:N1} MB)" -f $_.FullName, ($_.Length / 1MB)) -ForegroundColor Green
}
