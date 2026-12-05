param(
    [ValidateSet('Launch','Run','Functions')][string]$Mode,
    [string]$Session, [int]$Send, [int]$ReturnPair, [int]$ApiPort, [int]$Preset,
    [int]$RenoisePid, [string]$RenoiseStart
)
$ErrorActionPreference = 'Stop'
$base = "http://127.0.0.1:$ApiPort/api/v1"
function Write-Session($Name, $Text) {
    [IO.File]::WriteAllText((Join-Path $Session $Name), [string]$Text, [Text.UTF8Encoding]::new($false))
}
function Get-State { Invoke-RestMethod "$base/state" -TimeoutSec 3 -UseBasicParsing }
function Get-Client($State, $Id, $Name) {
    $driver = $State.virtualDrivers | Where-Object id -eq TimoxVasio
    $driver.clients | Where-Object { $_.pid -eq $Id -and $_.processName -eq $Name }
}
function Endpoint($Client,$Direction,$Channel,[bool]$Stable) {
    $owner = [string]$Client.pid
    if ($Stable) {
        $owner = 'app:' + $Client.processName.ToLowerInvariant()
        if ($Client.routingInstance) { $owner += ':' + $Client.routingInstance }
    }
    "virtual:TimoxVasio:${owner}:${Direction}:$Channel"
}
function Get-Cables($HostClient,$Peer,$Slot) {
    foreach ($side in 0,1) {
        foreach ($leg in 'send','return') {
            if ($leg -eq 'send') { $from=$HostClient; $to=$Peer; $out=$Send+$side; $inCh=1+$side }
            else { $from=$Peer; $to=$HostClient; $out=1+$side; $inCh=$ReturnPair+$side }
            if ($from.outputChannels -notcontains $out -or $to.inputChannels -notcontains $inCh) {
                throw "ASIO channel unavailable on $leg ($out -> $inCh)."
            }
            $stable=@{id="com.timoxvasio.scfx.$Slot.$leg.$side"; sourceEndpointId=(Endpoint $from output $out $true);
                destinationEndpointId=(Endpoint $to input $inCh $true); gainDb=0; mute=$false}
            [pscustomobject]@{stable=$stable; source=(Endpoint $from output $out $false); destination=(Endpoint $to input $inCh $false)}
        }
    }
}
function Owns($Route,$Cable) {
    ($Route.sourceEndpointId -eq $Cable.stable.sourceEndpointId -and $Route.destinationEndpointId -eq $Cable.stable.destinationEndpointId) -or
    ($Route.sourceEndpointId -eq $Cable.source -and $Route.destinationEndpointId -eq $Cable.destination)
}
function Get-Change($State,$Cables,[bool]$Remove) {
    $routes = [Collections.ArrayList]::new()
    foreach ($route in $State.configuredRoutes) {
        $owned = $Cables | Where-Object { $_.stable.id -eq $route.id -and (Owns $route $_) }
        if (!$Remove -or !$owned) { [void]$routes.Add($route) }
    }
    if (!$Remove) {
        foreach ($c in $Cables) {
            foreach ($r in @($State.configuredRoutes)+@($State.routes)) {
                if ($r.id -eq $c.stable.id) {
                    if (!(Owns $r $c)) { throw "Route ID already used: $($r.id)" }
                } elseif ($r.destinationEndpointId -in $c.destination,$c.stable.destinationEndpointId) {
                    throw "Input already routed by $($r.id)"
                }
            }
            if ($c.stable.id -notin $routes.id) { [void]$routes.Add($c.stable) }
        }
    }
    if ($routes.Count -ne $State.configuredRoutes.Count) {
        if ($null -eq $State.configurationRevision) {throw 'Configuration revision unavailable.'}
        @{routes=$routes.ToArray();expectedConfigurationRevision=$State.configurationRevision;physicalDriverId=$State.engine.physicalDriverId;
          sampleRate=$State.engine.sampleRate;bufferFrames=$State.engine.bufferFrames}
    }
}
function Apply-Change($Payload) {
    $ws=[Net.WebSockets.ClientWebSocket]::new()
    $deadline=[Threading.CancellationTokenSource]::new(8000)
    try {
        $ws.Options.AddSubProtocol('vasio.api.v1')
        [void]$ws.ConnectAsync("ws://127.0.0.1:$ApiPort/api/v1/ws",$deadline.Token).GetAwaiter().GetResult()
        $id=[guid]::NewGuid().ToString()
        $json=@{id=$id;command='configuration.apply';payload=$Payload} | ConvertTo-Json -Compress -Depth 15
        $data=[ArraySegment[byte]]::new([Text.Encoding]::UTF8.GetBytes($json))
        [void]$ws.SendAsync($data,'Text',$true,$deadline.Token).GetAwaiter().GetResult()
        $buf=[byte[]]::new(8192)
        do {
            $stream=[IO.MemoryStream]::new()
            try {
                do {
                    $part=$ws.ReceiveAsync([ArraySegment[byte]]::new($buf),$deadline.Token).GetAwaiter().GetResult()
                    if ($part.MessageType -eq 'Close' -or $stream.Length -gt 4194304){throw 'TimoxVasio connection closed or response too large.'}
                    $stream.Write($buf,0,$part.Count)
                } until ($part.EndOfMessage)
                $reply=[Text.Encoding]::UTF8.GetString($stream.ToArray()) | ConvertFrom-Json
            } finally { $stream.Dispose() }
        } until ($reply.id -eq $id)
        if (!$reply.success) {throw "$($reply.error.code): $($reply.error.message)"}
    } finally {$deadline.Dispose();$ws.Dispose()}
}
function Update-Routes($Cables,[bool]$Remove) {
    for ($i=0;$i -lt 3;$i++) {
        $change=Get-Change (Get-State) $Cables $Remove
        if (!$change) {return}
        try {Apply-Change $change;return} catch {if ($i -eq 2 -or $_ -notmatch 'CONFIGURATION_CONFLICT'){throw}}
    }
}
function Get-FreePort {
    $udp=[Net.Sockets.UdpClient]::new([Net.IPEndPoint]::new([Net.IPAddress]::Loopback,0))
    try {$udp.Client.LocalEndPoint.Port} finally {$udp.Dispose()}
}
function Check-Session {
    if ($owner.HasExited -or (Test-Path -LiteralPath "$Session/stop")) {throw 'Stopped.'}
    foreach ($child in $children) {if ($child.HasExited){throw "$($child.ProcessName) exited."}}
}
function Wait-For($Check,$TimeoutMessage) {
    $until=[DateTime]::UtcNow.AddSeconds(35)
    do {
        Check-Session
        $value=& $Check
        if ($value){return $value}
        Start-Sleep -Milliseconds 200
    } while ([DateTime]::UtcNow -lt $until)
    throw $TimeoutMessage
}
function Claim($Peer) {
    if ($Peer.routingProcessStart -ne $birth) {throw 'SC ASIO instance changed.'}
    if ($Peer.routingInstance -ne "slot$slot") {
        $body=@{pid=$Peer.pid;processStart=$birth;index=$slot} | ConvertTo-Json -Compress
        $null=Invoke-RestMethod "$base/application-instances" -Method Put -ContentType application/json -Body $body -TimeoutSec 3 -UseBasicParsing
    }
}
function Start-Hidden($Exe,$Argv,$Log) {
    $quoted=($Argv | ForEach-Object {'"'+$_+'"'}) -join ' '
    Start-Process -FilePath $Exe -WorkingDirectory (Split-Path $Exe) -ArgumentList $quoted -PassThru -WindowStyle Hidden -RedirectStandardOutput "$Session/$Log.log" -RedirectStandardError "$Session/$Log-error.log"
}
if ($Mode -eq 'Functions'){return}
$children=@()
$cables=@()
try {
    if ($Preset -lt 1 -or $Preset -gt 65535 -or $ApiPort -lt 1 -or $ApiPort -gt 65535 -or $Send -lt 1 -or $Send -gt 255 -or $ReturnPair -lt 1 -or $ReturnPair -gt 255 -or !($Send%2) -or !($ReturnPair%2)){throw 'Invalid SC FX session settings.'}
    if ($Mode -eq 'Launch') {
        $p=Get-CimInstance Win32_Process -Filter "ProcessId=$PID"
        for($i=0;$p -and $p.Name -ne 'Renoise.exe' -and $i -lt 12;$i++){
            $p=Get-CimInstance Win32_Process -Filter ("ProcessId="+$p.ParentProcessId)
        }
        if (!$p -or $p.Name -ne 'Renoise.exe'){throw 'Cannot identify Renoise.'}
        $stamp=(Get-Process -Id $p.ProcessId).StartTime.ToFileTimeUtc()
        $null=Start-Hidden "$PSHOME/powershell.exe" @('-NoProfile','-NonInteractive','-ExecutionPolicy','Bypass','-File',$PSCommandPath,'Run',$Session,$Send,$ReturnPair,$ApiPort,$Preset,$p.ProcessId,$stamp) 'launcher'
        return
    }
    $owner=Get-Process -Id $RenoisePid
    if ($owner.ProcessName -ne 'Renoise' -or $owner.StartTime.ToFileTimeUtc().ToString() -ne $RenoiseStart){throw 'Renoise process changed.'}
    $null=$owner.Handle
    Write-Session status 'Waiting for TimoxVasio...'
    $initial=Wait-For {try {$state=Get-State; if(Get-Client $state $RenoisePid Renoise.exe){$state}} catch {}} 'Renoise ASIO or TimoxVasio unavailable.'
    $hostClient=Get-Client $initial $RenoisePid Renoise.exe
    if ($null -eq $hostClient.routingInstance){throw 'TimoxVasio 1.3.2 stable required.'}
    $sha=[Security.Cryptography.SHA256]::Create()
    try {$hash=$sha.ComputeHash([Text.Encoding]::UTF8.GetBytes("com.timoxvasio.scfx/"+$hostClient.routingInstance))} finally {$sha.Dispose()}
    $slot=1+(([uint64][BitConverter]::ToUInt32($hash,0)+$Preset-1)%65535)
    $scdir=Get-ChildItem -LiteralPath $env:ProgramFiles -Directory -Filter 'SuperCollider-*' | Where-Object {
        $_.Name -match '^SuperCollider-[\d.]+$' -and (Test-Path "$($_.FullName)/sclang.exe") -and (Test-Path "$($_.FullName)/scsynth.exe")
    } | Sort-Object {[version]($_.Name -replace '^SuperCollider-','')} -Descending | Select-Object -First 1 -ExpandProperty FullName
    if (!$scdir){throw 'SuperCollider missing from Program Files.'}
    $port=Get-FreePort
    Write-Session status 'Starting SuperCollider...'
    $audioArgs=@('-u',$port,'-l',1,'-B','127.0.0.1','-H','ASIO : TimoxVasio','-i',2,'-o',2)
    if ($initial.engine.sampleRate){$audioArgs+=@('-S',$initial.engine.sampleRate)}
    $audio=Start-Hidden "$scdir/scsynth.exe" $audioArgs scsynth
    $children+=$audio
    $peer=Wait-For {Get-Client (Get-State) $audio.Id scsynth.exe} 'scsynth did not open TimoxVasio.'
    $birth=$peer.routingProcessStart
    if (!$birth -or $birth -eq '0'){throw 'SC ASIO creation time missing.'}
    Claim $peer
    $language=Start-Hidden "$scdir/sclang.exe" @('-a','--include-path',"$scdir/SCClassLibrary",'--include-path',"$PSScriptRoot/SystemOverwrites",'-D','-u',(Get-FreePort),"$PSScriptRoot/fx.scd",$Session,$port) sc
    $children+=$language
    $null=Wait-For {if(Test-Path "$Session/error-1"){throw (Get-Content "$Session/error-1" -Raw)};Test-Path "$Session/ok-1"} 'SC effect did not start.'
    $state=Get-State
    $peer=Get-Client $state $audio.Id scsynth.exe
    $hostNow=Get-Client $state $RenoisePid Renoise.exe
    if($peer.routingInstance -ne "slot$slot" -or $peer.routingProcessStart -ne $birth -or $hostNow.routingProcessStart -ne $hostClient.routingProcessStart -or $hostNow.routingInstance -ne $hostClient.routingInstance){throw 'ASIO clients changed during startup.'}
    $cables=@(Get-Cables $hostNow $peer $slot)
    Update-Routes $cables $false
    $running="Running - scsynth 127.0.0.1:$port"
    while ($true) {
        Check-Session
        try {
            $state=Get-State
            $peer=Get-Client $state $audio.Id scsynth.exe
            Claim $peer
            $active=@($cables | Where-Object {
                $c=$_; $state.routes | Where-Object { $_.id -eq $c.stable.id -and !$_.mute -and (Owns $_ $c) }
            })
            $sendOn=@($active | Where-Object {$_.stable.id -like '*.send.*'}).Count -eq 2
            $returnOn=@($active | Where-Object {$_.stable.id -like '*.return.*'}).Count -eq 2
            Write-Session routing ("{0} {1}" -f [int]$sendOn,[int]$returnOn)
            if ($active.Count -eq 4){Write-Session status $running} else {Write-Session status 'Running - routing incomplete'}
        } catch {Write-Session routing '0 0';Write-Session status ('Routing unavailable - '+$_.Exception.Message)}
        for($i=0;$i -lt 10;$i++){Start-Sleep -Milliseconds 200;Check-Session}
    }
} catch {$result=$_.Exception.Message}
finally {
    if ($Mode -ne 'Launch' -or $result) {
        if ($cables.Count){try {Update-Routes $cables $true} catch {$result+=' Route cleanup: '+$_.Exception.Message}}
        foreach ($child in $children){if(!$child.HasExited){$child.Kill();$null=$child.WaitForExit(3000)}; $child.Dispose()}
        Write-Session done $result
    }
}
