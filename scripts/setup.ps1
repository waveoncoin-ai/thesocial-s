param([switch]$Compose)
$ErrorActionPreference = 'Stop'
$projectDirectory = Split-Path -Parent $PSScriptRoot
$python = Get-Command python -ErrorAction Stop
& $python.Source (Join-Path $PSScriptRoot 'init_env.py')
if ($LASTEXITCODE) { exit $LASTEXITCODE }
if ($Compose) {
    Push-Location -LiteralPath $projectDirectory
    try { docker compose --env-file backend/.env up --build -d; if ($LASTEXITCODE) { exit $LASTEXITCODE } }
    finally { Pop-Location }
    return
}
$backendDirectory = Join-Path $projectDirectory 'backend'
$venvPython = Join-Path $backendDirectory '.venv\Scripts\python.exe'
if (!(Test-Path -LiteralPath $venvPython)) {
    & $python.Source -m venv (Join-Path $backendDirectory '.venv')
    if ($LASTEXITCODE) { exit $LASTEXITCODE }
}
& $venvPython -m pip install -r (Join-Path $backendDirectory 'requirements-dev.txt')
if ($LASTEXITCODE) { exit $LASTEXITCODE }
Push-Location -LiteralPath (Join-Path $projectDirectory 'frontend')
try { npm.cmd ci; if ($LASTEXITCODE) { exit $LASTEXITCODE } }
finally { Pop-Location }
