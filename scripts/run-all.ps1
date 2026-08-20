# Runs all enabled sources once, then exits. Point Windows Task Scheduler at this file:
#
#   Program/script:  powershell.exe
#   Arguments:       -NoProfile -ExecutionPolicy Bypass -File "C:\Users\DanielWalzak\netsuite-data\scripts\run-all.ps1"
#
# Requires a valid saved session (npm run login) and, for unattended re-login,
# NETSUITE_PASSWORD set in .env.

$ErrorActionPreference = 'Stop'
Set-Location -Path (Split-Path $PSScriptRoot -Parent)

$logDir = Join-Path (Get-Location) 'data'
New-Item -ItemType Directory -Force -Path $logDir | Out-Null
$log = Join-Path $logDir 'scheduled-run.log'

"$(Get-Date -Format o)  starting run-all" | Out-File -FilePath $log -Append
npm run run-all *>> $log
"$(Get-Date -Format o)  finished (exit $LASTEXITCODE)" | Out-File -FilePath $log -Append
