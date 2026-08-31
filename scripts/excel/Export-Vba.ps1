#Requires -Version 5.1
<#
  Exports every VBA module from MonthlyMargins.xlsm into scripts\excel\vba\
  so the code can be committed and edited in git.

  One-time Excel setting first (or COM cannot see the VBA project):
    File > Options > Trust Center > Trust Center Settings >
    Macro Settings > check "Trust access to the VBA project object model".

  Run from the repo:
    powershell -ExecutionPolicy Bypass -File scripts\excel\Export-Vba.ps1
#>
param(
    [string]$Workbook = "C:\Users\DanielWalzak\OneDrive - Industrial Service Group\MonthlyMargins.xlsm",
    [string]$OutDir = (Join-Path $PSScriptRoot "vba")
)

$ErrorActionPreference = "Stop"
if (-not (Test-Path -LiteralPath $Workbook)) { throw "Workbook not found: $Workbook" }
New-Item -ItemType Directory -Force -Path $OutDir | Out-Null

$excel = New-Object -ComObject Excel.Application
$excel.Visible = $false
$excel.DisplayAlerts = $false
$excel.AskToUpdateLinks = $false
$wb = $null
try {
    $wb = $excel.Workbooks.Open($Workbook, 0, $true)   # read-only
    $project = $wb.VBProject
    foreach ($comp in @($project.VBComponents)) {
        $ext = switch ($comp.Type) {
            1 { ".bas" }   # standard module
            2 { ".cls" }   # class module
            3 { ".frm" }   # userform (exports .frx beside it)
            100 { ".cls" } # document module (ThisWorkbook / sheets)
            default { ".txt" }
        }
        $file = Join-Path $OutDir ($comp.Name + $ext)
        $comp.Export($file)
        Write-Host "exported $($comp.Name)$ext"
    }
    Write-Host "Done. Commit scripts\excel\vba and push."
} catch {
    if ($_.Exception.Message -match "programmatic access|not trusted") {
        throw "Excel blocked VBA access. Enable: File > Options > Trust Center > Trust Center Settings > Macro Settings > 'Trust access to the VBA project object model', then rerun."
    }
    throw
} finally {
    if ($wb) { try { $wb.Close($false) } catch { } }
    try { $excel.Quit() } catch { }
    [void][Runtime.InteropServices.Marshal]::ReleaseComObject($excel)
}
