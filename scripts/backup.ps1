<#
.SYNOPSIS
  Nightly backup of the database and the photo folder.

.DESCRIPTION
  Writes a compressed pg_dump of the v2 database and mirrors the photo folder into BackupRoot.
  Keeps the last 30 database dumps. Schedule it with Task Scheduler (see docs/deployment.md).

.EXAMPLE
  powershell -ExecutionPolicy Bypass -File scripts\backup.ps1 -BackupRoot E:\Backup\ProductMasterData -PhotoRoot D:\ProductPhotos
#>
param(
    [Parameter(Mandatory)] [string] $BackupRoot,
    [Parameter(Mandatory)] [string] $PhotoRoot,
    [string] $Database = "product_master_data_v2",
    [string] $Container = "product-master-data-postgres",
    [int] $KeepDumps = 30
)

$ErrorActionPreference = "Stop"
$stamp = Get-Date -Format "yyyyMMdd-HHmmss"
$dumpFolder = Join-Path $BackupRoot "database"
New-Item -ItemType Directory -Force -Path $dumpFolder | Out-Null

# Dump inside the container (credentials come from the container's own environment) and copy it out.
$dumpName = "$Database-$stamp.dump"
docker exec $Container sh -c "pg_dump -U `"`$POSTGRES_USER`" -d $Database -Fc -f /tmp/$dumpName"
if ($LASTEXITCODE -ne 0) { throw "pg_dump failed" }
docker cp "${Container}:/tmp/$dumpName" (Join-Path $dumpFolder $dumpName)
docker exec $Container rm -f "/tmp/$dumpName" | Out-Null

Get-ChildItem $dumpFolder -Filter "$Database-*.dump" |
    Sort-Object LastWriteTime -Descending |
    Select-Object -Skip $KeepDumps |
    Remove-Item

# Photos are never changed after upload, so a mirror copy is enough (/XO skips files already copied).
robocopy $PhotoRoot (Join-Path $BackupRoot "photos") /E /XO /R:2 /W:5 /NFL /NDL /NP | Out-Null
if ($LASTEXITCODE -ge 8) { throw "robocopy failed with exit code $LASTEXITCODE" }

Write-Output "Backup finished: $dumpName"
