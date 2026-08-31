param(
    [string]$ReleaseDir = "release",
    [string]$InstallerName = ""
)

$ErrorActionPreference = "Stop"

Write-Host "Looking for installer in $ReleaseDir..."

if ($InstallerName) {
    $installer = Get-Item -Path (Join-Path $ReleaseDir $InstallerName)
} else {
    $installer = Get-ChildItem -Path $ReleaseDir -Filter "*.exe" |
        Where-Object { $_.Name -notmatch "uninstaller" } |
        Sort-Object LastWriteTime -Descending |
        Select-Object -First 1
}

if (-not $installer) {
    Write-Warning "No installer found in $ReleaseDir"
    exit 0
}

Write-Host "Found installer: $($installer.FullName)"

$env:AZURE_TENANT_ID = "bff5e03a-dda1-4649-94c0-fea6fab7f763"
$env:AZURE_CODE_SIGNING_ACCOUNT_NAME = "Axiom"
$env:AZURE_CODE_SIGNING_PROFILE_NAME = "AxiomPublicCert"
$env:AZURE_ENDPOINT = "https://eus.codesigning.azure.net"
$env:AZURE_CLIENT_ID = "502d5339-86ad-43a0-b2f2-6013107a2c4d"
$env:AZURE_CLIENT_SECRET = "7-48Q~ACQOOYSFkuIMMLjbcd2vLYb4T8nUWlybJq"

try {
    Write-Host "Signing with Azure Trusted Signing..."

    # AzureSignTool only supports Key Vault; this account uses Trusted Signing
    # (codesigning.azure.net), so use the dotnet `sign` CLI, which reads the
    # AZURE_* env vars above via DefaultAzureCredential.
    & sign code trusted-signing `
        -tse $env:AZURE_ENDPOINT `
        -tsa $env:AZURE_CODE_SIGNING_ACCOUNT_NAME `
        -tscp $env:AZURE_CODE_SIGNING_PROFILE_NAME `
        -fd sha256 -td sha256 `
        -t "http://timestamp.acs.microsoft.com/" `
        -b $installer.DirectoryName `
        $installer.Name

    if ($LASTEXITCODE -ne 0) {
        throw "sign CLI failed with exit code $LASTEXITCODE"
    }
    
    Write-Host "Successfully signed: $($installer.FullName)"
}
catch {
    Write-Error "Signing failed: $($_.Exception.Message)"
    exit 1
}
