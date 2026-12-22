param(
    [string]$DataDir = "infra\data",
    [switch]$SkipBuild,
    [switch]$DryRunOnly
)

$ErrorActionPreference = "Stop"

# 1. Move to repo root, refuse production, verify tools, prepare .env and .venv.
$RepoRoot = Split-Path -Parent $PSScriptRoot
Set-Location $RepoRoot

if ($env:APP_ENV -and $env:APP_ENV.Trim().ToLower() -eq "production") {
    throw "Refusing to run dev-import-all.ps1 when shell APP_ENV=production."
}

if (-not (Test-Path ".env")) {
    if (-not (Test-Path ".env.example")) {
        throw "Missing .env.example in repository root."
    }
    Copy-Item ".env.example" ".env"
    Write-Host "[batch] Created .env from .env.example"
}

$envLines = Get-Content ".env"
foreach ($line in $envLines) {
    if ($line -match '^\s*APP_ENV\s*=\s*(.+?)\s*$') {
        $val = $Matches[1].Trim('"').Trim("'").ToLower()
        if ($val -eq "production") {
            throw "Refusing to run dev-import-all.ps1 when .env has APP_ENV=production."
        }
    }
}

foreach ($tool in @("docker", "python", "npm")) {
    if (-not (Get-Command $tool -ErrorAction SilentlyContinue)) {
        throw "Required tool '$tool' was not found on PATH."
    }
}

if (-not (Test-Path ".venv\Scripts\python.exe")) {
    Write-Host "[batch] Creating Python virtual environment in .venv..."
    python -m venv .venv
    if ($LASTEXITCODE -ne 0) { throw "Failed to create .venv (exit $LASTEXITCODE)." }
}

$VenvPython = Join-Path $RepoRoot ".venv\Scripts\python.exe"
& $VenvPython -m pip install -r "backend\requirements-dev.txt"
if ($LASTEXITCODE -ne 0) { throw "pip install failed (exit $LASTEXITCODE)." }

$OwnerPassword = "DevOwner#2026"
$env:AWS_ACCESS_KEY_ID = "local"
$env:AWS_SECRET_ACCESS_KEY = "local"
$env:AWS_DEFAULT_REGION = "ap-south-1"
$env:APP_ENV = "development"
$env:OWNER_PASSWORD = $OwnerPassword

# 2. Discover all *.dev.json files under $DataDir sorted by folder name.
if (-not (Test-Path $DataDir -PathType Container)) {
    throw "Data directory not found: $DataDir"
}

$menuFiles = @(
    Get-ChildItem -Path $DataDir -Recurse -Filter "*.dev.json" -File |
        Sort-Object { $_.Directory.Name }, { $_.Name }
)
if ($menuFiles.Count -eq 0) {
    throw "No *.dev.json files found under $DataDir"
}
Write-Host "[batch] Discovered $($menuFiles.Count) dev menu file(s)."

# 3. Dry-run validate EVERY file before starting Docker.
foreach ($file in $menuFiles) {
    $imgDir = Join-Path $file.Directory.FullName "images"
    $dryArgs = @("infra\import_restaurant.py", "--dry-run", "--input", $file.FullName)
    if (Test-Path $imgDir -PathType Container) {
        $dryArgs += @("--images-dir", $imgDir)
    }
    Write-Host "[dry-run] $($file.Directory.Name)\$($file.Name)"
    & $VenvPython @dryArgs
    if ($LASTEXITCODE -ne 0) {
        throw "Dry-run failed for $($file.FullName) (exit $LASTEXITCODE)."
    }
}

if ($DryRunOnly) {
    Write-Host "[batch] All $($menuFiles.Count) dry-run check(s) passed. Exiting (-DryRunOnly)."
    exit 0
}

# 4. Start Docker Compose stack ONCE, wait for /api/health, and create tables ONCE.
Write-Host "[batch] Starting Docker Compose stack (--profile local)..."
docker compose --env-file .env -f infra/docker-compose.yml --profile local up -d --build
if ($LASTEXITCODE -ne 0) { throw "docker compose up failed (exit $LASTEXITCODE)." }

Write-Host "[batch] Waiting for http://localhost/api/health (up to 90s)..."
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

Write-Host "[batch] Creating DynamoDB Local tables..."
& $VenvPython "infra\create_tables.py" "--endpoint-url" "http://127.0.0.1:8000"
if ($LASTEXITCODE -ne 0) { throw "create_tables.py failed (exit $LASTEXITCODE)." }

# 5. Register fake dev owners and import each restaurant idempotently over HTTP.
$fixedOwners = @{
    "vaibhav-grand" = @{ Email = "vaibhav.owner@example.com"; Phone = "+910000000001" }
    "maa-aathidyam" = @{ Email = "maa.owner@example.com";     Phone = "+910000000002" }
}
$nextPhoneIndex = 3

foreach ($file in $menuFiles) {
    $slug = $file.Directory.Name
    if ($fixedOwners.ContainsKey($slug)) {
        $ownerEmail = $fixedOwners[$slug].Email
        $ownerPhone = $fixedOwners[$slug].Phone
    } else {
        $ownerEmail = "$slug.owner@example.com"
        $ownerPhone = "+91" + ("{0:D10}" -f $nextPhoneIndex)
        $nextPhoneIndex += 1
    }

    $jsonData = Get-Content -Path $file.FullName -Raw -Encoding UTF8 | ConvertFrom-Json
    $ownerName = "$($jsonData.restaurant.name) (dev)"

    $registerBody = @{
        full_name = $ownerName
        email     = $ownerEmail
        phone     = $ownerPhone
        password  = $OwnerPassword
        role      = "RESTAURANT"
    } | ConvertTo-Json

    Write-Host "[owner] Ensuring '$ownerEmail' ($ownerPhone)..."
    try {
        $null = Invoke-RestMethod `
            -Uri "http://localhost/api/v1/auth/register" `
            -Method Post `
            -ContentType "application/json" `
            -Body $registerBody `
            -TimeoutSec 15
        Write-Host "[owner] Registered '$ownerEmail'."
    } catch {
        $statusCode = $null
        if ($_.Exception.Response -and $_.Exception.Response.StatusCode) {
            $statusCode = [int]$_.Exception.Response.StatusCode
        }
        if ($statusCode -eq 409) {
            Write-Host "[owner] '$ownerEmail' already exists (HTTP 409); continuing."
        } else {
            throw "Failed to register '$ownerEmail' (HTTP $statusCode): $($_.Exception.Message)"
        }
    }

    $importArgs = @(
        "infra\import_restaurant.py",
        "--base-url", "http://localhost/api/v1",
        "--email", $ownerEmail,
        "--password-env", "OWNER_PASSWORD",
        "--input", $file.FullName
    )
    $imgDir = Join-Path $file.Directory.FullName "images"
    if (Test-Path $imgDir -PathType Container) {
        $importArgs += @("--images-dir", $imgDir, "--local-images")
    }

    Write-Host "[import] Importing '$slug'..."
    & $VenvPython @importArgs
    if ($LASTEXITCODE -ne 0) {
        throw "Import failed for '$slug' (exit $LASTEXITCODE)."
    }
}

# 6. Install frontend deps if missing and build unless -SkipBuild.
if (-not (Test-Path "frontend\node_modules")) {
    Write-Host "[batch] Installing frontend dependencies..."
    npm --prefix frontend install
    if ($LASTEXITCODE -ne 0) { throw "npm install failed (exit $LASTEXITCODE)." }
}

if (-not $SkipBuild) {
    Write-Host "[batch] Building frontend..."
    npm --prefix frontend run build
    if ($LASTEXITCODE -ne 0) { throw "Frontend build failed (exit $LASTEXITCODE)." }
}

# 7. Print summary of restaurants listed by the API.
$listing = Invoke-RestMethod -Uri "http://localhost/api/v1/restaurants?limit=50" -Method Get -TimeoutSec 10
$items = @()
if ($listing -and $listing.items) {
    $items = @($listing.items)
}

Write-Host ""
Write-Host "[done] API lists $($items.Count) restaurant(s):"
foreach ($r in $items) {
    Write-Host "  - $($r.name) ($($r.restaurant_id))"
}
Write-Host ""
Write-Host "[WARN] All imported dev owners (*@example.com / DevOwner#2026) are FAKE DEV-ONLY accounts. Never use them or dev_only menu files in production."
