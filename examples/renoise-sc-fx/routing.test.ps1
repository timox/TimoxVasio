$ErrorActionPreference='Stop'
. "$PSScriptRoot/src/session.ps1" -Mode Functions -Send 3 -ReturnPair 3 -ApiPort 52525 -Preset 2
function Check($condition,$text){if(!$condition){throw $text}}
$hostClient=@{pid=10;processName='Renoise.exe';routingInstance='';inputChannels=1..6;outputChannels=1..4}
$peer=@{pid=12;processName='scsynth.exe';routingInstance='slot37';inputChannels=1..2;outputChannels=1..2}
$c=@(Get-Cables $hostClient $peer 37)
Check ($c.Count -eq 4) 'stereo send and return'
Check ($c[0].stable.sourceEndpointId -eq 'virtual:TimoxVasio:app:renoise.exe:output:3') 'send source'
Check ($c[0].stable.destinationEndpointId -eq 'virtual:TimoxVasio:app:scsynth.exe:slot37:input:1') 'claimed slot destination'
Check ($c[3].stable.destinationEndpointId -eq 'virtual:TimoxVasio:app:renoise.exe:input:4') 'return destination'
$master=@{id='master';sourceEndpointId='A';destinationEndpointId='B'}
$state=@{configurationRevision=11;engine=@{sampleRate=48000;bufferFrames=512};configuredRoutes=@($master);routes=@()}
$change=Get-Change $state $c $false
Check ($change.routes.Count -eq 5 -and $change.expectedConfigurationRevision -eq 11) 'preserve other routes and revision'
$state.configuredRoutes=$change.routes
Check ($null -eq (Get-Change $state $c $false)) 'idempotent setup'
Check ((Get-Change $state $c $true).routes[0].id -eq 'master') 'cleanup preserves master'
$state.configuredRoutes=@($master)
$state.routes=@(@{id='other';destinationEndpointId=$c[1].destination})
try {$null=Get-Change $state $c $false;throw 'Conflict accepted'} catch {if($_ -notmatch 'Input already routed by other'){throw}}
$state.routes=@()
$script:attempts=0
function Get-State { $state }
function Apply-Change($Payload){$script:attempts++; if($attempts -eq 1){throw 'CONFIGURATION_CONFLICT'}; Check ($Payload.routes.Count -eq 5) 'fresh plan'}
Update-Routes $c $false
Check ($attempts -eq 2) 'retry'
'Passed: stereo routing, slot identity, conflict, cleanup and concurrent edit retry.'
