<#
.SYNOPSIS
  Genera una llave reutilizable (certificado Authenticode .pfx + .cer) para firmar
  los instaladores .exe de app-programacion y permitir actualizaciones encima de la
  instalacion existente sin desinstalar manualmente ni perder .panal/.
#>

param(
  [string]$NombreEmisor = "Panalcore Software",
  [string]$CarpetaSalida = ".\llave-actualizacion",
  [string]$Password = ""
)

$ErrorActionPreference = "Stop"

if ([string]::IsNullOrWhiteSpace($Password)) {
  $secureInput = Read-Host "Escribe una clave para proteger tu llave (.pfx) [ejemplo: Panal2026!]" -AsSecureString
  $bstr = [System.Runtime.InteropServices.Marshal]::SecureStringToBSTR($secureInput)
  $Password = [System.Runtime.InteropServices.Marshal]::PtrToStringAuto($bstr)
  [System.Runtime.InteropServices.Marshal]::ZeroFreeBSTR($bstr)
}

if ([string]::IsNullOrWhiteSpace($Password)) {
  Write-Error "La clave no puede estar vacia."
  exit 1
}

New-Item -ItemType Directory -Force -Path $CarpetaSalida | Out-Null
$pfxPath = Join-Path $CarpetaSalida "PanalcoreUpdater.pfx"
$cerPath = Join-Path $CarpetaSalida "PanalcoreUpdater.cer"
$b64Path = Join-Path $CarpetaSalida "WIN_CSC_LINK_base64.txt"

Write-Host "Generando certificado de firma de codigo (validez 10 anios)..." -ForegroundColor Cyan

$cert = New-SelfSignedCertificate `
  -Type CodeSigningCert `
  -Subject "CN=$NombreEmisor" `
  -CertStoreLocation "Cert:\CurrentUser\My" `
  -HashAlgorithm SHA256 `
  -KeyLength 2048 `
  -NotAfter (Get-Date).AddYears(10)

$securePwd = ConvertTo-SecureString -String $Password -Force -AsPlainText

Export-PfxCertificate -Cert $cert -FilePath $pfxPath -Password $securePwd | Out-Null
Export-Certificate -Cert $cert -FilePath $cerPath | Out-Null

$bytes = [System.IO.File]::ReadAllBytes((Resolve-Path $pfxPath))
$base64 = [System.Convert]::ToBase64String($bytes)
Set-Content -Path $b64Path -Value $base64 -NoNewline

Write-Host ""
Write-Host "=== LLAVE GENERADA CORRECTAMENTE ===" -ForegroundColor Green
Write-Host "1) Certificado PFX (guardalo en un lugar seguro, NO lo subas al repo): $pfxPath"
Write-Host "2) Certificado publico (.cer) para instalar en Windows como Editor de confianza: $cerPath"
Write-Host "3) Base64 listo para GitHub Secret: $b64Path"
Write-Host ""
Write-Host "Pasos en tu repositorio de GitHub -> Settings -> Secrets and variables -> Actions:" -ForegroundColor Yellow
Write-Host "  - Crea el secret WIN_CSC_LINK y pega el contenido completo de $b64Path"
Write-Host "  - Crea el secret WIN_CSC_KEY_PASSWORD con la clave que acabas de escribir"
Write-Host ""
Write-Host "Con esta llave fija + el GUID de actualizacion, cada nueva version se instalara encima sin desinstalar ni borrar .panal/." -ForegroundColor Cyan
