<#
.SYNOPSIS
  Replace all items with a fresh copy of the old sheet and link the downloaded Drive photos.

.DESCRIPTION
  1. Backs up the database (pg_dump) to C:\ProductMasterData\backup.
  2. Stops the server, removes every item, photo record, import and customer (accounts and settings stay).
  3. Imports the .xlsx found in the Drive folder.
  4. Links every photo under the Drive folder: "..._MPD_1.jpg" -> order photo, "..._1.jpg" -> sample photo,
     others -> extra photos. Files that fit no item are listed in logs\anh-khong-khop.txt.
  5. Starts the server again.
  Run start-lan.cmd once before, so the server has the latest code.
#>
param(
    [string] $DriveFolder = "C:\ProductMasterData\drive-export\Drive",
    [string] $UserName = "admin",
    [string] $InstallRoot = "C:\ProductMasterData",
    [string] $Database = "product_master_data_v2",
    [string] $Container = "product-master-data-postgres"
)

$ErrorActionPreference = "Continue"
function Step($text) { Write-Host ""; Write-Host "==> $text" -ForegroundColor Cyan }
function Fail($text) { Write-Host ""; Write-Host "LOI: $text" -ForegroundColor Red; exit 1 }

$serverDir = Join-Path $InstallRoot "server"
$exe = Join-Path $serverDir "ProductMasterData.Api.exe"
if (-not (Test-Path $exe)) { Fail "Chua cai server: chay start-lan.cmd truoc." }
if (-not (Test-Path $DriveFolder)) { Fail "Khong thay thu muc $DriveFolder" }
$workbook = Get-ChildItem -Path $DriveFolder -Filter *.xlsx -File | Sort-Object LastWriteTime -Descending | Select-Object -First 1
if (-not $workbook) { Fail "Khong thay file .xlsx trong $DriveFolder" }
Write-Host "File Excel : $($workbook.FullName)"
Write-Host "Thu muc anh: $DriveFolder"

Step "Sao luu database truoc khi xoa"
$backupDir = Join-Path $InstallRoot "backup"
New-Item -ItemType Directory -Force -Path $backupDir | Out-Null
$stamp = Get-Date -Format "yyyyMMdd-HHmmss"
$dumpName = "truoc-dong-bo-$stamp.dump"
docker exec $Container sh -c "pg_dump -U `"`$POSTGRES_USER`" -d $Database -Fc -f /tmp/$dumpName"
if ($LASTEXITCODE -ne 0) { Fail "Sao luu that bai (Docker Desktop da mo chua?). Chua xoa gi ca." }
docker cp "${Container}:/tmp/$dumpName" (Join-Path $backupDir $dumpName) | Out-Null
if ($LASTEXITCODE -ne 0) { Fail "Khong chep duoc ban sao luu ra ngoai. Chua xoa gi ca." }
docker exec $Container rm -f "/tmp/$dumpName" | Out-Null
Write-Host "Da sao luu: $(Join-Path $backupDir $dumpName)"

Step "Tat server"
# Only the installed server: a development API (dev.cmd) on this machine keeps running.
Get-Process -Name "ProductMasterData.Api" -ErrorAction SilentlyContinue | Where-Object { $_.Path -like "$serverDir\*" } | Stop-Process -Force
Start-Sleep -Seconds 2

$env:ASPNETCORE_ENVIRONMENT = "Production"
Push-Location $serverDir

Step "Xoa du lieu mau cu"
& $exe reset-products $UserName --yes
if ($LASTEXITCODE -ne 0) { Pop-Location; Fail "Xoa du lieu that bai." }

Step "Nhap file Excel moi"
& $exe import-excel $workbook.FullName $UserName
if ($LASTEXITCODE -ne 0) { Pop-Location; Fail "Nhap Excel that bai. Khoi phuc: dung ban sao luu trong $backupDir" }

Step "Dong bo anh (co the mat 30-90 phut, cua so nay se bao tien do)"
$logDir = Join-Path $InstallRoot "logs"
New-Item -ItemType Directory -Force -Path $logDir | Out-Null
$unmatched = Join-Path $logDir "anh-khong-khop.txt"
& $exe link-legacy-photos $DriveFolder $UserName $unmatched
$linkCode = $LASTEXITCODE
Pop-Location
if ($linkCode -ne 0) { Write-Host "Dong bo anh bao loi (ma $linkCode)." -ForegroundColor Red }

Step "Bat lai server"
$server = Start-Process -FilePath $exe -WorkingDirectory $serverDir -WindowStyle Hidden -PassThru `
    -RedirectStandardOutput (Join-Path $logDir "server.log") -RedirectStandardError (Join-Path $logDir "server-error.log")
Start-Sleep -Seconds 5
if ($server.HasExited) { Write-Host "Server khong chay duoc, xem $logDir\server-error.log" -ForegroundColor Red }
else { Write-Host "XONG. Anh khong khop item nao: $unmatched" -ForegroundColor Green }
