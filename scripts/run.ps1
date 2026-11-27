<#
 Windows helper (PowerShell). Run from the project root:   .\scripts\run.ps1 -Mode smoke
   -Mode smoke : 1 user per group, 30 s polling phase  (quick validation against the real environment)
   -Mode mock  : same as smoke but against the local mock server (starts it automatically, needs Node.js)
   -Mode full  : the complete JMeter workload (320 users, ~35 minutes)
 Extra k6 arguments can be appended, e.g.   .\scripts\run.ps1 -Mode full -ExtraArgs '-e','ENV=qa','--out','json=reports/results.json'
#>
param(
  [ValidateSet('smoke','mock','full')][string]$Mode = 'smoke',
  [string[]]$ExtraArgs = @()
)
$ErrorActionPreference = 'Stop'
Set-Location (Join-Path $PSScriptRoot '..')
if (-not (Get-Command k6 -ErrorAction SilentlyContinue)) { throw 'k6 is not installed. See README -> Installing k6 on Windows.' }
New-Item -ItemType Directory -Force -Path reports | Out-Null

switch ($Mode) {
  'smoke' { k6 run -e SMOKE=true @ExtraArgs main.js }
  'full'  { k6 run @ExtraArgs main.js }
  'mock'  {
    $p = Start-Process node -ArgumentList 'tools/mock-server.js' -PassThru -WindowStyle Hidden
    try { Start-Sleep -Seconds 1; k6 run -e BASE_URL=http://localhost:8080 -e SMOKE=true -e SCENARIO_TIME_SECONDS=25 @ExtraArgs main.js }
    finally { Stop-Process -Id $p.Id -Force }
  }
}
