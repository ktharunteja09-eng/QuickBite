param(
    [string]$MenuFile = "infra\data\vaibhav-grand\vaibhav-grand.dev.json",
    [string]$ImagesDir = "infra\data\vaibhav-grand\images",
    [string]$OwnerEmail = "vaibhav.owner@example.com",
    [string]$OwnerPhone = "+910000000001",
    [string]$OwnerName = "Vaibhav Grand (dev)",
    [string]$OwnerPassword = "DevOwner#2026",
    [switch]$DryRunOnly,
    [switch]$SkipBuild
)

$ErrorActionPreference = "Stop"

# 1. Move to repo root, verify tools, prepare .env, and refuse production.
$RepoRoot = Split-Path -Parent $PSScriptRoot
Set-Location $RepoRoot

foreach ($tool in @("docker", "python", "npm")) {
    if (-not (Get-Command $tool -ErrorAction SilentlyContinue)) {
        throw "Required tool '$tool' was not found on PATH."
    }
}

if (-not (Test-Path ".env")) {
    if (-not (Test-Path ".env.example")) {
        throw "Missing .env.example in repository root."
    }
    Copy-Item ".env.example" ".env"
    Write-Host "[setup] Created .env from .env.example"
}

if ($env:APP_ENV -and $env:APP_ENV.Trim().ToLower() -eq "production") {
    throw "Refusing to run dev-setup.ps1 when shell APP_ENV=production."
}

$envLines = Get-Content ".env"
foreach ($line in $envLines) {
    if ($line -match '^\s*APP_ENV\s*=\s*(.+?)\s*$') {
        $val = $Matches[1].Trim('"').Trim("'").ToLower()
        if ($val -eq "production") {
            throw "Refusing to run dev-setup.ps1 when .env has APP_ENV=production."
        }
    }
}

# 2. Create .venv and install backend dev dependencies; set session-only dummy AWS env.
if (-not (Test-Path ".venv\Scripts\python.exe")) {
    Write-Host "[setup] Creating Python virtual environment in .venv..."
    python -m venv .venv
    if ($LASTEXITCODE -ne 0) { throw "Failed to create .venv (exit $LASTEXITCODE)." }
}

$VenvPython = Join-Path $RepoRoot ".venv\Scripts\python.exe"
& $VenvPython -m pip install -r "backend\requirements-dev.txt"
if ($LASTEXITCODE -ne 0) { throw "pip install failed (exit $LASTEXITCODE)." }

$env:AWS_ACCESS_KEY_ID = "local"
$env:AWS_SECRET_ACCESS_KEY = "local"
$env:AWS_DEFAULT_REGION = "ap-south-1"
$env:APP_ENV = "development"
$env:OWNER_PASSWORD = $OwnerPassword

# 3. Run dry-run validation before starting Docker.
$dryRunArgs = @("infra\import_restaurant.py", "--dry-run", "--input", $MenuFile)
if (Test-Path $ImagesDir -PathType Container) {
    $dryRunArgs += @("--images-dir", $ImagesDir)
}
Write-Host "[setup] Running importer dry-run validation..."
& $VenvPython @dryRunArgs
if ($LASTEXITCODE -ne 0) { throw "Importer dry-run failed (exit $LASTEXITCODE)." }

if ($DryRunOnly) {
    Write-Host "[setup] Dry-run succeeded. Exiting because -DryRunOnly was set."
    exit 0
}

# 4. Start local Docker Compose stack and poll /api/health up to 90s.
Write-Host "[setup] Starting Docker Compose stack (--profile local)..."
docker compose --env-file .env -f infra/docker-compose.yml --profile local up -d --build
if ($LASTEXITCODE -ne 0) { throw "docker compose up failed (exit $LASTEXITCODE)." }

Write-Host "[setup] Waiting for http://localhost/api/health (up to 90s)..."
$healthy = $false
$deadline = (Get-Date).AddSeconds(90)
while ((Get-Date) -lt $deadline) {
    try {
        $resp = Invoke-RestMethod -Uri "http://localhost/api/health" -Method Get -TimeoutSec 3
        if ($resp.status -eq "ok") {
            $healthy = $true
            break
        }
    } catch {
        Start-Sleep -Seconds 2
    }
}
if (-not $healthy) {
    throw "Backend did not become healthy at http://localhost/api/health within 90 seconds."
}
Write-Host "[setup] Backend is healthy."

# 5. Provision DynamoDB Local tables.
Write-Host "[setup] Creating DynamoDB Local tables..."
& $VenvPython "infra\create_tables.py" "--endpoint-url" "http://127.0.0.1:8000"
if ($LASTEXITCODE -ne 0) { throw "create_tables.py failed (exit $LASTEXITCODE)." }

# 6. Register fake dev owner (409 = already exists).
Write-Host "[setup] Registering fake dev owner '$OwnerEmail'..."
$registerBody = @{
    full_name = $OwnerName
    email     = $OwnerEmail
    phone     = $OwnerPhone
    password  = $OwnerPassword
    role      = "RESTAURANT"
} | ConvertTo-Json

try {
    $null = Invoke-RestMethod `
        -Uri "http://localhost/api/v1/auth/register" `
        -Method Post `
        -ContentType "application/json" `
        -Body $registerBody `
        -TimeoutSec 15
    Write-Host "[setup] Registered dev owner '$OwnerEmail'."
} catch {
    $statusCode = $null
    if ($_.Exception.Response -and $_.Exception.Response.StatusCode) {
        $statusCode = [int]$_.Exception.Response.StatusCode
    }
    if ($statusCode -eq 409) {
        Write-Host "[setup] Dev owner '$OwnerEmail' already exists (HTTP 409); continuing."
    } else {
        throw "Failed to register dev owner (HTTP $statusCode): $($_.Exception.Message)"
    }
}

# 7. Import restaurant & menu over HTTP (idempotent).
$importArgs = @(
    "infra\import_restaurant.py",
    "--base-url", "http://localhost/api/v1",
    "--email", $OwnerEmail,
    "--password-env", "OWNER_PASSWORD",
    "--input", $MenuFile
)
if (Test-Path $ImagesDir -PathType Container) {
    $importArgs += @("--images-dir", $ImagesDir, "--local-images")
}
Write-Host "[setup] Importing restaurant via HTTP API..."
& $VenvPython @importArgs
if ($LASTEXITCODE -ne 0) { throw "Restaurant import failed (exit $LASTEXITCODE)." }

# 8. Install frontend dependencies if missing and build dist/ unless -SkipBuild.
if (-not (Test-Path "frontend\node_modules")) {
    Write-Host "[setup] Installing frontend dependencies..."
    npm --prefix frontend install
    if ($LASTEXITCODE -ne 0) { throw "npm install failed (exit $LASTEXITCODE)." }
}

if (-not $SkipBuild) {
    Write-Host "[setup] Building frontend..."
    npm --prefix frontend run build
    if ($LASTEXITCODE -ne 0) { throw "Frontend build failed (exit $LASTEXITCODE)." }
}

# 9. Verify API restaurant count, open browser, and print dev-only reminder.
$listing = Invoke-RestMethod -Uri "http://localhost/api/v1/restaurants?limit=50" -Method Get -TimeoutSec 10
$count = 0
if ($listing -and $listing.items) {
    $count = $listing.items.Count
}
Write-Host ""
Write-Host "[done] API currently lists $count restaurant(s) at http://localhost/api/v1/restaurants"
Write-Host "[done] Opening http://localhost ..."
Write-Host "[WARN] Dev owner '$OwnerEmail' is a FAKE DEV-ONLY account. Never use these credentials or dev_only menu files in production."
Start-Process "http://localhost"
