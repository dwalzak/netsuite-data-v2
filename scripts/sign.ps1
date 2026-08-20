param(
    [string]$FilePath
)

$ErrorActionPreference = "Stop"

Write-Host "Signing with Azure Code Signing: $FilePath"

$env:AZURE_TENANT_ID = "bff5e03a-dda1-4649-94c0-fea6fab7f763"
$env:AZURE_CODE_SIGNING_ACCOUNT_NAME = "Axiom"
$env:AZURE_CODE_SIGNING_PROFILE_NAME = "AxiomPublicCert"
$env:AZURE_ENDPOINT = "https://eus.codesigning.azure.net"
$env:AZURE_CLIENT_ID = "502d5339-86ad-43a0-b2f2-6013107a2c4d"
$env:AZURE_CLIENT_SECRET = "7-48Q~ACQOOYSFkuIMMLjbcd2vLYb4T8nUWlybJq"

try {
    $cmd = @(
        "AzureSignTool",
        "sign",
        "-kvu", $env:AZURE_ENDPOINT,
        "-kvi", $env:AZURE_CLIENT_ID,
        "-kvs", $env:AZURE_CLIENT_SECRET,
        "-kvc", $env:AZURE_CODE_SIGNING_ACCOUNT_NAME,
        "-kvp", $env:AZURE_CODE_SIGNING_PROFILE_NAME,
        "-tr", "https://timestamp.acs.microsoft.com",
        "-td", "sha256",
        "-fd", "sha256",
        $FilePath
    )
    
    Write-Host "Running: $($cmd -join ' ')"
    & $cmd
    
    if ($LASTEXITCODE -ne 0) {
        throw "AzureSignTool failed with exit code $LASTEXITCODE"
    }
    
    Write-Host "Successfully signed: $FilePath"
}
catch {
    Write-Error "Signing failed: $_"
    exit 1
}
