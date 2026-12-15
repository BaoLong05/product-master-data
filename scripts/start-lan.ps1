<#
.SYNOPSIS
  Build and start the app on this Windows PC so phones and computers on the LAN can use it.

.DESCRIPTION
  Safe to run again: each step is skipped when already done.
   1. Checks docker, bun, dotnet.
   2. Starts PostgreSQL (docker compose) and creates the product_master_data_v2 database.
   3. Builds the frontend + API and copies them to C:\ProductMasterData\server.
   4. Creates a private certificate authority and an HTTPS certificate for this PC's IP.
   5. Downloads the photo-search model once, writes appsettings.Production.json (connection string, photo folders, model, HTTPS).
   6. Opens TCP port 8443 in Windows Firewall (asks for administrator permission once).
   7. Creates the trial accounts "admin" and "nhanvien" with random passwords, saved in
      C:\ProductMasterData\TAI-KHOAN-DUNG-THU.txt (whenever they are missing).
   8. Starts the server in its own window and waits until it answers.

.EXAMPLE
  scripts\start-lan.cmd 172.16.11.181
#>
param(
    [string] $Ip = "",
    [int] $Port = 8443,
    [string] $InstallRoot = "C:\ProductMasterData"
)

# Native tools (docker, bun, dotnet) report progress on stderr; check $LASTEXITCODE instead of stopping on it.
$ErrorActionPreference = "Continue"
$repo = Split-Path -Parent $PSScriptRoot
Set-Location $repo
$database = "product_master_data_v2"

function Step($text) { Write-Host ""; Write-Host "==> $text" -ForegroundColor Cyan }
function Fail($text) { Write-Host ""; Write-Host "LOI: $text" -ForegroundColor Red; exit 1 }
function NewSecret([int] $length) {
    $chars = "abcdefghijkmnpqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789"
    $bytes = New-Object byte[] $length
    [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
    -join ($bytes | ForEach-Object { $chars[$_ % $chars.Length] })
}

if (-not $Ip) {
    # The IPv4 address of the network adapter that has the default gateway (the office LAN/wifi).
    $Ip = @((Get-NetIPConfiguration | Where-Object { $_.IPv4DefaultGateway -and $_.NetAdapter.Status -eq "Up" } |
        Select-Object -First 1).IPv4Address.IPAddress)[0]
    if (-not $Ip) { Fail "Khong tu tim duoc IP. Chay: scripts\start-lan.cmd <IP>" }
}
Write-Host "IP may server: $Ip"

Step "Kiem tra cong cu"
foreach ($tool in "docker", "bun", "dotnet") {
    if (-not (Get-Command $tool -ErrorAction SilentlyContinue)) { Fail "Chua cai $tool." }
}
docker info *> $null
if ($LASTEXITCODE -ne 0) { Fail "Docker Desktop chua chay. Mo Docker Desktop roi chay lai script." }

Step "Doc file .env"
if (-not (Test-Path ".env")) { Fail "Khong co file .env (copy .env.example thanh .env va dat POSTGRES_PASSWORD)." }
$envValues = @{}
Get-Content ".env" | Where-Object { $_ -match "^\s*[A-Z_]+=" } | ForEach-Object {
    $name, $value = $_ -split "=", 2
    $envValues[$name.Trim()] = $value.Trim()
}
$pgUser = $envValues["POSTGRES_USER"]
$pgPassword = $envValues["POSTGRES_PASSWORD"]
$pgPort = if ($envValues["POSTGRES_PORT"]) { $envValues["POSTGRES_PORT"] } else { "15432" }
if (-not $pgUser -or -not $pgPassword) { Fail "File .env thieu POSTGRES_USER hoac POSTGRES_PASSWORD." }

Step "Khoi dong PostgreSQL"
docker compose up -d postgres
if ($LASTEXITCODE -ne 0) { Fail "Khong khoi dong duoc PostgreSQL." }
$ready = $false
for ($i = 0; $i -lt 60; $i++) {
    docker compose exec -T postgres pg_isready -U $pgUser *> $null
    if ($LASTEXITCODE -eq 0) { $ready = $true; break }
    Start-Sleep -Seconds 2
}
if (-not $ready) { Fail "PostgreSQL chua san sang sau 2 phut." }
$exists = docker compose exec -T postgres psql -U $pgUser -d postgres -tAc "select 1 from pg_database where datname = '$database'"
if ("$exists".Trim() -ne "1") {
    docker compose exec -T postgres createdb -U $pgUser $database
    if ($LASTEXITCODE -ne 0) { Fail "Khong tao duoc database $database." }
    Write-Host "Da tao database $database"
}

Step "Build frontend + API"
bun install
if ($LASTEXITCODE -ne 0) { Fail "bun install loi." }
bun run build:web
if ($LASTEXITCODE -ne 0) { Fail "Build frontend loi." }
dotnet publish src/ProductMasterData.Api -c Release -o publish/server
if ($LASTEXITCODE -ne 0) { Fail "dotnet publish loi." }

$serverDir = Join-Path $InstallRoot "server"
$certDir = Join-Path $InstallRoot "cert"
New-Item -ItemType Directory -Force -Path $serverDir, $certDir -ErrorAction Stop | Out-Null
# Only the installed server: a development API (dev.cmd) on this machine keeps running.
Get-Process -Name "ProductMasterData.Api" -ErrorAction SilentlyContinue | Where-Object { $_.Path -like "$serverDir\*" } | Stop-Process -Force
Start-Sleep -Seconds 1
robocopy (Join-Path $repo "publish\server") $serverDir /MIR /XF appsettings.Production.json /NFL /NDL /NJH /NJS /NP | Out-Null
if ($LASTEXITCODE -ge 8) { Fail "Khong chep duoc chuong trinh vao $serverDir." }

Step "Chung chi HTTPS cho $Ip"
# The certificates live in the current user's Windows certificate store; Kestrel loads the
# server certificate from there (no key file on disk).
$caPath = Join-Path $certDir "ThuVienMau-CA.cer"
$ca = Get-ChildItem Cert:\CurrentUser\My | Where-Object { $_.Subject -eq "CN=Thu vien mau Local CA" -and $_.HasPrivateKey } | Select-Object -First 1
if (-not $ca) {
    $ca = New-SelfSignedCertificate -Subject "CN=Thu vien mau Local CA" -CertStoreLocation Cert:\CurrentUser\My `
        -KeyUsage CertSign, CRLSign, DigitalSignature -KeyUsageProperty Sign -KeyExportPolicy Exportable `
        -KeyAlgorithm RSA -KeyLength 2048 -HashAlgorithm SHA256 -NotAfter (Get-Date).AddYears(10) `
        -TextExtension @("2.5.29.19={critical}{text}ca=1&pathlength=0") -ErrorAction Stop
}
if (-not (Test-Path $caPath)) { Export-Certificate -Cert $ca -FilePath $caPath -Type CERT -ErrorAction Stop | Out-Null }
$leaf = Get-ChildItem Cert:\CurrentUser\My | Where-Object {
    $_.Subject -eq "CN=$Ip" -and $_.Issuer -eq $ca.Subject -and $_.HasPrivateKey -and $_.NotAfter -gt (Get-Date).AddDays(7)
} | Sort-Object NotAfter -Descending | Select-Object -First 1
if (-not $leaf) {
    $leaf = New-SelfSignedCertificate -Subject "CN=$Ip" -Signer $ca -CertStoreLocation Cert:\CurrentUser\My `
        -KeyExportPolicy Exportable -KeyAlgorithm RSA -KeyLength 2048 -HashAlgorithm SHA256 -NotAfter (Get-Date).AddDays(365) `
        -TextExtension @("2.5.29.37={text}1.3.6.1.5.5.7.3.1", "2.5.29.17={text}IPAddress=$Ip&DNS=localhost&DNS=$env:COMPUTERNAME") -ErrorAction Stop
}
Write-Host "Chung chi: $($leaf.Thumbprint). File cai cho dien thoai: $caPath"

Step "Mo hinh tim kiem bang anh"
# DINO ViT-S/16 (Apache-2.0), ONNX export from github.com/onnx/models. Downloaded once; the search
# page works without it, only "search by photo" stays off.
$modelDir = Join-Path $InstallRoot "models"
$modelPath = Join-Path $modelDir "dino_vits16.onnx"
$modelSha = "66ce839fa29f5bf3936f1935d438f44c63aa3743d053b351bb3a796f39fd6746"
$modelUrl = "https://media.githubusercontent.com/media/onnx/models/main/Computer_Vision/skip/vit_small_patch16_224_dino_Opset16_timm/vit_small_patch16_224_dino_Opset16.onnx"
New-Item -ItemType Directory -Force -Path $modelDir | Out-Null
$haveModel = (Test-Path $modelPath) -and ((Get-FileHash $modelPath -Algorithm SHA256).Hash.ToLower() -eq $modelSha)
$bundled = Join-Path $repo "models\dino_vits16.onnx"
if (-not $haveModel -and (Test-Path $bundled) -and ((Get-FileHash $bundled -Algorithm SHA256).Hash.ToLower() -eq $modelSha)) {
    Copy-Item -Force $bundled $modelPath
    $haveModel = $true
}
if (-not $haveModel) {
    Write-Host "Dang tai mo hinh (87 MB)..."
    $partial = "$modelPath.part"
    curl.exe -L --fail -s -o $partial $modelUrl
    if ($LASTEXITCODE -eq 0 -and ((Get-FileHash $partial -Algorithm SHA256).Hash.ToLower() -eq $modelSha)) {
        Move-Item -Force $partial $modelPath
        $haveModel = $true
    } else {
        Remove-Item $partial -ErrorAction SilentlyContinue
        Write-Host "Khong tai duoc mo hinh: tim bang anh tam tat. Chay lai script nay khi co mang." -ForegroundColor Yellow
    }
}
if ($haveModel) { Write-Host "Mo hinh: $modelPath" }

Step "Cau hinh"
$photoRoot = if (Test-Path "D:\") { "D:\ProductPhotos" } else { Join-Path $InstallRoot "photos" }
$importRoot = if (Test-Path "D:\") { "D:\DriveExport" } else { Join-Path $InstallRoot "drive-export" }
New-Item -ItemType Directory -Force -Path $photoRoot, $importRoot -ErrorAction Stop | Out-Null
$settings = [ordered]@{
    ConnectionStrings = @{ Postgres = "Host=127.0.0.1;Port=$pgPort;Database=$database;Username=$pgUser;Password=$pgPassword" }
    Photos = [ordered]@{ Root = $photoRoot; ImportRoot = $importRoot }
    # Day-by-day log files read by the "Nhat ky" admin page (kept 90 days).
    AppLogs = @{ Folder = (Join-Path $InstallRoot "logs\app") }
    ImageSearch = @{ ModelPath = $modelPath }
    # AllowInvalid: the certificate is issued by our own CA, which Windows itself does not trust.
    Kestrel = @{ Endpoints = @{ Https = @{ Url = "https://0.0.0.0:$Port"; Certificate = @{ Subject = $Ip; Store = "My"; Location = "CurrentUser"; AllowInvalid = $true } } } }
}
$settingsPath = Join-Path $serverDir "appsettings.Production.json"
[System.IO.File]::WriteAllText($settingsPath, ($settings | ConvertTo-Json -Depth 6), (New-Object System.Text.UTF8Encoding $false))
Write-Host "Anh luu tai: $photoRoot"

Step "Mo cong $Port tren tuong lua"
if (-not (Get-NetFirewallRule -DisplayName "Thu vien mau (HTTPS $Port)" -ErrorAction SilentlyContinue)) {
    Write-Host "Windows se hoi quyen Administrator - bam Yes."
    Start-Process powershell -Verb RunAs -Wait -ArgumentList "-NoProfile -Command New-NetFirewallRule -DisplayName 'Thu vien mau (HTTPS $Port)' -Direction Inbound -Protocol TCP -LocalPort $Port -Action Allow -Profile Any"
}

Step "Tai khoan"
$env:ASPNETCORE_ENVIRONMENT = "Production"
$exe = Join-Path $serverDir "ProductMasterData.Api.exe"
$accountsFile = Join-Path $InstallRoot "TAI-KHOAN-DUNG-THU.txt"
# Create the two starter accounts whenever they are missing (a new or emptied database),
# not only on the very first run. Existing accounts keep their passwords.
$created = @()
Push-Location $serverDir
foreach ($account in @(
        @{ Name = "admin"; Display = "Quan tri"; Role = "admin"; Label = "Admin    " },
        @{ Name = "nhanvien"; Display = "Nhan vien thu"; Role = "staff"; Label = "Nhan vien" })) {
    $password = NewSecret 12
    $env:PMD_NEW_PASSWORD = $password
    & $exe create-user $account.Name $account.Display $account.Role 2>$null | Out-Null
    if ($LASTEXITCODE -eq 0) { $created += "$($account.Label) : $($account.Name) / $password" }
}
Remove-Item Env:PMD_NEW_PASSWORD -ErrorAction SilentlyContinue
Pop-Location
if ($created.Count -gt 0) {
    $lines = @("Thu vien mau - tai khoan (tao $(Get-Date -Format 'dd/MM/yyyy HH:mm'))", "Dia chi: https://${Ip}:$Port", "") + $created
    $lines += "", "Tai khoan khong co trong danh sach nay giu mat khau cu.", "Doi mat khau sau khi dang nhap: muc Toi > Doi mat khau."
    Set-Content -Path $accountsFile -Value $lines -Encoding UTF8
    Write-Host "Da tao tai khoan moi: xem $accountsFile" -ForegroundColor Yellow
} else {
    Write-Host "Tai khoan admin va nhanvien da co san."
}

Step "Chay server"
$logDir = Join-Path $InstallRoot "logs"
New-Item -ItemType Directory -Force -Path $logDir | Out-Null
$logFile = Join-Path $logDir "server.log"
$errFile = Join-Path $logDir "server-error.log"
# Runs in the background; output goes to the log files. Run this script again to restart it.
$server = Start-Process -FilePath $exe -WorkingDirectory $serverDir -WindowStyle Hidden -PassThru `
    -RedirectStandardOutput $logFile -RedirectStandardError $errFile
$healthy = $false
for ($i = 0; $i -lt 30; $i++) {
    Start-Sleep -Seconds 2
    if ($server.HasExited) { break }
    $status = curl.exe -k -s -o NUL -w "%{http_code}" "https://localhost:$Port/health"
    if ($status -eq "200") { $healthy = $true; break }
}
if (-not $healthy) {
    Write-Host ""
    Get-Content $logFile -Tail 40 -ErrorAction SilentlyContinue
    Get-Content $errFile -Tail 40 -ErrorAction SilentlyContinue
    Fail "Server chua tra loi. Log: $logFile"
}

Write-Host ""
Write-Host "XONG. Truy cap tu may khac / dien thoai cung mang:  https://${Ip}:$Port" -ForegroundColor Green
Write-Host "Tai khoan: $accountsFile"
Write-Host "Dien thoai se canh bao chung chi: bam Nang cao > Tiep tuc. De het canh bao, cai file $caPath len dien thoai."
Write-Host "Server chay nen (log: $logFile). Chay lai start-lan.cmd de khoi dong lai; tat bang Task Manager (ProductMasterData.Api)."
