param([string]$Work,[int]$Rate,[int]$OwnerPid,[guid]$Instance)
$ErrorActionPreference='Stop'
. "$PSScriptRoot/session.ps1" -Mode Functions -Session $Work -Send 1 -ReturnPair 1 -ApiPort 52525
$children=@()
$cables=@()
$owner=Get-Process -Id $OwnerPid
$null=$owner.Handle
$prefix="com.timoxvasio.scfx.vst.$($Instance.ToString('N'))."

function Set-Instance($Client,[int]$Index) {
    if (!$Client -or !$Client.routingProcessStart -or $Client.routingProcessStart -eq '0') {
        throw 'TimoxVasio 1.3.2 multi-instance API required.'
    }
    if ($Client.routingInstance -eq "slot$Index") {return}
    $body=@{pid=$Client.pid;processStart=$Client.routingProcessStart;index=$Index} | ConvertTo-Json -Compress
    $null=Invoke-RestMethod "$base/application-instances" -Method Put -ContentType application/json -Body $body -TimeoutSec 3 -UseBasicParsing
}
function Reserve($Client,[int]$First) {
    for ($i=0;$i -lt 128;$i++) {
        $n=1+(($First-1+$i)%65535)
        $stem="virtual:TimoxVasio:app:$($Client.processName.ToLowerInvariant()):slot$($n):"
        $state=Get-State
        $unrelated=$state.configuredRoutes | Where-Object {
            !$_.id.StartsWith($prefix) -and ($_.sourceEndpointId.StartsWith($stem) -or $_.destinationEndpointId.StartsWith($stem))
        }
        if ($unrelated) {continue}
        try {Set-Instance $Client $n;return $n}
        catch {if (!$_.Exception.Response -or [int]$_.Exception.Response.StatusCode -ne 409) {throw}}
    }
    throw 'No free TimoxVasio instance slot.'
}
try {
    Write-Session status 'Waiting for TimoxVasio...'
    $initial=Wait-For {try {$state=Get-State;if(Get-Client $state $PID powershell.exe){$state}}catch {}} 'TimoxVasio engine unavailable.'
    if ($initial.engine.sampleRate -ne $Rate){throw "DAW rate $Rate Hz; TimoxVasio rate $($initial.engine.sampleRate) Hz."}
    $bridge=Get-Client $initial $PID powershell.exe
    $bridgeBirth=$bridge.routingProcessStart
    $first=1+([BitConverter]::ToUInt16($Instance.ToByteArray(),0)%65535)
    $bridgeSlot=Reserve $bridge $first
    Write-Session claimed $bridgeSlot
    $dir=Get-ChildItem -LiteralPath $env:ProgramFiles -Directory -Filter 'SuperCollider-*' | Where-Object {
        $_.Name -match '^SuperCollider-[\d.]+$' -and (Test-Path "$($_.FullName)/sclang.exe") -and (Test-Path "$($_.FullName)/scsynth.exe")
    } | Sort-Object {[version]($_.Name -replace '^SuperCollider-','')} -Descending | Select-Object -First 1 -ExpandProperty FullName
    if (!$dir){throw 'SuperCollider missing from Program Files.'}
    Write-Session status 'Starting SuperCollider...'
    $port=Get-FreePort
    $audio=Start-Hidden "$dir/scsynth.exe" @('-u',$port,'-l',1,'-B','127.0.0.1','-H','ASIO : TimoxVasio','-i',2,'-o',2,'-S',$Rate) scsynth
    $children+=$audio
    $peer=Wait-For {Get-Client (Get-State) $audio.Id scsynth.exe} 'scsynth did not open TimoxVasio.'
    $peerBirth=$peer.routingProcessStart
    $scSlot=Reserve $peer $first
    $langPort=Get-FreePort
    $language=Start-Hidden "$dir/sclang.exe" @('-a','--include-path',"$dir/SCClassLibrary",'--include-path',
        "$PSScriptRoot/SystemOverwrites",'-D','-u',$langPort,"$PSScriptRoot/fx.scd",$Session,$port) sclang
    $children+=$language
    $null=Wait-For {
        if(Test-Path "$Session/error-1"){throw (Get-Content "$Session/error-1" -Raw)}
        (Test-Path "$Session/ok-1") -and (Test-Path "$Session/transport-ready")
    } 'SC effect or TimoxVasio transport did not start.'
    $state=Get-State
    $bridge=Get-Client $state $PID powershell.exe
    $peer=Get-Client $state $audio.Id scsynth.exe
    if($bridge.routingProcessStart -ne $bridgeBirth -or $peer.routingProcessStart -ne $peerBirth -or
        $bridge.routingInstance -ne "slot$bridgeSlot" -or $peer.routingInstance -ne "slot$scSlot"){throw 'Instance claim lost.'}
    $cables=@(Get-Cables $bridge $peer $scSlot)
    foreach($c in $cables){$c.stable.id=$prefix+($c.stable.id -replace '^com\.timoxvasio\.scfx\.\d+\.','')}
    Update-Routes $cables $false
    while ($true) {
        Check-Session
        try {
            $state=Get-State
            $bridge=Get-Client $state $PID powershell.exe
            $peer=Get-Client $state $audio.Id scsynth.exe
            if($bridge.routingProcessStart -ne $bridgeBirth -or $peer.routingProcessStart -ne $peerBirth){throw 'ASIO clients changed.'}
            Set-Instance $bridge $bridgeSlot
            Set-Instance $peer $scSlot
            $active=@($cables | Where-Object {
                $c=$_; $state.routes | Where-Object { $_.id -eq $c.stable.id -and !$_.mute -and (Owns $_ $c) }
            })
            if ($active.Count -eq 4 -and $state.engine.sampleRate -eq $Rate) {
                Write-Session routing '1 1';Write-Session status "Running - scsynth 127.0.0.1:$port"
            } else {Write-Session routing '0 0';Write-Session status 'Bypassed - routing or sample rate changed.'}
        } catch {Write-Session routing '0 0';Write-Session status ('Bypassed - '+$_.Exception.Message)}
        for($i=0;$i -lt 8;$i++){Start-Sleep -Milliseconds 150;Check-Session}
    }
} catch {$result=$_.Exception.Message}
finally {
    if($cables.Count){try {Update-Routes $cables $true} catch {$result+=' Route cleanup: '+$_.Exception.Message}}
    foreach($child in $children){if(!$child.HasExited){$child.Kill();$null=$child.WaitForExit(3000)};$child.Dispose()}
    Write-Session done $result
}
