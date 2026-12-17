# CI only. Run from the isolated Release directory on the Windows runner.
$ErrorActionPreference = 'Stop'
$engine = Start-Process ./TimoxVirtualAsioEngine.exe -PassThru -NoNewWindow -RedirectStandardOutput engine-out.txt
try {
    for ($i = 0; $i -lt 100; ++$i) {
        if ($engine.HasExited) { throw 'Engine exited during startup' }
        $ready = Get-Content engine-out.txt | Where-Object { $_ -match '"api.ready"' } | Select-Object -First 1
        if ($ready) { break }
        Start-Sleep -Milliseconds 200
    }
    if (!$ready) { throw 'API did not start' }
    $base = "http://127.0.0.1:$(($ready | ConvertFrom-Json).port)/api/v1"
    for ($i = 0; $i -lt 100; ++$i) {
        $state = Invoke-RestMethod "$base/state" -TimeoutSec 5
        if ($state.capabilities.midiModule -ne 'starting') { break }
        Start-Sleep -Milliseconds 200
    }
    if (!$state.capabilities.midiPatchbay) { throw "MIDI module unavailable: $($state.capabilities.midiModule)" }
    $snapshot = Invoke-RestMethod "$base/midi?observe=1" -TimeoutSec 15
    if ($null -eq $snapshot.configuration) { throw 'No snapshot from companion' }
    if ($snapshot.supportsRouteActions -ne $true) { throw "Missing MIDI route actions" }
    $invalid = '{"virtualPorts":[{"id":"test","name":"Test"}],"routes":[]}'
    $response = Invoke-WebRequest "$base/midi/configuration" -Method Put -ContentType 'application/json' -Body $invalid -SkipHttpErrorCheck
    if ($response.StatusCode -ne 400 -or ($response.Content | ConvertFrom-Json).code -ne 'INVALID_MIDI_CONFIGURATION') {
        throw 'Loopback request was not rejected by the MIDI API'
    }
    $children = @(Get-CimInstance Win32_Process -Filter "ParentProcessId = $($engine.Id) AND Name = 'TimoxMidiModule.exe'")
    if ($children.Count -ne 1) { throw 'Expected one MIDI companion' }
    Stop-Process -Id $children[0].ProcessId -Force
    Wait-Process -Id $children[0].ProcessId -Timeout 5 -ErrorAction SilentlyContinue
    $state = Invoke-RestMethod "$base/state" -TimeoutSec 5
    if (!$state.engine -or $state.capabilities.midiPatchbay -or $state.capabilities.midiModule -ne 'stopped') {
        throw 'Engine did not isolate the MIDI failure'
    }
    $response = Invoke-WebRequest "$base/midi" -SkipHttpErrorCheck -TimeoutSec 5
    if ($response.StatusCode -ne 503) { throw 'Expected MIDI unavailable' }
    Write-Output 'Audio API still available after MIDI exit'
} finally {
    if (!$engine.HasExited) { $engine.Kill($true); $engine.WaitForExit() }
}
