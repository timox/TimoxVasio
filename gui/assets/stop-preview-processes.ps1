param(
    [Parameter(Mandatory = $true)][string]$InstallRoot,
    [string]$DriverPath,
    [switch]$StopAllTimox,
    [switch]$StopPwarOnly
)

$root = [IO.Path]::GetFullPath($InstallRoot).TrimEnd([char]92) + [char]92
if ($StopPwarOnly) {
    $module = Join-Path $root 'resources\backend\PwarAsioClient.exe'
    $installedClients = Get-CimInstance Win32_Process -Filter "Name = 'PwarAsioClient.exe'" -ErrorAction Stop |
        Where-Object { [string]::Equals($_.ExecutablePath, $module, [StringComparison]::OrdinalIgnoreCase) }
    foreach ($client in $installedClients) {
        $process = Get-Process -Id $client.ProcessId -ErrorAction SilentlyContinue
        if ($process -and !$process.HasExited -and
            [string]::Equals($process.Path, $module, [StringComparison]::OrdinalIgnoreCase)) {
            Stop-Process -InputObject $process -Force -ErrorAction Stop
            Wait-Process -InputObject $process -Timeout 5 -ErrorAction Stop
        }
    }
    exit 0
}
if (!$DriverPath) { throw 'DriverPath is required when stopping the audio installation.' }
# Release ASIO clients first; otherwise the engine or DLL cannot be replaced.
Get-Process |
    ForEach-Object {
        try {
            if ($_.Modules.FileName -contains $DriverPath) {
                Stop-Process -Id $_.Id -Force -ErrorAction SilentlyContinue
            }
        } catch { }
    }
Get-CimInstance Win32_Process -Filter "Name = 'TimoxVasio.exe' OR Name = 'TimoxVSSC.exe' OR Name = 'Timox VASIO Control.exe' OR Name = 'TimoxVirtualAsioEngine.exe'" |
    Where-Object { $StopAllTimox -or ($_.ExecutablePath -and $_.ExecutablePath.StartsWith($root, [StringComparison]::OrdinalIgnoreCase)) } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }
