param(
    [Parameter(Mandatory = $true)][string]$DriverPath,
    [Parameter(Mandatory = $true)][ValidatePattern('^[a-fA-F0-9]{64}$')][string]$ExpectedSha256
)
$ErrorActionPreference = 'Stop'
try {
    if ([System.IO.File]::Exists($DriverPath)) {
        $stream = [System.IO.File]::OpenRead($DriverPath)
        $sha = [System.Security.Cryptography.SHA256]::Create()
        try { $actual = [BitConverter]::ToString($sha.ComputeHash($stream)).Replace('-', '') }
        finally { $stream.Dispose(); $sha.Dispose() }
        if ($actual -eq $ExpectedSha256) { exit 0 }
    }
} catch { [Console]::Error.WriteLine($_.Exception.Message) }
exit 1
