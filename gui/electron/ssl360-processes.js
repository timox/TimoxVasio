const { execFile } = require('node:child_process');
const fs = require('node:fs/promises');
const path = require('node:path');
const { promisify } = require('node:util');

const run = promisify(execFile);
const listProcesses = String.raw`
$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
$sessionId = [Diagnostics.Process]::GetCurrentProcess().SessionId
$events = [System.Collections.Generic.List[object]]::new()
function Add-Ssl360Event($level, $message) { $events.Add(@{ level = $level; message = $message }) }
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
    $core = Start-Process -FilePath $corePath -WorkingDirectory $directory -WindowStyle Hidden -PassThru
    Add-Ssl360Event 'info' "Launched SSL360Core.exe (PID $($core.Id))."
    $gui = Start-Process -FilePath $guiPath -WorkingDirectory $directory -PassThru
    Add-Ssl360Event 'info' "Launched SSL360Gui.exe (PID $($gui.Id))."
    $started = $true
    for ($attempt = 0; $attempt -lt 20; $attempt++) {
        if (@(Get-Ssl360Process | Select-Object -ExpandProperty ProcessName -Unique).Count -eq 2) { break }
        Start-Sleep -Milliseconds 250
    }
}
`;
const stopProcesses = String.raw`
foreach ($process in Get-Ssl360Process) {
    $target = "$($process.ProcessName).exe (PID $($process.Id))"
    try {
        if ($process.HasExited) { continue }
        $file = $process.Path
        if ([IO.Path]::GetFileName($file) -ne "$($process.ProcessName).exe" -or
            [Diagnostics.FileVersionInfo]::GetVersionInfo($file).CompanyName -ne 'Solid State Logic') {
            Add-Ssl360Event 'warning' "Could not identify $target as a Solid State Logic executable."
            continue
        }
        if ($process.ProcessName -eq 'SSL360Gui' -and $process.CloseMainWindow() -and $process.WaitForExit(2000)) {
            Add-Ssl360Event 'info' "Closed $target through its main window."
            continue
        }
        if (!$process.HasExited) {
            $process.Kill()
            if ($process.WaitForExit(2000)) { Add-Ssl360Event 'info' "Terminated $target." }
            else { Add-Ssl360Event 'warning' "Timed out waiting for $target to exit." }
        }
    } catch { Add-Ssl360Event 'error' "Could not stop $target. $($_.Exception.GetBaseException().Message)" }
}
`;

async function ssl360Processes(action = 'status') {
    if (process.platform !== 'win32') return { processes: [], started: false, events: [] };
    const powershell = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    const script = listProcesses + '\n$started = $false\n$errorMessage = $null\ntry {\n' + (action === 'restart' ? findLaunchers : '') +
        (action === 'stop' || action === 'restart' ? stopProcesses : '') + (action === 'restart' ? startProcesses : '') +
        '\n} catch { $errorMessage = $_.Exception.GetBaseException().Message }\n' +
        `ConvertTo-Json -Compress -InputObject @{ started = $started; error = $errorMessage; events = $events; processes = @(Get-Ssl360Process | Select-Object -ExpandProperty ProcessName -Unique | ForEach-Object { $_ + '.exe' }) }`;
    try {
        const { stdout } = await run(powershell,
            ['-NoProfile', '-NonInteractive', '-EncodedCommand', Buffer.from(script, 'utf16le').toString('base64')],
            { windowsHide: true, timeout: 30000 });
        return JSON.parse(stdout);
    } catch (error) {
        const detail = error.code ? ` (${error.code})` : '';
        throw new Error(`Windows could not ${action === 'status' ? 'check' : action} SSL 360°${detail}.`, { cause: error });
    }
}

async function writeSsl360Log(file, level, message) {
    await fs.mkdir(path.dirname(file), { recursive: true });
    const entry = { timestamp: new Date().toISOString(), level, component: 'ssl360', message };
    await fs.appendFile(file, JSON.stringify(entry) + '\n');
}

async function readSsl360Log(file, limit) {
    const log = await fs.readFile(file, 'utf8').catch(error => {
        if (error.code !== 'ENOENT') throw error;
        return '';
    });
    return log.split('\n').flatMap(line => {
        try {
            const entry = JSON.parse(line);
            return typeof entry?.timestamp === 'string' && typeof entry.message === 'string' ? [entry] : [];
        } catch { return []; }
    }).slice(-limit);
}

module.exports = { ssl360Processes, writeSsl360Log, readSsl360Log };
