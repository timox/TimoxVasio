param([Parameter(Mandatory = $true)][string]$InstallRoot)

$ErrorActionPreference = 'Stop'
$root = [IO.Path]::GetFullPath($InstallRoot)
$executables = @(
    'TimoxVasio.exe',
    'bin\TimoxConsole.exe',
    'resources\backend\TimoxVirtualAsioEngine.exe',
    'resources\backend\midi\TimoxMidiModule.exe',
    'resources\backend\PwarAsioClient.exe',
    'resources\ssl12\TimoxSsl12Module.exe'
)
foreach ($relativePath in $executables) {
    $expectedPath = Join-Path $root $relativePath
    $name = [IO.Path]::GetFileNameWithoutExtension($expectedPath)
    foreach ($process in @(Get-Process -Name $name -ErrorAction SilentlyContinue)) {
        if (!$process.HasExited -and [string]::Equals($process.Path, $expectedPath, [StringComparison]::OrdinalIgnoreCase)) {
            Stop-Process -InputObject $process -Force
            if (!$process.HasExited) { Wait-Process -InputObject $process -Timeout 8 }
        }
    }
}
