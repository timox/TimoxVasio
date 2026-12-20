$ErrorActionPreference = 'Stop'
$asioRoot = Split-Path -Parent $PSScriptRoot
$apiPath = Join-Path $asioRoot 'docs\API.md'
$schemaPath = Join-Path $asioRoot 'api\schemas\api-v1.json'
$openApiPath = Join-Path $asioRoot 'api\openapi-v1.json'
$engineSourcePath = Join-Path $asioRoot 'src\main.cpp'
$api = Get-Content -LiteralPath $apiPath -Raw
$engineSource = Get-Content -LiteralPath $engineSourcePath -Raw

foreach ($obsolete in 'routes.add', 'std::getline(std::cin', 'routing.ini', 'RegisterDrivers') {
    if ($engineSource.Contains($obsolete)) { throw "Legacy control path remains active in src/main.cpp: $obsolete" }
}

$required = @(
    'GET /api/v1/state',
    'GET /api/v1/drivers',
    'GET /api/v1/profiles',
    'POST /api/v1/profiles/{id}/apply',
    'PUT /api/v1/profiles/{id}',
    'DELETE /api/v1/profiles/{id}',
    'PROFILE_MISMATCH',
    'PROFILE_PROCESS_MISMATCH',
    'PROFILE_ADAPTATION_REQUIRED',
    'PROPOSAL_STALE',
    'DUPLICATE_CONNECTION',
    'ENDPOINT_UNAVAILABLE',
    'pendingProfileApplications',
    'connectionPoints',
    'routeHealth',
    'nodeHealth',
    'graphLoops',
    'contestedConnections',
    'routes.contested',
    'announcedInputChannels',
    'announcedOutputChannels',
    'processStart',
    '<pid>@<processStart>',
    'cables',
    'ws://127.0.0.1:<port>/api/v1/ws',
    'configuration.apply',
    'configurationRevision',
    'expectedConfigurationRevision',
    'defaultClientChannels',
    'engine.start',
    'engine.stop',
    'engine.reset',
    'driver.diagnose',
    'engine.status',
    'devices.changed',
    'routes.changed',
    'audio.meter',
    'audio.stereoPairs.changed',
    'audio.correlation.start',
    'audio.correlation.stop',
    'performance.measurements.set',
    'performanceMeasurements',
    'audio.correlation',
    'engine.error',
    '127.0.0.1'
)
foreach ($term in $required) {
    if (-not $api.Contains($term)) { throw "API.md lacks required contract item: $term" }
}
# Only the "Contrat 2.0" section may name what 2.0 removed.
if ($api -notmatch '(?m)^## Contrat 2\.0\r?$') { throw 'API.md lacks the Contrat 2.0 section' }
$apiCurrent = [regex]::Replace($api, '(?ms)^## Contrat 2\.0\r?\n.*?(?=^## )', '')
foreach ($obsolete in 'routes.add', 'stdin/stdout', '/api/v1/application-profiles', '/api/v1/application-instances', 'routingInstance', 'routingProcessStart', 'restartRequiredClients', 'virtual:TimoxVasio:app:') {
    if ($apiCurrent.Contains($obsolete)) { throw "Obsolete API contract remains: $obsolete" }
}
if (-not (Test-Path -LiteralPath $schemaPath -PathType Leaf)) { throw "Missing schema: $schemaPath" }
if (-not (Test-Path -LiteralPath $openApiPath -PathType Leaf)) { throw "Missing Swagger/OpenAPI document: $openApiPath" }

$openApi = Get-Content -LiteralPath $openApiPath -Raw | ConvertFrom-Json -AsHashtable
if ($openApi.openapi -ne '3.1.0') { throw 'OpenAPI document must use OpenAPI 3.1.0' }
if ($openApi.info.title -ne 'TimoxVasio Local Control API' -or $openApi.info.version -ne '2.0.0') { throw 'OpenAPI info metadata is missing or inconsistent' }
if (-not $api.Contains('openapi-v1.json')) { throw 'API.md does not link to the Swagger/OpenAPI document' }
foreach ($path in '/api/v1/state', '/api/v1/drivers', '/api/v1/wasapi-devices', '/api/v1/openapi.json', '/api/v1/schemas/api-v1.json', '/api/v1/profiles', '/api/v1/profiles/{id}', '/api/v1/profiles/{id}/apply', '/api/v1/ws', '/api/v1/pwar/client') {
    if (-not $openApi.paths.ContainsKey($path)) { throw "OpenAPI document lacks path $path" }
}
foreach ($method in 'put', 'delete') {
    if (-not $openApi.paths['/api/v1/profiles/{id}'].ContainsKey($method)) {
        throw "OpenAPI profile path lacks $method operation"
    }
}
foreach ($removedPath in '/api/v1/application-profiles', '/api/v1/application-instances') {
    if ($openApi.paths.ContainsKey($removedPath)) { throw "OpenAPI still declares removed path $removedPath" }
}
$contractText = (Get-Content -LiteralPath $openApiPath -Raw) + (Get-Content -LiteralPath $schemaPath -Raw)
foreach ($removed in 'applicationProfiles', 'replaceApplicationProfiles', 'applicationProfilesUpdate', 'restartRequiredClients', 'claimApplicationInstance', 'routingInstance', 'routingProcessStart', 'virtual:TimoxVasio:app:') {
    if ($contractText.Contains($removed)) { throw "OpenAPI or JSON Schema still mentions removed item $removed" }
}
foreach ($code in 'PROFILE_MISMATCH', 'PROFILE_PROCESS_MISMATCH', 'PROFILE_ADAPTATION_REQUIRED', 'PROPOSAL_STALE', 'DUPLICATE_CONNECTION', 'ENDPOINT_UNAVAILABLE') {
    if (-not $contractText.Contains($code)) { throw "OpenAPI and JSON Schema lack error code $code" }
}
if (-not $openApi.paths['/api/v1/profiles']['get'].ContainsKey('parameters') -or (@($openApi.paths['/api/v1/profiles']['get'].parameters | Where-Object { $_.name -eq 'query' }).Count -ne 1)) { throw 'GET /api/v1/profiles lacks the query parameter' }
if (-not $openApi.paths['/api/v1/ws']['get'].ContainsKey('x-websocket')) { throw 'WebSocket operation is not declared in OpenAPI' }
$engineSchema = (Get-Content -LiteralPath $schemaPath -Raw | ConvertFrom-Json -AsHashtable).definitions.engine.properties.state
if ($engineSchema.enum -notcontains 'idle') { throw 'Engine state idle is not declared in the JSON Schema' }
foreach ($command in 'pwar.client.start', 'pwar.client.stop') {
    if ($openApi.paths['/api/v1/ws']['get']['x-websocket'].commands -notcontains $command) { throw "WebSocket command $command is not declared in OpenAPI" }
}
foreach ($schema in 'State', 'PerformanceMeasurements', 'Drivers', 'StereoPair', 'ProfileGraph', 'ProfileCatalogue', 'ProfileApplyRequest', 'ProfileApplyResult', 'ProfileApplyError', 'ApplyCommand', 'ClientCommand', 'CorrelationStartCommand', 'CorrelationStopCommand', 'PerformanceMeasurementsSetCommand', 'Response', 'Event') {
    if (-not $openApi.components.schemas.ContainsKey($schema)) { throw "OpenAPI document lacks schema $schema" }
    if (-not $openApi.components.schemas[$schema]['$ref'].StartsWith('./schemas/api-v1.json#')) { throw "OpenAPI schema $schema does not reuse the normative JSON schema" }
}

$engineIdentity = @{ version = '1.3.3'; revision = ('0' * 40) }
function New-StateFixture([hashtable]$Overrides) {
    $state = @{
        apiVersion = '2.0'; configurationRevision = 0
        engine = @{ state = 'stopped'; version = $engineIdentity.version; revision = $engineIdentity.revision; physicalDriverId = $null; sampleRate = $null; bufferFrames = $null; lastError = $null }
        physicalDrivers = @(); virtualDrivers = @(); routes = @(); configuredRoutes = @(); stereoPairs = @(); bufferHealth = $null
        performanceMeasurements = @{ enabled = $false; sampleEveryCallbacks = 16; window = $null }
        testSignal = @{ active = $false; frequencyHz = 1000; levelDbfs = -30 }; clientRoutings = @()
        wasapiDevices = @(); wasapiInventoryError = $null; configuredWasapiBridges = @(); wasapiBridges = @()
        defaultClientChannels = @{ inputs = 2; outputs = 2 }
    }
    foreach ($key in $Overrides.Keys) { $state[$key] = $Overrides[$key] }
    $state
}
$client = @{ pid = 42; processName = 'AudioApp.exe'; processStart = '133000000000000000'; processCpuPercent = 6.25; processCpuWindowMs = 5000; inputChannels = @(); outputChannels = @(1); announcedInputChannels = 2; announcedOutputChannels = 2 }
$client.timoxAware = $false
$client.inputPorts = @(@{ id='virtual:TimoxVasio:42:input:1'; name='Micro'; direction='input'; channel=1; isOpen=$false; nameSource='manual' })
$client.outputPorts = @()
$profileGraph = @{ id = 'live-set'; name = 'Live set'; nodes = @(
        @{ id = 'daw'; type = 'asio-client'; targetApplication = 'AudioApp.exe'; inputChannels = 2; outputChannels = 2 },
        @{ id = 'out'; type = 'physical-output'; targetApplication = ''; inputChannels = 0; outputChannels = 2 });
    connections = @(@{ sourceNodeId = 'daw'; sourceChannel = 1; destinationNodeId = 'out'; destinationChannel = 1; gainDb = 0; mute = $false }) }
$fixtures = @(
    @{ name = 'state'; value = (New-StateFixture @{}) },
    @{ name = 'graph health state'; value = (New-StateFixture @{
                virtualDrivers = @(@{ id = 'TimoxVasio'; channelsPerDirection = 256; sampleRate = 48000; bufferFrames = 512; clients = @($client); inputEndpoints = @(); outputEndpoints = @() })
                connectionPoints = @(
                    @{ owner = @{ pid = 42; processStart = '133000000000000000' }; endpointId = 'virtual:TimoxVasio:42:output:1'; direction = 'output'; channel = 1; state = 'available'; routeIds = @('route-1') },
                    @{ owner = @{ pid = 42; processStart = '133000000000000000' }; endpointId = 'virtual:TimoxVasio:42:output:3'; direction = 'output'; channel = 3; state = 'unavailable'; reason = 'Channel not open'; routeIds = @() })
                routeHealth = @(@{ routeId = 'route-1'; state = 'duplicate'; reason = 'Same source and destination as route-0' })
                nodeHealth = @(@{ nodeId = 'virtual:TimoxVasio:42'; state = 'alive'; reason = '' })
                graphLoops = @(@{ nodeIds = @('virtual:TimoxVasio:42'); routeIds = @('route-1'); hasExit = $false })
                contestedConnections = @(@{ sourceEndpointId = 'virtual:TimoxVasio:42:output:1'; destinationEndpointId = 'virtual:TimoxVasio:43:input:1'; alternations = 3; windowMs = 10000; origins = @(@{ kind = 'websocket'; connectionId = 1 }, @{ kind = 'websocket'; connectionId = 2 }) })
                pendingProfileApplications = @(@{ profileId = 'live-set'; nodes = @(@{ nodeId = 'daw'; pid = 42; processStart = '133000000000000000'; inputChannels = 4; outputChannels = 4 }); connectionCount = 1 })
            }) },
    @{ name = 'measured buffer state'; value = (New-StateFixture @{ engine = @{ state = 'running'; version = $engineIdentity.version; revision = $engineIdentity.revision; physicalDriverId = 'physical-1'; sampleRate = 44100; bufferFrames = 512; lastError = $null }; bufferHealth = @{ state = 'warning'; sampleRate = 44100; bufferFrames = 512; windowDurationMs = 5000; callbackCount = 430; delayedStartCount = 7; processingOverrunCount = 6; blockPeriodNs = 11609977; worstProcessingNs = 12500000; worstMarginNs = -890023 }; performanceMeasurements = @{ enabled = $true; sampleEveryCallbacks = 16; window = @{ durationMs = 5000; clients = @(@{ processId = 42; driverId = 'TimoxVasio'; hostCallback = @{ samples = 2; meanNs = 12000; worstNs = 15000 }; ringWrite = $null; ringWait = $null; ringWaitDiscardedBlocks = 1 }); physical = @{ clientRead = $null; routing = $null; outputCopy = $null } } } }) },
    @{ name = 'drivers'; value = @{ physicalDrivers = @(); virtualDrivers = @(); stereoPairs = @(@{ id = 'stereo:TimoxVasio:42:output:1-2'; leftEndpointId = 'virtual:TimoxVasio:42:output:1'; rightEndpointId = 'virtual:TimoxVasio:42:output:2'; label = 'AudioApp.exe · Sorties 1–2' }) } },
    @{ name = 'drivers with process CPU'; value = @{ physicalDrivers = @(); virtualDrivers = @(@{ id = 'TimoxVasio'; channelsPerDirection = 256; sampleRate = 48000; bufferFrames = 512; clients = @($client); inputEndpoints = @(); outputEndpoints = @() }); stereoPairs = @() } },
    @{ name = 'profile graph'; value = $profileGraph },
    @{ name = 'profile catalogue'; value = @{ profiles = @($profileGraph) } },
    @{ name = 'profile apply request'; value = @{ bindings = @(@{ nodeId = 'daw'; pid = 42; processStart = '133000000000000000' }, @{ nodeId = 'out'; physicalDriverId = 'physical-1' }); expectedConfigurationRevision = 3; acceptProposalId = 'proposal-1' } },
    @{ name = 'profile apply result'; value = @{ waitingForClientReset = $true; connectionCount = 1 } },
    @{ name = 'profile adaptation proposal'; value = @{ code = 'PROFILE_ADAPTATION_REQUIRED'; message = 'Channel counts differ'; proposalId = 'proposal-1'; nodes = @(@{ nodeId = 'daw'; inputChannels = @{ process = 2; imposed = 4 }; outputChannels = @{ process = 2; imposed = 4 } }) } },
    @{ name = 'profile process mismatch'; value = @{ code = 'PROFILE_PROCESS_MISMATCH'; message = 'Executable differs'; nodes = @(@{ nodeId = 'daw'; kind = 'process-name'; message = 'Other.exe is not AudioApp.exe' }) } },
    @{ name = 'client routing publish with cables'; value = @{ id = 'publish-1'; command = 'client.routing.publish'; payload = @{ clientId = 'relay'; processId = 42; processName = 'relay.exe'; processStart = '133000000000000000'; revision = 1; sources = @(@{id='in';name='Input';inputChannels=@(1);gain=1;mute=$false}); outputs = @(@{id='out';name='Output';outputChannels=@(1);gain=1}); routes = @(); cables = @(@{ sourceEndpointId = 'virtual:TimoxVasio:42:output:1'; destinationEndpointId = 'virtual:TimoxVasio:43:input:1'; gainDb = 0; mute = $false }) } } },
    @{ name = 'routes contested event'; value = @{ event = 'routes.contested'; payload = @{ state = 'started'; sourceEndpointId = 'virtual:TimoxVasio:42:output:1'; destinationEndpointId = 'virtual:TimoxVasio:43:input:1'; alternations = 3; windowMs = 10000; origins = @(@{ kind = 'websocket'; connectionId = 1 }, @{ kind = 'engine' }) } } },
    @{ name = 'apply command'; value = @{ id = 'request-1'; command = 'configuration.apply'; payload = @{ physicalDriverId = 'driver-physical-1'; sampleRate = 48000; bufferFrames = 256; routes = @() } } },
    @{ name = 'apply command with default client channels'; value = @{ id = 'request-channels'; command = 'configuration.apply'; payload = @{ physicalDriverId = $null; sampleRate = $null; bufferFrames = $null; routes = @(); defaultClientChannels = @{ inputs = 2; outputs = 256 } } } },
    @{ name = 'start engine command'; value = @{ id = 'request-start'; command = 'engine.start' } },
    @{ name = 'stop engine command'; value = @{ id = 'request-stop'; command = 'engine.stop' } },
    @{ name = 'reset engine command'; value = @{ id = 'request-reset'; command = 'engine.reset' } },
    @{ name = 'diagnose driver command'; value = @{ id = 'request-diagnose'; command = 'driver.diagnose' } },
    @{ name = 'diagnose named driver command'; value = @{ id = 'request-diagnose-named'; command = 'driver.diagnose'; payload = @{ driverId = '{C0E4A803-D72F-4B6E-89B1-903E90F1F71B}' } } },
    @{ name = 'start correlation command'; value = @{ id = 'request-correlation-start'; command = 'audio.correlation.start'; payload = @{ stereoPairId = 'stereo:TimoxVasio:42:output:1-2' } } },
    @{ name = 'stop correlation command'; value = @{ id = 'request-correlation-stop'; command = 'audio.correlation.stop' } },
    @{ name = 'select ASIO transport'; value = @{ id = 'request-sync'; command = 'asio.sync.set'; payload = @{ enabled = $true } } },
    @{ name = 'set performance measurements command'; value = @{ id = 'request-performance'; command = 'performance.measurements.set'; payload = @{ enabled = $true } } },
    @{ name = 'success response'; value = @{ id = 'request-1'; success = $true; result = @{ accepted = $true } } },
    @{ name = 'error response'; value = @{ id = 'request-1'; success = $false; error = @{ code = 'INVALID_CONFIGURATION'; message = 'Invalid route' } } },
    @{ name = 'engine status event'; value = @{ event = 'engine.status'; payload = @{ state = 'reconfiguring'; version = $engineIdentity.version; revision = $engineIdentity.revision; physicalDriverId = $null; sampleRate = $null; bufferFrames = $null; lastError = $null } } },
    @{ name = 'devices event'; value = @{ event = 'devices.changed'; payload = @{ physicalDrivers = @(); virtualDrivers = @(); stereoPairs = @() } } },
    @{ name = 'routes event'; value = @{ event = 'routes.changed'; payload = @{ routes = @() } } },
    @{ name = 'meter event'; value = @{ event = 'audio.meter'; payload = @{ endpointId = 'virtual:TimoxVasio:1234:output:1'; peakDbfs = -12.0; shortTermLufs = $null; lufsWindowSeconds = 3; underruns = 0; overruns = 0 } } },
    @{ name = 'stereo pairs changed event'; value = @{ event = 'audio.stereoPairs.changed'; payload = @{ stereoPairs = @() } } },
    @{ name = 'correlation event'; value = @{ event = 'audio.correlation'; payload = @{ stereoPairId = 'stereo:TimoxVasio:42:output:1-2'; leftEndpointId = 'virtual:TimoxVasio:42:output:1'; rightEndpointId = 'virtual:TimoxVasio:42:output:2'; correlation = -0.25; state = 'measuring' } } },
    @{ name = 'correlation stopped event'; value = @{ event = 'audio.correlation'; payload = @{ stereoPairId = $null; leftEndpointId = $null; rightEndpointId = $null; correlation = $null; state = 'stopped' } } },
    @{ name = 'error event'; value = @{ event = 'engine.error'; payload = @{ code = 'PHYSICAL_DRIVER_OPEN_FAILED'; message = 'Device unavailable' } } }
)
foreach ($fixture in $fixtures) {
    $json = ConvertTo-Json -InputObject $fixture.value -Depth 20 -Compress
    $valid = $false
    $validationError = $null
    try { $valid = $json | Test-Json -SchemaFile $schemaPath }
    catch { $validationError = $_.Exception.Message }
    if (-not $valid) { throw "Schema validation failed for $($fixture.name): $json $validationError" }
}

$invalid = @{ id = 'request-2'; command = 'routes.add'; payload = @{} } | ConvertTo-Json -Compress
$invalidAccepted = $false
try { $invalidAccepted = $invalid | Test-Json -SchemaFile $schemaPath } catch { $invalidAccepted = $false }
if ($invalidAccepted) { throw 'Schema accepts the obsolete routes.add command' }
$invalidBuffer = @{
    id = 'request-invalid-buffer'; command = 'configuration.apply'; payload = @{
        physicalDriverId = $null
        sampleRate = $null
        bufferFrames = 0
        routes = @()
    }
} | ConvertTo-Json -Depth 8 -Compress
$invalidBufferAccepted = $false
try { $invalidBufferAccepted = $invalidBuffer | Test-Json -SchemaFile $schemaPath } catch { $invalidBufferAccepted = $false }
if ($invalidBufferAccepted) { throw 'Schema accepts a zero physical buffer size' }
foreach ($badNode in @(@{ id = 'daw'; type = 'asio-client'; targetApplication = 'AudioApp.exe'; inputChannels = 257; outputChannels = 2 }, @{ id = 'daw'; type = 'asio-client'; targetApplication = 'AudioApp.exe'; inputChannels = 2; outputChannels = 2; instance = 1 }, @{ id = 'daw'; type = 'unknown'; targetApplication = ''; inputChannels = 2; outputChannels = 2 })) {
    $invalidProfile = @{ id = 'bad'; name = 'Bad'; nodes = @($badNode); connections = @() } | ConvertTo-Json -Depth 8 -Compress
    $invalidProfileAccepted = $false
    try { $invalidProfileAccepted = $invalidProfile | Test-Json -SchemaFile $schemaPath } catch { $invalidProfileAccepted = $false }
    if ($invalidProfileAccepted) { throw "Schema accepts an invalid profile node: $invalidProfile" }
}
$nameOnlyBinding = @{ bindings = @(@{ nodeId = 'daw'; processName = 'AudioApp.exe' }) } | ConvertTo-Json -Depth 8 -Compress
$nameOnlyBindingAccepted = $false
try { $nameOnlyBindingAccepted = $nameOnlyBinding | Test-Json -SchemaFile $schemaPath } catch { $nameOnlyBindingAccepted = $false }
if ($nameOnlyBindingAccepted) { throw 'Schema accepts a profile binding by executable name' }
$invalidMeasurement = @{ id = 'bad-measurement'; command = 'performance.measurements.set'; payload = @{ enabled = 'yes' } } | ConvertTo-Json -Compress
$invalidMeasurementAccepted = $false
try { $invalidMeasurementAccepted = $invalidMeasurement | Test-Json -SchemaFile $schemaPath } catch { $invalidMeasurementAccepted = $false }
if ($invalidMeasurementAccepted) { throw 'Schema accepts a non-boolean measurement switch' }
$missingMeasurementState = New-StateFixture @{}; $missingMeasurementState.Remove('performanceMeasurements'); $missingMeasurement = $missingMeasurementState | ConvertTo-Json -Depth 8 -Compress
$missingMeasurementAccepted = $false
try { $missingMeasurementAccepted = $missingMeasurement | Test-Json -SchemaFile $schemaPath } catch { $missingMeasurementAccepted = $false }
if ($missingMeasurementAccepted) { throw 'Schema accepts state without performanceMeasurements' }
foreach ($badChannels in @(@{ inputs = 0; outputs = 8 }, @{ inputs = 8; outputs = 257 }, @{ inputs = 8 }, @{ inputs = 8; outputs = 8; extra = 1 })) {
    $invalidChannels = @{ id = 'bad-channels'; command = 'configuration.apply'; payload = @{ physicalDriverId = $null; sampleRate = $null; bufferFrames = $null; routes = @(); defaultClientChannels = $badChannels } } | ConvertTo-Json -Depth 8 -Compress
    $invalidChannelsAccepted = $false
    try { $invalidChannelsAccepted = $invalidChannels | Test-Json -SchemaFile $schemaPath } catch { $invalidChannelsAccepted = $false }
    if ($invalidChannelsAccepted) { throw "Schema accepts invalid defaultClientChannels: $invalidChannels" }
}
$stateProperties = (Get-Content -LiteralPath $schemaPath -Raw | ConvertFrom-Json -AsHashtable).definitions.state.properties
foreach ($property in 'defaultClientChannels', 'connectionPoints', 'routeHealth', 'nodeHealth', 'graphLoops', 'contestedConnections', 'pendingProfileApplications') {
    if (-not $stateProperties.ContainsKey($property)) { throw "State schema lacks $property" }
}
$legacyState = New-StateFixture @{ apiVersion = '1.1' } | ConvertTo-Json -Depth 8 -Compress
$legacyStateAccepted = $false
try { $legacyStateAccepted = $legacyState | Test-Json -SchemaFile $schemaPath } catch { $legacyStateAccepted = $false }
if ($legacyStateAccepted) { throw 'Schema accepts a state that is not API 2.0' }
$clientSchema = (Get-Content -LiteralPath $schemaPath -Raw | ConvertFrom-Json -AsHashtable).definitions.virtualDriver.properties.clients.items
foreach ($property in 'processStart', 'announcedInputChannels', 'announcedOutputChannels') {
    if ($clientSchema.required -notcontains $property) { throw "virtualDrivers[].clients[] does not require $property" }
}
$rename = @{ id='rename'; command='client.port.rename'; payload=@{ processId=42; processStart='133000000000000000'; direction='input'; channel=1; name='Micro' } }
if (!(($rename | ConvertTo-Json -Depth 8) | Test-Json -SchemaFile $schemaPath)) { throw 'Schema rejects port renaming' }
foreach ($change in @(@{channel=0}, @{channel=257}, @{processStart='0'}, @{direction='bus'}, @{name=('x' * 129)})) {
    $invalid = $rename.Clone(); $invalid.payload = $rename.payload.Clone()
    foreach ($key in $change.Keys) { $invalid.payload[$key] = $change[$key] }
    $accepted = $false
    try { $accepted = ($invalid | ConvertTo-Json -Depth 8) | Test-Json -SchemaFile $schemaPath } catch { }
    if ($accepted) { throw 'Schema accepts invalid port renaming' }
}
Write-Output 'PASS: documented HTTP/WebSocket contract and all schema fixtures.'
