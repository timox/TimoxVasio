param([Parameter(Mandatory)][string]$Destination)
$ErrorActionPreference = 'Stop'
$repo = (Resolve-Path (Join-Path $PSScriptRoot '..')).Path
$revision = (git -C $repo rev-parse HEAD).Trim()
if ($LASTEXITCODE -ne 0) { throw 'Cannot identify SDK source revision.' }
$changes = git -C $repo status --porcelain -- sdk/client examples/sdk-console examples/sdk-proof include src cmake api vendor/nlohmann vendor/cpp-httplib scripts/package-client-sdk.cmake
if ($LASTEXITCODE -ne 0 -or $changes) { throw 'Commit SDK source changes before building the distribution.' }
$build = Join-Path $repo "build/client-distribution/$revision"
$dest = [IO.Path]::GetFullPath($Destination)
function Invoke-SdkBuildStep([string]$Tool, [string[]]$Params) {
    & $Tool @Params
    if ($LASTEXITCODE -ne 0) { throw "$Tool failed with exit code $LASTEXITCODE" }
}
Invoke-SdkBuildStep cmake @('-S', "$repo/examples/sdk-console", '-B', $build, '-A', 'x64')
Invoke-SdkBuildStep cmake @('--build', $build, '--config', 'Release')
Invoke-SdkBuildStep ctest @('--test-dir', $build, '-C', 'Release', '--output-on-failure')
Push-Location $build
try {
    Invoke-SdkBuildStep cmake @("-DCONSOLE=$build/Release/TimoxConsole.exe", "-DDEST=$dest", '-P', "$repo/scripts/package-client-sdk.cmake")
    # Rebuild from the extracted archive, without a path to the checkout.
    $source = "$build/sdk-stage-$revision/verify"
    foreach ($sample in @('sdk-console', 'sdk-proof')) {
        $out = "$build/offline-$sample"
        Invoke-SdkBuildStep cmake @('-S', "$source/examples/$sample", '-B', $out, '-A', 'x64')
        Invoke-SdkBuildStep cmake @('--build', $out, '--config', 'Release')
        Invoke-SdkBuildStep ctest @('--test-dir', $out, '-C', 'Release', '--output-on-failure')
    }
} finally { Pop-Location }
