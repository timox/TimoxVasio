# Télécharge l'installeur usbip-win2 épinglé dans gui/artifacts.lock.json (section thirdParty),
# puis refuse tout fichier dont le SHA-256 ou la signature Authenticode ne correspond pas.
# Le fichier n'est pas versionné : l'installeur NSIS l'embarque depuis gui/artifacts/usbip.
param([switch]$ShowOnly)

$ErrorActionPreference = 'Stop'
$repo = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$gui = Join-Path $repo 'gui'
$lock = Get-Content -LiteralPath (Join-Path $gui 'artifacts.lock.json') -Raw | ConvertFrom-Json
$item = @($lock.thirdParty | Where-Object component -eq 'usbip-win2')
if ($item.Count -ne 1) { throw 'artifacts.lock.json doit épingler exactement un usbip-win2.' }
$item = $item[0]

$headers = @{ 'User-Agent' = 'timoxvasio-build' }
# TIMOX_GITHUB_TOKEN : ne pas exposer GH_TOKEN à electron-builder, qui en déduirait une publication GitHub.
$token = if ($env:TIMOX_GITHUB_TOKEN) { $env:TIMOX_GITHUB_TOKEN } else { $env:GH_TOKEN }
if ($token) { $headers.Authorization = "Bearer $token" }
$release = Invoke-RestMethod -Uri "https://api.github.com/repos/$($item.repository)/releases/tags/$($item.tag)" -Headers $headers
$asset = @($release.assets | Where-Object name -eq $item.asset)
if ($asset.Count -ne 1) {
    throw "Fichier $($item.asset) absent de $($item.repository) $($item.tag). Fichiers publiés : $(($release.assets | ForEach-Object { "$($_.name) [$($_.digest)]" }) -join ', ')"
}

$target = Join-Path $gui $item.path
New-Item -ItemType Directory -Force -Path (Split-Path $target) | Out-Null
$download = "$target.download"
Invoke-WebRequest -Uri $asset[0].browser_download_url -OutFile $download -UseBasicParsing
$sha256 = (Get-FileHash -LiteralPath $download -Algorithm SHA256).Hash.ToLowerInvariant()
$signature = Get-AuthenticodeSignature -LiteralPath $download
$signer = if ($signature.SignerCertificate) { $signature.SignerCertificate.Subject } else { '(aucun)' }
Write-Output "$($item.asset) | SHA-256 $sha256 | GitHub $($asset[0].digest) | Authenticode $($signature.Status) | $signer"
if ($ShowOnly) { Remove-Item -LiteralPath $download -Force; return }

if ($asset[0].digest -and $asset[0].digest -ne "sha256:$sha256") { throw 'Le téléchargement ne correspond pas à l''empreinte publiée par GitHub.' }
if ($sha256 -ne $item.sha256) { throw "SHA-256 inattendu pour $($item.asset) : $sha256 (épinglé : $($item.sha256))." }
if ($signature.Status -ne 'Valid') { throw "Signature Authenticode invalide : $($signature.Status)." }
if ($signature.SignerCertificate.Subject -notlike $item.signerSubject) { throw "Signataire inattendu : $signer." }
Move-Item -LiteralPath $download -Destination $target -Force
Write-Output "usbip-win2 $($item.version) vérifié : $target"
