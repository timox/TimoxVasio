param(
    [string]$BuildRoot,
    [string]$MidiWinmd = $env:TIMOX_MIDI2_WINMD,
    [string]$CppWinrt = $env:TIMOX_CPPWINRT,
    [string]$CppWinrtHeaders = $env:TIMOX_CPPWINRT_HEADERS,
    [switch]$Package
)

$ErrorActionPreference = 'Stop'
$repo = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$gui = Join-Path $repo 'gui'
$lockPath = Join-Path $gui 'artifacts.lock.json'
$lock = Get-Content -LiteralPath $lockPath -Raw | ConvertFrom-Json
foreach ($input in @(
    @{ Path = $MidiWinmd; Hash = $lock.buildInputs.windowsMidiMetadata.sha256; Name = 'MIDI WinMD' },
    @{ Path = $CppWinrt; Hash = $lock.buildInputs.cppwinrt.sha256; Name = 'cppwinrt.exe' }
)) {
    if (-not $input.Path -or -not (Test-Path -LiteralPath $input.Path -PathType Leaf) -or
        (Get-FileHash -LiteralPath $input.Path -Algorithm SHA256).Hash -ne $input.Hash) {
        throw "Missing or unpinned $($input.Name). See docs/BUILD_UNIFIED_PREVIEW.md."
    }
}
$midiOptions = @('-DTIMOX_ENABLE_WINDOWS_MIDI_SERVICES=ON',
    "-DTIMOX_MIDI2_WINMD=$MidiWinmd", "-DTIMOX_CPPWINRT=$CppWinrt")
if ($CppWinrtHeaders) { $midiOptions += "-DTIMOX_CPPWINRT_HEADERS=$CppWinrtHeaders" }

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
Invoke-Checked 'cmake' (@('-S', $repo, '-B', $driverBuild) + $toolchain + @('-DVASIO_BUILD_DRIVERS=ON'))
Invoke-Checked 'cmake' @('--build', $driverBuild, '--config', 'Release', '--target', 'TimoxVasio')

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
foreach ($name in @('Windows.Devices.Midi2.dll', 'Windows.Devices.Midi2.pri')) {
    $input = $lock.artifacts | Where-Object path -eq "artifacts/backend/$name" | Select-Object -First 1
    if (-not $input) { throw "Missing pinned Windows MIDI runtime: $name" }
    $source = Join-Path $gui $input.path
    $hash = (Get-FileHash -LiteralPath $source -Algorithm SHA256).Hash.ToLowerInvariant()
    if ($hash -ne $input.sha256) { throw "Pinned Windows MIDI runtime changed: $name" }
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
    $item.revision = $revision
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
$lock.release.driver.revision = $revision
$lock.release.driver.sha256 = ($lock.artifacts | Where-Object component -eq 'driver').sha256
$lock.release.engine.repository = 'timox/TimoxVasio'
$lock.release.engine.revision = $revision
$lock.release.engine.windowsMidiServices = $true
$lock.release | Add-Member -NotePropertyName ssl12Module -NotePropertyValue ([pscustomobject]@{
    optional = $true; defaultSelected = $false; executable = 'TimoxSsl12Module.exe'
}) -Force
$lock.release.guiVersion = (Get-Content -LiteralPath (Join-Path $gui 'package.json') -Raw | ConvertFrom-Json).version
$lock.release | Add-Member -NotePropertyName testOnly -NotePropertyValue $true -Force
$lock.release.qualification.windowsMidiBackend = 'optional-at-runtime'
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
    Push-Location $gui
    try {
        Invoke-Checked 'npm' @('ci')
        Invoke-Checked 'npm' @('run', 'dist')
    } finally {
        Pop-Location
    }
    $guiVersion = (Get-Content -LiteralPath (Join-Path $gui 'package.json') -Raw | ConvertFrom-Json).version
    Write-Output "Verified test installer: $(Join-Path $gui "dist\TimoxVasio-$guiVersion-test-preview.exe")"
} else {
    Write-Output "Preview components built from $revision. Artifacts and API schemas are staged in gui; commit them before packaging."
}
