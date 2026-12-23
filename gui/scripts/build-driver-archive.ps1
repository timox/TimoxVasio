$ErrorActionPreference = 'Stop'
$repo = (Resolve-Path (Join-Path $PSScriptRoot '..\..')).Path
$gui = Join-Path $repo 'gui'
$lock = Get-Content -LiteralPath (Join-Path $gui 'artifacts.lock.json') -Raw | ConvertFrom-Json
$driver = $lock.artifacts | Where-Object component -eq 'driver' | Select-Object -First 1
$version = $lock.release.driver.version
if ($version -ne '1.2.10' -or -not $driver -or $driver.sha256 -ne $lock.release.driver.sha256) {
    throw 'The driver archive requires the pinned canonical 1.2.10 driver.'
}
$source = Join-Path $repo ($driver.sourcePath -replace '/', '\')
$info = (Get-Item -LiteralPath $source).VersionInfo
if ($info.ProductVersion -ne $version -or $info.FileVersion -ne "$version.0") {
    throw "The ASIO DLL version $($info.FileVersion) does not match the driver archive $version."
}
$builtHash = (Get-FileHash -LiteralPath $source -Algorithm SHA256).Hash.ToLowerInvariant()
$artifact = Join-Path $gui $driver.path
if ($builtHash -ne $driver.sha256 -or (Get-FileHash -LiteralPath $artifact -Algorithm SHA256).Hash.ToLowerInvariant() -ne $builtHash) {
    throw 'The driver archive source, GUI artifact and pinned hash do not match.'
}

$staging = Join-Path $repo "build\driver-archive\$version"
New-Item -ItemType Directory -Force -Path $staging | Out-Null
Copy-Item -LiteralPath $artifact -Destination (Join-Path $staging 'TimoxVasio.dll') -Force
Copy-Item -LiteralPath (Join-Path $repo 'install\Installer TimoxVasio.bat') -Destination $staging -Force
Copy-Item -LiteralPath (Join-Path $repo 'install\register_drivers.cmd') -Destination $staging -Force
$manifest = [ordered]@{
    formatVersion = 1
    repository = $driver.repository
    revision = $driver.revision
    version = $version
    sha256 = $builtHash
}
[IO.File]::WriteAllText((Join-Path $staging 'MANIFEST.json'), ($manifest | ConvertTo-Json -Depth 4) + "`n", [Text.UTF8Encoding]::new($false))

$archive = Join-Path $gui "dist\TimoxVasio Driver $version.zip"
New-Item -ItemType Directory -Force -Path (Split-Path -Parent $archive) | Out-Null
$files = 'TimoxVasio.dll', 'Installer TimoxVasio.bat', 'register_drivers.cmd', 'MANIFEST.json'
Compress-Archive -LiteralPath ($files | ForEach-Object { Join-Path $staging $_ }) -DestinationPath $archive -Force
Add-Type -AssemblyName System.IO.Compression.FileSystem
$zip = [IO.Compression.ZipFile]::OpenRead($archive)
try {
    if ($zip.Entries.Count -ne $files.Count) { throw 'Unexpected driver ZIP contents.' }
    foreach ($name in $files) { if (!$zip.GetEntry($name)) { throw "Missing $name in driver ZIP." } }
    $entry = $zip.GetEntry('TimoxVasio.dll')
    if (-not $entry) { throw 'Driver DLL is missing from the ZIP archive.' }
    $stream = $entry.Open()
    try { $zipHash = [Convert]::ToHexString([Security.Cryptography.SHA256]::HashData($stream)).ToLowerInvariant() }
    finally { $stream.Dispose() }
} finally { $zip.Dispose() }
if ($zipHash -ne $builtHash) { throw 'Driver DLL in the ZIP does not match the canonical build hash.' }
Write-Output "Verified driver archive: $archive ($zipHash)"
