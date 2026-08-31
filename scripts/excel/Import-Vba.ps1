#Requires -Version 5.1
<#
  Writes the modules in scripts\excel\vba\ back into MonthlyMargins.xlsm.
  Close the workbook everywhere (including other PCs) before running.

  Standard modules (.bas) are replaced whole. Document modules like
  ThisWorkbook (.cls) have their code lines replaced in place.

    powershell -ExecutionPolicy Bypass -File scripts\excel\Import-Vba.ps1
#>
param(
    [string]$Workbook = "C:\Users\DanielWalzak\OneDrive - Industrial Service Group\MonthlyMargins.xlsm",
    [string]$SrcDir = (Join-Path $PSScriptRoot "vba")
)

$ErrorActionPreference = "Stop"
if (-not (Test-Path -LiteralPath $Workbook)) { throw "Workbook not found: $Workbook" }
if (-not (Test-Path -LiteralPath $SrcDir)) { throw "No exported modules at $SrcDir. Run Export-Vba.ps1 first." }

function Get-CodeBody([string]$File) {
    # Strip the export header (Attribute lines and, for .cls, the VERSION/BEGIN block).
    $lines = Get-Content -LiteralPath $File
    $body = New-Object System.Collections.Generic.List[string]
    $inHeader = $true
    foreach ($line in $lines) {
        if ($inHeader) {
            if ($line -match '^(VERSION|BEGIN|END$|\s*MultiUse|Attribute\s)') { continue }
            $inHeader = $false
        }
        if ($line -match '^Attribute\s') { continue }
        [void]$body.Add($line)
    }
    return ($body -join "`r`n")
}

$excel = New-Object -ComObject Excel.Application
$excel.Visible = $false
$excel.DisplayAlerts = $false
$excel.AskToUpdateLinks = $false
$wb = $null
try {
    $wb = $excel.Workbooks.Open($Workbook, 0, $false)
    $project = $wb.VBProject
    foreach ($file in Get-ChildItem -LiteralPath $SrcDir -File | Where-Object { $_.Extension -in ".bas", ".cls", ".frm" }) {
        $name = [IO.Path]::GetFileNameWithoutExtension($file.Name)
        $existing = $null
        try { $existing = $project.VBComponents.Item($name) } catch { }
        if ($existing -and $existing.Type -eq 100) {
            # Document module (ThisWorkbook / sheet): replace code in place.
            $cm = $existing.CodeModule
            if ($cm.CountOfLines -gt 0) { $cm.DeleteLines(1, $cm.CountOfLines) }
            $cm.AddFromString((Get-CodeBody $file.FullName))
            Write-Host "replaced code in $name"
        } else {
            if ($existing) { $project.VBComponents.Remove($existing) }
            [void]$project.VBComponents.Import($file.FullName)
            Write-Host "imported $($file.Name)"
        }
    }
    $wb.Save()
    Write-Host "Saved $Workbook"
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
