[CmdletBinding()]
param([switch]$PrepareOnly, [switch]$Staged)

$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '../..')).Path
$gitRoot = git -c "safe.directory=$($root.Replace('\', '/'))" -C $root rev-parse --show-toplevel
if ($LASTEXITCODE -ne 0 -or (Resolve-Path $gitRoot).Path -ne $root) { throw 'Unexpected TimoxVasio checkout.' }
git -c "safe.directory=$($root.Replace('\', '/'))" -C $root status --short | Out-Host
if ($LASTEXITCODE -ne 0) { throw 'Unable to inspect the TimoxVasio checkout.' }

$gui = Join-Path $root 'gui'
$preview = Join-Path $root 'build/midi-132'
$engineDirectory = if ($Staged) { 'next' } else { 'Release' }
$engine = Get-Item -LiteralPath (Join-Path $preview "$engineDirectory/TimoxVirtualAsioEngine.exe")
$receipt = Get-Content -Raw -LiteralPath (Join-Path $engine.DirectoryName 'engine-build.json') | ConvertFrom-Json
$engineHash = (Get-FileHash -LiteralPath $engine.FullName).Hash
if ($receipt.repository -ne 'timox/TimoxVasio' -or $receipt.component -ne 'engine' -or
    $receipt.apiVersion -ne '1.1' -or $receipt.windowsMidiServices -ne $true -or $engineHash -ne $receipt.binarySha256) {
    throw 'The Windows MIDI engine does not match its build receipt.'
}
Get-Item -LiteralPath (Join-Path $gui 'build/index.html') | Out-Null

$electronModule = Join-Path $gui 'node_modules/electron'
$electronVersion = (Get-Content -Raw -LiteralPath (Join-Path $electronModule 'package.json') | ConvertFrom-Json).version
$archiveName = "electron-v$electronVersion-win32-x64.zip"
$checksums = Get-Content -Raw -LiteralPath (Join-Path $electronModule 'checksums.json') | ConvertFrom-Json -AsHashtable
$archive = Join-Path $env:LOCALAPPDATA "electron/Cache/$archiveName"
$runtime = Join-Path $preview "electron-$electronVersion"
$electron = Join-Path $runtime 'electron.exe'
if (-not (Test-Path -LiteralPath $electron -PathType Leaf)) {
    if (-not (Test-Path -LiteralPath $archive -PathType Leaf) -or
        (Get-FileHash -LiteralPath $archive).Hash -ne $checksums[$archiveName]) {
        throw "The verified Electron archive is unavailable: $archive"
    }
    Expand-Archive -LiteralPath $archive -DestinationPath $runtime -Force
}
Get-Item -LiteralPath $electron | Out-Null
Write-Host "MIDI engine: $($engine.FullName) · $($engine.LastWriteTime) · SHA-256 $engineHash"
if ($PrepareOnly) { return }

$installedEngine = Get-Process -Name TimoxVirtualAsioEngine -ErrorAction SilentlyContinue |
    Where-Object { $_.Path -ne $engine.FullName }
if ($installedEngine) {
    throw 'Another TimoxVasio engine is running. The MIDI preview cannot take over an active audio session.'
}

$previewData = Join-Path $preview 'preview-data'
New-Item -ItemType Directory -Force -Path $previewData,(Join-Path $preview 'preview-gui') | Out-Null
$originalLocalAppData = $env:LOCALAPPDATA
$originalPreview = $env:TIMOXVASIO_MIDI_PREVIEW
try {
    $env:LOCALAPPDATA = $previewData
    $env:TIMOXVASIO_MIDI_PREVIEW = if ($Staged) { 'staged' } else { '1' }
    Start-Process -FilePath $electron -ArgumentList ('"' + $gui + '"') -WorkingDirectory $gui
} finally {
    $env:LOCALAPPDATA = $originalLocalAppData
    $env:TIMOXVASIO_MIDI_PREVIEW = $originalPreview
}
