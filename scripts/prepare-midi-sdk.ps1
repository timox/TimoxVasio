# Restore the app-local runtime omitted from Git and prepare the matching WinMD.
$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$dir = Join-Path $root 'build/midi-sdk'
New-Item -ItemType Directory -Force -Path $dir | Out-Null
$zip = Join-Path $dir 'sdk.zip'
Invoke-WebRequest 'https://github.com/microsoft/MIDI/releases/download/inbox-preview-11/Windows.Devices.Midi2.0.99.92-preview.11.nupkg' -OutFile $zip
if ((Get-FileHash $zip).Hash -ne '13afc6e6da2adac309ab8c174352f46f1c0ebe2d79e65475bd6274defb73df74') {
    throw 'Windows MIDI SDK archive hash mismatch'
}
Expand-Archive $zip -DestinationPath $dir -Force
$lock = Get-Content (Join-Path $root 'gui/artifacts.lock.json') -Raw | ConvertFrom-Json
foreach ($item in $lock.artifacts | Where-Object component -eq 'midi-runtime') {
    $source = Join-Path "$dir/runtimes/win-x64/native" (Split-Path $item.path -Leaf)
    if ((Get-FileHash $source).Hash -ne $item.sha256) { throw "Invalid MIDI runtime: $source" }
    Copy-Item -LiteralPath $source -Destination (Join-Path "$root/gui" $item.path) -Force
}
