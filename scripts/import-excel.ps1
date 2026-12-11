<#
.SYNOPSIS
  Import the old DATA sheet into the running installation (same rules as the "Nhap Excel" page).

.EXAMPLE
  import-excel.cmd "C:\cv\Sample Input Form.xlsx"
#>
param(
    [string] $Workbook = "",
    [string] $UserName = "admin",
    [string] $InstallRoot = "C:\ProductMasterData"
)

$ErrorActionPreference = "Continue"
$repo = Split-Path -Parent $PSScriptRoot
if (-not $Workbook) { $Workbook = Join-Path $repo ".local\Sample_Input_Form.xlsx" }
if (-not (Test-Path $Workbook)) { Write-Host "LOI: khong thay file $Workbook" -ForegroundColor Red; exit 1 }

$serverDir = Join-Path $InstallRoot "server"
$exe = Join-Path $serverDir "ProductMasterData.Api.exe"
if (-not (Test-Path $exe)) { Write-Host "LOI: chua cai server, chay start-lan.cmd truoc." -ForegroundColor Red; exit 1 }

Write-Host "Nhap $Workbook ..."
$env:ASPNETCORE_ENVIRONMENT = "Production"
Push-Location $serverDir
& $exe import-excel $Workbook $UserName
$code = $LASTEXITCODE
Pop-Location
if ($code -eq 0) { Write-Host "XONG." -ForegroundColor Green } else { Write-Host "LOI khi nhap (ma $code)." -ForegroundColor Red }
exit $code
