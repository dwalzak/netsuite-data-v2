param([string]$File = "release\NetSuite Data Setup 0.1.1.exe")
$s = Get-AuthenticodeSignature $File
Write-Output ("Status: " + $s.Status)
Write-Output ("Message: " + $s.StatusMessage)
if ($s.SignerCertificate) { Write-Output ("Signer: " + $s.SignerCertificate.Subject) }
if ($s.TimeStamperCertificate) { Write-Output ("Timestamper: " + $s.TimeStamperCertificate.Subject) }
