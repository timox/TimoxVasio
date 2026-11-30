const { execFile } = require('node:child_process');
const path = require('node:path');
const { promisify } = require('node:util');

const run = promisify(execFile);
const listProcesses = String.raw`
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$sessionId = [Diagnostics.Process]::GetCurrentProcess().SessionId
function Get-Ssl360Process {
    foreach ($name in 'SSL360Gui', 'SSL360Core') {
        Get-Process -Name $name -ErrorAction SilentlyContinue |
            Where-Object { $_.SessionId -eq $sessionId }
    }
}
`;

const findLaunchers = String.raw`
Import-Module (Join-Path $PSHOME 'Modules\Microsoft.PowerShell.Security')
$runKey = 'HKLM:\SOFTWARE\Microsoft\Windows\CurrentVersion\Run'
$registeredCore = Get-ItemPropertyValue -LiteralPath $runKey -Name 'SSL360Core' -ErrorAction SilentlyContinue
$directory = if ($registeredCore -match '^\s*"?(?<core>[a-z]:\\[^"\r\n]+\\SSL360Core\.exe)"?\s*$') {
    Split-Path -LiteralPath $Matches.core
} else {
    Join-Path ([Environment]::GetFolderPath('ProgramFiles')) 'Solid State Logic\SSL 360'
}
$corePath = Join-Path $directory 'SSL360Core.exe'
$guiPath = Join-Path $directory 'SSL360Gui.exe'
foreach ($file in $corePath, $guiPath) {
    if (!(Test-Path -LiteralPath $file -PathType Leaf)) { throw "SSL 360 executable is missing: $file" }
    $signature = Get-AuthenticodeSignature -LiteralPath $file
    if ($signature.Status -ne 'Valid' -or $signature.SignerCertificate.Subject -notmatch '(^|,\s*)CN=Solid State Logic UK Ltd(,|$)') {
        throw "Could not verify the Solid State Logic signature: $file"
    }
}
`;

const startProcesses = String.raw`
if (@(Get-Ssl360Process).Count -eq 0) {
    Start-Process -FilePath $corePath -WorkingDirectory $directory -WindowStyle Hidden
    Start-Process -FilePath $guiPath -WorkingDirectory $directory
    $started = $true
    for ($attempt = 0; $attempt -lt 20; $attempt++) {
        if (@(Get-Ssl360Process | Select-Object -ExpandProperty ProcessName -Unique).Count -eq 2) { break }
        Start-Sleep -Milliseconds 250
    }
}
`;
const stopProcesses = String.raw`
foreach ($process in Get-Ssl360Process) {
    try {
        if ($process.HasExited) { continue }
        if ($process.VersionInfo.CompanyName -ne 'Solid State Logic') { continue }
        if ($process.ProcessName -eq 'SSL360Gui' -and $process.CloseMainWindow() -and $process.WaitForExit(2000)) { continue }
        if (!$process.HasExited) {
            $process.Kill()
            $null = $process.WaitForExit(2000)
        }
    } catch { } # Report any surviving process below.
}
`;

async function ssl360Processes(action = 'status') {
    if (process.platform !== 'win32') return { processes: [], started: false };
    const powershell = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    const script = listProcesses + '\n$started = $false\n' + (action === 'restart' ? findLaunchers : '') +
        (action === 'stop' || action === 'restart' ? stopProcesses : '') + (action === 'restart' ? startProcesses : '') +
        `ConvertTo-Json -Compress -InputObject @{ started = $started; processes = @(Get-Ssl360Process | Select-Object -ExpandProperty ProcessName -Unique | ForEach-Object { $_ + '.exe' }) }`;
    try {
        const { stdout } = await run(powershell,
            ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')],
            { windowsHide: true, timeout: 30000 });
        return JSON.parse(stdout);
    } catch (error) {
        const detail = /(?:SSL 360 executable is missing|Could not verify the Solid State Logic signature):[^\r\n<]*/.exec(error.stderr || '');
        throw new Error(detail?.[0] || `Windows could not ${action === 'status' ? 'check' : action} SSL 360°.`, { cause: error });
    }
}

module.exports = { ssl360Processes };
