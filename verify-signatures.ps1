$installer = Get-AuthenticodeSignature -LiteralPath '.\release\NetSuite Data v2 Setup 0.1.0.exe'
$app = Get-AuthenticodeSignature -LiteralPath '.\release\win-unpacked\NetSuite Data v2.exe'
Write-Output "INSTALLER=$($installer.Status)"
Write-Output "APP=$($app.Status)"
