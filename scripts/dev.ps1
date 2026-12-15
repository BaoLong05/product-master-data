<#
.SYNOPSIS
  Start the development copy: its own PostgreSQL container, the API and the Vite dev server.

.DESCRIPTION
  For a development checkout only. Everything is separate from the office server:
    database  : Docker project from .env (COMPOSE_PROJECT_NAME, e.g. pmd-dev), port 15433
    API       : https://localhost:8444 (only this machine)
    web       : http://localhost:5173 (Vite, hot reload; /api goes to the API above)
    photos    : .local\photos in this checkout
  With the server's .env (no COMPOSE_PROJECT_NAME), it shares the server's database and photo folder
  instead (real data; the server's container is never started or changed from here).
  The API and Vite each open in their own window; close a window to stop it.
#>
$ErrorActionPreference = "Stop"
function Step($text) { Write-Host ""; Write-Host "==> $text" -ForegroundColor Cyan }
function Fail($text) { Write-Host ""; Write-Host "LOI: $text" -ForegroundColor Red; exit 1 }
function NewSecret([int] $length) {
    $chars = "ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz23456789".ToCharArray()
    $bytes = New-Object byte[] $length
    [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
    -join ($bytes | ForEach-Object { $chars[$_ % $chars.Length] })
}

$repo = Split-Path -Parent $PSScriptRoot
Set-Location $repo

Step "Kiem tra .env cua ban phat trien"
if (-not (Test-Path ".env")) {
    $content = (Get-Content ".env.dev.example") -replace "REPLACE_WITH_A_LONG_RANDOM_LOCAL_PASSWORD", (NewSecret 24)
    Set-Content -Path ".env" -Value $content -Encoding ASCII
    Write-Host "Da tao .env tu .env.dev.example (mat khau ngau nhien)."
}
$envValues = @{}
Get-Content ".env" | Where-Object { $_ -match "^\s*[A-Z_]+=" } | ForEach-Object {
    $name, $value = $_ -split "=", 2
    $envValues[$name.Trim()] = $value.Trim()
}
$project = $envValues["COMPOSE_PROJECT_NAME"]
# Shared: this .env is the server's (no project name of its own). The development API then works on
# the server's database and photo folder: what you change here is real data.
$shared = (-not $project) -or $project -eq "product-master-data"
$pgPort = if ($envValues["POSTGRES_PORT"]) { $envValues["POSTGRES_PORT"] } else { "15432" }
# The server always uses product_master_data_v2 (see start-lan.ps1), whatever POSTGRES_DB says:
# on a machine that ran version 1, POSTGRES_DB still names the old database.
$database = if ($shared) { "product_master_data_v2" } else { $envValues["POSTGRES_DB"] }
$connection = "Host=127.0.0.1;Port=$pgPort;Database=$database;Username=$($envValues['POSTGRES_USER']);Password=$($envValues['POSTGRES_PASSWORD'])"

if ($shared) {
    Step "Dung chung database cua server"
    Write-Host "CHU Y: ban dev dang dung DATABASE THAT va thu muc anh cua server. Moi thay doi la du lieu that." -ForegroundColor Yellow
    # Never start or change the server's container from here; it must already be running.
    $running = docker inspect -f "{{.State.Running}}" product-master-data-postgres 2>$null
    if ($running -ne "true") { Fail "Database cua server chua chay. Chay start-lan.cmd o thu muc server truoc." }
    $env:Photos__Root = "C:\ProductMasterData\photos"
    $env:Photos__ImportRoot = "C:\ProductMasterData\drive-export"
} else {
    if ($pgPort -eq "15432") { Fail "POSTGRES_PORT 15432 la cong cua server. Dung cong khac (vd 15433)." }
    Step "Database rieng ($project)"
    docker compose up -d --wait postgres
    if ($LASTEXITCODE -ne 0) { Fail "Khong bat duoc PostgreSQL (Docker Desktop da mo chua?)." }
}

Step "Build"
if (-not (Test-Path "node_modules")) { bun install; if ($LASTEXITCODE -ne 0) { Fail "bun install loi." } }
dotnet build src/ProductMasterData.Api -v quiet -nologo
if ($LASTEXITCODE -ne 0) { Fail "dotnet build loi." }
dotnet dev-certs https | Out-Null

# Settings for every dotnet process started from here (they inherit this environment).
$env:ASPNETCORE_ENVIRONMENT = "Development"
$env:ConnectionStrings__Postgres = $connection
$env:Kestrel__Endpoints__Https__Url = "https://localhost:8444"
foreach ($model in @((Join-Path $repo "models\dino_vits16.onnx"), "C:\ProductMasterData\models\dino_vits16.onnx")) {
    if (Test-Path $model) { $env:ImageSearch__ModelPath = $model; break }
}

if ($shared) {
    Write-Host "Dang nhap bang tai khoan cua server: C:\ProductMasterData\TAI-KHOAN-DUNG-THU.txt" -ForegroundColor Yellow
} else {
Step "Tai khoan ban phat trien"
$accountsFile = Join-Path $repo ".local\TAI-KHOAN-DEV.txt"
New-Item -ItemType Directory -Force -Path (Join-Path $repo ".local") | Out-Null
$created = @()
foreach ($account in @(
        @{ Name = "admin"; Display = "Quan tri (dev)"; Role = "admin" },
        @{ Name = "nhanvien"; Display = "Nhan vien (dev)"; Role = "staff" })) {
    $password = NewSecret 12
    $env:PMD_NEW_PASSWORD = $password
    dotnet run --no-build --no-launch-profile --project src/ProductMasterData.Api -- create-user $account.Name $account.Display $account.Role 2>$null | Out-Null
    if ($LASTEXITCODE -eq 0) { $created += "$($account.Name) / $password" }
}
Remove-Item Env:PMD_NEW_PASSWORD -ErrorAction SilentlyContinue
if ($created.Count -gt 0) {
    Set-Content -Path $accountsFile -Value (@("Ban phat trien - http://localhost:5173", "") + $created) -Encoding UTF8
    Write-Host "Tai khoan moi: xem $accountsFile" -ForegroundColor Yellow
} else {
    Write-Host "Tai khoan da co san (xem $accountsFile)."
}
}

Step "Chay API (https://localhost:8444) va web (http://localhost:5173)"
Start-Process powershell -WorkingDirectory $repo -ArgumentList "-NoExit", "-Command", "`$Host.UI.RawUI.WindowTitle = 'DEV API 8444'; dotnet run --no-build --no-launch-profile --project src/ProductMasterData.Api"
$env:VITE_API_TARGET = "https://localhost:8444"
Start-Process powershell -WorkingDirectory $repo -ArgumentList "-NoExit", "-Command", "`$Host.UI.RawUI.WindowTitle = 'DEV WEB 5173'; bun run dev:web"
Write-Host ""
$login = if ($shared) { "C:\ProductMasterData\TAI-KHOAN-DUNG-THU.txt" } else { $accountsFile }
Write-Host "XONG. Mo http://localhost:5173 (tai khoan: $login)." -ForegroundColor Green
Write-Host "Dung: dong 2 cua so 'DEV API 8444' va 'DEV WEB 5173'. Database dev: bun run db:down (chi anh huong ban dev)."
