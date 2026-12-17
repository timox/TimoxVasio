param(
    [string]$BuildRoot,
    [switch]$Package,
    [switch]$UsePinnedDriver,
    [switch]$MidiQualification
)

$ErrorActionPreference = 'Stop'
$repo = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$gui = Join-Path $repo 'gui'
$lockPath = Join-Path $gui 'artifacts.lock.json'
$lock = Get-Content -LiteralPath $lockPath -Raw | ConvertFrom-Json
$midiOptions = @('-DTIMOX_ENABLE_WINDOWS_MIDI_SERVICES=OFF')

$revision = (& git -C $repo rev-parse HEAD).Trim()
if ($LASTEXITCODE -ne 0) { throw 'Cannot identify the monorepo revision.' }
$generatedPaths = @(
    'gui/api/openapi-v1.json', 'gui/api/schemas/api-v1.json', 'gui/artifacts.lock.json',
    'gui/artifacts/driver/TimoxVasio.dll', 'gui/artifacts/backend/TimoxVirtualAsioEngine.exe',
    'gui/artifacts/backend/TimoxSsl12Module.exe',
    'gui/artifacts/backend/PwarAsioClient.exe', 'gui/artifacts/backend/engine-build.json',
    'gui/artifacts/backend/pwar-build.json')
$sourceChanges = @(& git -C $repo status --porcelain --untracked-files=normal | Where-Object {
    $path = $_.Substring(3)
    $generatedPaths -notcontains $path
})
if ($sourceChanges) { throw "Commit source changes before building the preview: $($sourceChanges -join ', ')" }
$defaultBuildRoot = Join-Path 'build/unified-preview' $revision
$buildRootValue = if ([string]::IsNullOrWhiteSpace($BuildRoot)) { $defaultBuildRoot } else { $BuildRoot }
$build = if ([IO.Path]::IsPathRooted($buildRootValue)) { [IO.Path]::GetFullPath($buildRootValue) }
    else { [IO.Path]::GetFullPath((Join-Path $repo $buildRootValue)) }
$relativeBuildRoot = [IO.Path]::GetRelativePath($repo, $build).Replace('\', '/')
if ($relativeBuildRoot -eq '..' -or $relativeBuildRoot.StartsWith('../')) { throw 'BuildRoot must stay inside the repository.' }

function Invoke-Checked([string]$Exe, [string[]]$Arguments) {
    & $Exe @Arguments
    if ($LASTEXITCODE -ne 0) { throw "$Exe failed with exit code $LASTEXITCODE" }
}

if ($MidiQualification) {
    $version = (Get-Content -LiteralPath (Join-Path $gui 'package.json') -Raw | ConvertFrom-Json).version
    if ($Package -and $version -notmatch '-alpha\.\d+$') { throw 'MIDI qualification packages require an alpha version.' }
    & (Join-Path $PSScriptRoot 'prepare-midi-sdk.ps1')
    $cpp = Get-ChildItem "${env:ProgramFiles(x86)}/Windows Kits/10/bin/*/x64/cppwinrt.exe" |
        Sort-Object FullName -Descending | Select-Object -First 1
    if (!$cpp) { throw 'Missing Windows SDK cppwinrt' }
    $midiOptions = @('-DTIMOX_ENABLE_WINDOWS_MIDI_SERVICES=ON',
        "-DTIMOX_CPPWINRT=$($cpp.FullName)",
        "-DTIMOX_MIDI2_WINMD=$repo/build/midi-sdk/ref/native/Windows.Devices.Midi2.winmd",
        "-DTIMOX_MIDI2_RUNTIME_DIR=$repo/build/midi-sdk/runtimes/win-x64/native")
}

$pwarBuild = Join-Path $build 'pwar'
$engineBuild = Join-Path $repo 'build_codex_110'
$driverBuild = Join-Path $repo 'build_driver_110'
$toolchain = @('-G', 'Visual Studio 18 2026', '-A', 'x64', '-DCMAKE_SYSTEM_VERSION=10.0.26100.0')
Invoke-Checked 'cmake' (@('-S', (Join-Path $repo 'pwar'), '-B', $pwarBuild) + $toolchain + @(
    '-DPWAR_BUILD_LINUX=OFF', '-DPWAR_BUILD_WINDOWS_CLIENT=ON', '-DPWAR_BUILD_LEGACY_DRIVER=OFF')
)
Invoke-Checked 'cmake' @('--build', $pwarBuild, '--config', 'Release', '--target', 'PwarAsioClient', 'PwarBuildInfo')
$pwarClient = Join-Path $pwarBuild 'Release\PwarAsioClient.exe'
$pwarSha256 = (Get-FileHash -LiteralPath $pwarClient -Algorithm SHA256).Hash
Invoke-Checked 'cmake' (@('-S', $repo, '-B', $engineBuild) + $toolchain + $midiOptions + @(
    "-DTIMOX_ENGINE_REVISION=$revision",
    "-DTIMOX_PWAR_CLIENT_VERSION=0.1.0-alpha.1",
    "-DTIMOX_PWAR_CLIENT_REVISION=$revision", "-DTIMOX_PWAR_CLIENT_SHA256=$pwarSha256"))
Invoke-Checked 'cmake' @('--build', $engineBuild, '--config', 'Release', '--target', 'TimoxVirtualAsioEngine', 'TimoxSsl12Module', 'EngineBuildInfo')
if ($UsePinnedDriver) {
    $driver = $lock.artifacts | Where-Object component -eq 'driver'
    $source = Join-Path $gui $driver.path
    if ((Get-FileHash -LiteralPath $source).Hash -ne $lock.release.driver.sha256 -or $driver.sha256 -ne $lock.release.driver.sha256) {
        throw 'Pinned ASIO driver hash mismatch.'
    }
    New-Item -ItemType Directory -Force -Path (Join-Path $driverBuild 'Release') | Out-Null
    Copy-Item -LiteralPath $source -Destination (Join-Path $driverBuild 'Release\TimoxVasio.dll') -Force
} else {
    Invoke-Checked 'cmake' (@('-S', $repo, '-B', $driverBuild) + $toolchain + @('-DVASIO_BUILD_DRIVERS=ON'))
    Invoke-Checked 'cmake' @('--build', $driverBuild, '--config', 'Release', '--target', 'TimoxVasio')
}

$backend = Join-Path $gui 'artifacts\backend'
$driverArtifacts = Join-Path $gui 'artifacts\driver'
New-Item -ItemType Directory -Force -Path $backend, $driverArtifacts | Out-Null
$outputs = @(
    @{ Source = (Join-Path $pwarBuild 'Release\PwarAsioClient.exe'); Target = (Join-Path $backend 'PwarAsioClient.exe') },
    @{ Source = (Join-Path $pwarBuild 'Release\pwar-build.json'); Target = (Join-Path $backend 'pwar-build.json') },
    @{ Source = (Join-Path $engineBuild 'Release\TimoxVirtualAsioEngine.exe'); Target = (Join-Path $backend 'TimoxVirtualAsioEngine.exe') },
    @{ Source = (Join-Path $engineBuild 'Release\TimoxSsl12Module.exe'); Target = (Join-Path $backend 'TimoxSsl12Module.exe') },
    @{ Source = (Join-Path $engineBuild 'Release\engine-build.json'); Target = (Join-Path $backend 'engine-build.json') },
    @{ Source = (Join-Path $driverBuild 'Release\TimoxVasio.dll'); Target = (Join-Path $driverArtifacts 'TimoxVasio.dll') }
)
foreach ($output in $outputs) {
    if (-not (Test-Path -LiteralPath $output.Source -PathType Leaf)) { throw "Missing build output: $($output.Source)" }
    Copy-Item -LiteralPath $output.Source -Destination $output.Target -Force
}
foreach ($name in @('openapi-v1.json', 'schemas\api-v1.json')) {
    Copy-Item -LiteralPath (Join-Path $repo "api\$name") -Destination (Join-Path $gui "api\$name") -Force
}
$receipt = Get-Content -LiteralPath (Join-Path $backend 'engine-build.json') -Raw | ConvertFrom-Json
if ($receipt.windowsMidiServices -isnot [bool] -or $receipt.windowsMidiServices -ne $MidiQualification.IsPresent) {
    throw 'Engine MIDI capability does not match the requested build profile.'
}
$lock.release.engine.windowsMidiServices = $receipt.windowsMidiServices
if (-not $lock.release.engine.windowsMidiServices) {
    $openApiPath = Join-Path $gui 'api\openapi-v1.json'
    $openApi = Get-Content -LiteralPath $openApiPath -Raw | ConvertFrom-Json
    foreach ($route in @('/api/v1/midi', '/api/v1/midi/configuration', '/api/v1/midi/clock', '/api/v1/midi/clock/learn')) {
        $openApi.paths.PSObject.Properties.Remove($route)
    }
    foreach ($name in @('MidiPatchbay', 'MidiConfiguration')) {
        $openApi.components.schemas.PSObject.Properties.Remove($name)
    }
    [IO.File]::WriteAllText($openApiPath, (($openApi | ConvertTo-Json -Depth 100) + "`n"), [Text.UTF8Encoding]::new($false))
    $schemaPath = Join-Path $gui 'api\schemas\api-v1.json'
    $schema = Get-Content -LiteralPath $schemaPath -Raw | ConvertFrom-Json
    $schema.oneOf = @($schema.oneOf | Where-Object { $_.'$ref' -notmatch '#/definitions/midi' })
    foreach ($name in @($schema.definitions.PSObject.Properties.Name | Where-Object { $_ -like 'midi*' })) {
        $schema.definitions.PSObject.Properties.Remove($name)
    }
    [IO.File]::WriteAllText($schemaPath, (($schema | ConvertTo-Json -Depth 100) + "`n"), [Text.UTF8Encoding]::new($false))
    Copy-Item -LiteralPath $openApiPath -Destination (Join-Path $engineBuild 'Release\openapi-v1.json') -Force
    Copy-Item -LiteralPath $schemaPath -Destination (Join-Path $engineBuild 'Release\schemas\api-v1.json') -Force
}
$files = @(
    @{ Path = 'artifacts/driver/TimoxVasio.dll'; Component = 'driver' },
    @{ Path = 'artifacts/backend/TimoxVirtualAsioEngine.exe'; Component = 'engine' },
    @{ Path = 'artifacts/backend/TimoxSsl12Module.exe'; Component = 'ssl12' },
    @{ Path = 'artifacts/backend/PwarAsioClient.exe'; Component = 'pwar' }
)
foreach ($file in $files) {
    $item = $lock.artifacts | Where-Object component -eq $file.Component | Select-Object -First 1
    if (-not $item) {
        $item = [pscustomobject]@{ path = $file.Path; repository = ''; component = $file.Component; revision = ''; sha256 = ''; sourcePath = ''; sizeBytes = 0 }
        $lock.artifacts += $item
    }
    $path = Join-Path $gui $file.Path
    $item.repository = 'timox/TimoxVasio'
    if ($file.Component -ne 'driver' -or -not $UsePinnedDriver) { $item.revision = $revision }
    $item.sha256 = (Get-FileHash -LiteralPath $path -Algorithm SHA256).Hash.ToLowerInvariant()
    $item.sizeBytes = (Get-Item -LiteralPath $path).Length
    $item.sourcePath = switch ($file.Component) {
        'driver' { 'build_driver_110/Release/TimoxVasio.dll' }
        'engine' { 'build_codex_110/Release/TimoxVirtualAsioEngine.exe' }
        'ssl12' { 'build_codex_110/Release/TimoxSsl12Module.exe' }
        'pwar' { "$relativeBuildRoot/pwar/Release/PwarAsioClient.exe" }
    }
}
$lock.release.driver.repository = 'timox/TimoxVasio'
$lock.release.driver.revision = ($lock.artifacts | Where-Object component -eq 'driver').revision
$lock.release.driver.sha256 = ($lock.artifacts | Where-Object component -eq 'driver').sha256
$lock.release.engine.repository = 'timox/TimoxVasio'
$lock.release.engine.revision = $revision
$lock.release | Add-Member -NotePropertyName ssl12Module -NotePropertyValue ([pscustomobject]@{
    optional = $true; defaultSelected = $false; executable = 'TimoxSsl12Module.exe'
}) -Force
$lock.release.guiVersion = (Get-Content -LiteralPath (Join-Path $gui 'package.json') -Raw | ConvertFrom-Json).version
$stable = $lock.release.guiVersion -eq $lock.release.productVersion
$lock.release.channel = if ($stable) { 'stable' } else { 'alpha' }
$lock.release.status = if ($stable) { "$($lock.release.productVersion)-release" } else { "$($lock.release.productVersion)-preview-not-released" }
$lock.release | Add-Member -NotePropertyName testOnly -NotePropertyValue (-not $stable) -Force
$lock.release.pwar.repository = 'timox/TimoxVasio'
$lock.release.pwar.revision = $revision
foreach ($schema in $lock.schemas) {
    $schema.sha256 = (Get-FileHash -LiteralPath (Join-Path $gui $schema.path) -Algorithm SHA256).Hash.ToLowerInvariant()
}
$lockJson = ($lock | ConvertTo-Json -Depth 20).Replace("`r`n", "`n")
[IO.File]::WriteAllText($lockPath, $lockJson + "`n", [Text.UTF8Encoding]::new($false))
$archiveScript = Join-Path $gui 'scripts\build-driver-archive.ps1'
& $archiveScript
if ($Package) {
    Write-Output "Preview components built from $revision; packaging the verified installer."
    # Build once. NSIS reads the same archive that we publish alongside Setup.
    # Keep it outside gui/build (packed in app.asar) and gui/dist (cleaned by builder).
    $sdkOut = Join-Path $repo "build/client-distribution/$revision/release"
    & (Join-Path $PSScriptRoot 'build-client-sdk.ps1') -Destination $sdkOut
    $archives = @(Get-ChildItem -LiteralPath $sdkOut -Filter 'TimoxVasio-SDK-*-win-x64.zip' -File)
    if ($archives.Count -ne 1) { throw 'Expected one verified client SDK archive.' }
    # Official, signed USBip installer for the virtual sound card option (pinned SHA-256 and signer).
    & (Join-Path $PSScriptRoot 'fetch-usbip-win2.ps1')
    $stage = Join-Path $repo 'build/installer-client'
    New-Item -ItemType Directory -Path $stage -ErrorAction Stop | Out-Null
    try {
        Expand-Archive -LiteralPath $archives[0].FullName -DestinationPath $stage
        $manifest = Get-Content -Raw -LiteralPath "$stage/manifest.json" | ConvertFrom-Json
        if ($manifest.revision -ne $revision -or
            (Get-FileHash "$stage/bin/TimoxConsole.exe").Hash -ne $manifest.consoleSHA256) {
            throw 'Unexpected console binary or SDK revision.'
        }
        Push-Location $gui
        try {
            Invoke-Checked 'npm' @('ci')
            Invoke-Checked 'npm' @('run', 'dist')
        } finally { Pop-Location }
        Copy-Item -LiteralPath $archives[0].FullName -Destination (Join-Path $gui 'dist')
    } finally { Remove-Item -LiteralPath $stage -Recurse -Force }
    Write-Output "Verified installer: $(Join-Path $gui "dist\TimoxVasio-$($lock.release.guiVersion)-Setup.exe")"
} else {
    Write-Output "Preview components built from $revision. Artifacts and API schemas are staged in gui; commit them before packaging."
}
