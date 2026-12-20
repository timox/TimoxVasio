const assert=require('node:assert/strict');
const {spawn,spawnSync}=require('node:child_process');
const fs=require('node:fs');
const path=require('node:path');
const crypto=require('node:crypto');
const readline=require('node:readline');
const {once}=require('node:events');
const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));
async function bounded(promise,timeout,label){let timer;
  try{return await Promise.race([promise,new Promise((_,reject)=>{timer=setTimeout(()=>reject(Error(`timeout: ${label}`)),timeout);})]);}
  finally{clearTimeout(timer);}}
function validateReady(ready,pid) {
  assert.equal(ready.protocol,'sdk-proof-harness-1');assert.equal(ready.pid,pid);assert.equal(ready.driverId,299);
  assert(Number.isInteger(ready.port)&&ready.port>0&&ready.port<=65535&&ready.port!==52525,'explicit isolated API port required');
  return ready.port;
}
function cables(state,source,destination) {
  const drivers=state.virtualDrivers;
  const outputs=drivers.flatMap(d=>d.outputEndpoints),inputs=drivers.flatMap(d=>d.inputEndpoints);
  // Structured routeEndpoints supplies ownership; the ID itself is opaque.
  function endpoint(ports,client,channel,direction) {
    const found=ports.find(p=>p.channel===channel && (p.processId??state.routeEndpoints?.[p.id]?.processId)===client.pid);
    assert(found,`missing ${direction} channel ${channel} for PID ${client.pid}`);return found.id;
  }
  return [1,2].map(channel=>({sourceEndpointId:endpoint(outputs,source,channel,'output'),
    destinationEndpointId:endpoint(inputs,destination,channel,'input'),gainDb:0,mute:false}));
}
function provenance(file){return {path:file,sha256:crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex'),
  modified:fs.statSync(file).mtime.toISOString()};}
function processLines(executable,args,root,label,env) {
  const child=spawn(executable,args,{windowsHide:true,env,stdio:['pipe','pipe','pipe']});
  const history=[],waiters=[];let exited=false,error;
  const log=fs.createWriteStream(path.join(root,`${label}.log`));
  child.stdout.on('data',data=>log.write(data));child.stderr.on('data',data=>log.write(data));
  readline.createInterface({input:child.stdout}).on('line',line=>{
    let message;try{message=JSON.parse(line);}catch{return;}history.push(message);
    for(const waiter of [...waiters])if(waiter.event===message.event){waiter.resolve(message);clearTimeout(waiter.timer);waiters.splice(waiters.indexOf(waiter),1);}
  });
  const done=new Promise(resolve=>{child.on('error',e=>{error=e;});child.on('close',(code,signal)=>{
    exited=true;log.end();for(const waiter of waiters){clearTimeout(waiter.timer);waiter.reject(error||Error(`${label} exited ${code}/${signal}`));}
    waiters.length=0;resolve({code,signal,error:error?.message});});});
  return {child,done,history,
    send(line){assert(!exited,`${label} is no longer running`);child.stdin.write(line+'\n');},
    event(event,timeout=20000){const message=history.find(m=>m.event===event);if(message)return Promise.resolve(message);
      if(exited)return Promise.reject(error||Error(`${label} already exited`));
      return new Promise((resolve,reject)=>{const waiter={event,resolve,reject};
        waiter.timer=setTimeout(()=>{waiters.splice(waiters.indexOf(waiter),1);reject(Error(`${label}: timeout waiting for ${event}`));},timeout);waiters.push(waiter);});},
  };
}
async function main(args=process.argv.slice(2)) {
  const [harnessArgument,clientArgument,...flags]=args;
  assert(harnessArgument&&clientArgument,'usage: node run.cjs <SdkProofEngineHarness.exe> <client-directory> [--require-midi|--audio-only]');
  assert(flags.every(f=>['--require-midi','--audio-only'].includes(f)),'unknown option');
  assert(!(flags.includes('--require-midi')&&flags.includes('--audio-only')),'conflicting MIDI options');
  const harnessPath=path.resolve(harnessArgument),clientRoot=path.resolve(clientArgument);
  const binaries={harness:provenance(harnessPath),sender:provenance(path.join(clientRoot,'proof_sender.exe')),
    receiver:provenance(path.join(clientRoot,'proof_receiver.exe'))};
  const runId=crypto.randomBytes(4).toString('hex');
  const root=path.resolve(__dirname,`../../build_sdk_console/runs/${Date.now()}-${runId}`);fs.mkdirSync(root,{recursive:true});
  const env={...process.env,LOCALAPPDATA:root,USERPROFILE:root};
  const report={protocol:'sdk-proof-report-1',runId,started:new Date().toISOString(),binaries,rounds:[],
    limitations:['Discovery is injected for explicit PIDs on transport 299; global ASIO discovery/driver-1 telemetry are not exercised.',
      'Physical ASIO/WASAPI paths require a separate dedicated hardware session.',
      'Audio integrity and MIDI scheduling are verified separately; sample-accurate synchronisation between the two is not asserted.'],passed:false};
  const children=[];let socket,poll;
  const harness=processLines(harnessPath,[path.join(root,'engine')],root,'harness',env);children.push(harness);
  try {
    const ready=await harness.event('api.ready');const port=validateReady(ready,harness.child.pid);
    poll=setInterval(()=>{if(harness.child.exitCode===null && !harness.child.stdin.destroyed)harness.child.stdin.write('poll\n');},10);
    const base=`http://127.0.0.1:${port}/api/v1`;
    async function get(route){report.stage=`GET ${route}`;
      const response=await fetch(`${base}/${route}`,{signal:AbortSignal.timeout(route.startsWith('midi')?15000:5000)});
      assert.equal(response.status,200);return response.json();}
    let state=await get('state');assert.equal(state.apiVersion,'2.0');report.engine=state.engine;
    if (process.env.TIMOX_CONSOLE_EXE) {
      report.console = provenance(path.resolve(process.env.TIMOX_CONSOLE_EXE));
      const query = spawnSync(report.console.path, ['--port', String(port), 'show', 'state'],
        { encoding: 'utf8', windowsHide: true, timeout: 10000 });
      assert.equal(query.status, 0, query.stderr);
      assert.equal(JSON.parse(query.stdout).clockSource.kind, state.engine.clockSource.kind);
      const snapshot = await get('midi?observe=1');
      const invoke = (args, input) => spawnSync(report.console.path, ['--port', String(port), ...args],
        { input, encoding: 'utf8', windowsHide: true, timeout: 15000 });
      const config = invoke(['show', 'midi-config']);
      assert.equal(config.status, 0, config.stderr);
      assert.deepEqual(JSON.parse(config.stdout), snapshot.configuration);
      const invalid = invoke(['midi', 'clock'], '{"invalid":1}');
      assert.equal(invalid.status, 1);
      assert.match(invalid.stderr, /HTTP 400/);
    }
    socket=new WebSocket(`ws://127.0.0.1:${port}/api/v1/ws`,'vasio.api.v1');
    await new Promise((resolve,reject)=>{const timer=setTimeout(()=>reject(Error('WebSocket open timeout')),5000);
      socket.onopen=()=>{clearTimeout(timer);resolve();};socket.onerror=e=>{clearTimeout(timer);reject(e);};});
    let sequence=0;
    async function command(name,payload,success=true){const id=`proof-${++sequence}`;
      const result=await new Promise((resolve,reject)=>{
        const timer=setTimeout(()=>{socket.removeEventListener('message',onMessage);reject(Error(`command ${name} timeout`));},5000);
        function onMessage(event){const reply=JSON.parse(event.data);if(reply.id!==id)return;
          clearTimeout(timer);socket.removeEventListener('message',onMessage);resolve(reply);}
        socket.addEventListener('message',onMessage);socket.send(JSON.stringify({id,command:name,...(payload===undefined?{}:{payload})}));
      });assert.equal(result.success,success,JSON.stringify(result));return result;
    }
    const rejected=await command('sdk-proof.invalid-command',undefined,false);assert(rejected.error?.code);report.invalidCommand=rejected.error.code;
    await command('engine.start');report.engine=(await get('state')).engine;
    const caps=spawnSync(binaries.sender.path,['--capabilities'],{encoding:'utf8',windowsHide:true,timeout:3000});
    assert.equal(caps.status,0);const capability=JSON.parse(caps.stdout);assert.equal(capability.protocol,'sdk-proof-client-1');
    const midi=flags.includes('--audio-only')?{available:false}:await get('midi?observe=1');let midiEndpoints;
    if(!flags.includes('--audio-only') && capability.nativeMidi && midi.available){
      const ids={a:'midi:port:1:timox-bridge',b:'midi:port:1:test-peer'};
      const config={virtualPorts:[],routes:[{id:'a-b',source:ids.a,destination:ids.b},
        {id:'b-a',source:ids.b,destination:ids.a}]};
      const response=await fetch(`${base}/midi/configuration`,{method:'PUT',headers:{'content-type':'application/json'},
        body:JSON.stringify(config),signal:AbortSignal.timeout(15000)});const confirmed=await response.json();assert.equal(response.status,200,JSON.stringify(confirmed));
      let ports=confirmed.ports;
      for(let attempt=0;attempt<30;++attempt){
        if(Object.values(ids).every(id=>ports.some(p=>p.id===id&&p.inputEndpointId)))break;
        await sleep(100);
        ports=(await get('midi?observe=1')).ports;
      }
      midiEndpoints={};
      for(const role of ['a','b']){
        const port=ports.find(p=>p.id===ids[role]);
        assert(port?.inputEndpointId && port.inputEndpointId===port.outputEndpointId,confirmed.error||'Missing Windows device ID');
        midiEndpoints[role]={out:port.inputEndpointId,in:port.outputEndpointId};
      }
      report.midi={status:'enabled',backend:confirmed.backend};
    }else report.midi={status:'skipped',reason:flags.includes('--audio-only')?'explicit audio-only campaign':
      !capability.nativeMidi?'SDK consumers built without native MIDI':midi.error||'MIDI service unavailable'};
    if(flags.includes('--require-midi'))assert(midiEndpoints,'MIDI required; skipping is not permitted');
    async function until(check,label){for(let i=0;i<100;++i){if(await check())return;await sleep(30);}throw Error(`timeout: ${label}`);}
    for(let round=0;round<2;++round){
      if(round){state=await get('state');await command('configuration.apply',{expectedConfigurationRevision:state.configurationRevision,
        clockSource:{kind:'software'},physicalDriverId:null,sampleRate:44100,bufferFrames:512,routes:[]});}
      const pair=[];
      for(const [role,id] of [['receiver','b'],['sender','a']]) {
        const options=['--port',String(port),'--driver-id','299','--seconds',role==='receiver'?'5':'4'];
        if(midiEndpoints)options.push('--midi-out-id',midiEndpoints[id].out,'--midi-in-id',midiEndpoints[id].in);
        const client=processLines(binaries[role].path,options,root,`${role}-${round}`,env);children.push(client);pair.push(client);
        const mapping=await client.event('mapping.ready');assert.equal(mapping.pid,client.child.pid);harness.send(`attach ${mapping.pid}`);
        client.identity=await client.event('client.ready');assert.equal(client.identity.pid,client.child.pid);
      }
      const [receiver,sender]=pair;state=await get('state');
      for(const [from,to] of [[sender,receiver],[receiver,sender]]){from.send('publish');from.send(JSON.stringify(cables(state,from.identity,to.identity)));
        const report=await from.event('client.published');
        assert.equal(report.routingConfiguration,'configured');
        assert.equal(report.buffersReady,true);}
      state=await get('state');assert.equal(state.configuredRoutes.length,4);assert.equal(state.clientRoutings.length,2);
      const desired={expectedConfigurationRevision:state.configurationRevision,physicalDriverId:state.engine.physicalDriverId,
        sampleRate:state.engine.sampleRate,bufferFrames:state.engine.bufferFrames,routes:state.configuredRoutes};
      const duplicate=await command('configuration.apply',{...desired,routes:[...desired.routes,
        {...desired.routes[0],id:`proof-duplicate-${round}`}]},false);
      assert.equal(duplicate.error.code,'DUPLICATE_CONNECTION');
      const unavailable=await command('configuration.apply',{...desired,routes:[...desired.routes,{id:`proof-closed-${round}`,
        sourceEndpointId:`virtual:TimoxVasio:${sender.identity.pid}@${sender.identity.processStart}:output:256`,
        destinationEndpointId:desired.routes[0].destinationEndpointId,gainDb:0,mute:false}]},false);
      assert.equal(unavailable.error.code,'ENDPOINT_UNAVAILABLE');
      const unchanged=await get('state');assert.equal(unchanged.configurationRevision,state.configurationRevision);
      assert.deepEqual(unchanged.configuredRoutes,state.configuredRoutes,'rejected commands must leave the graph unchanged');
      receiver.send('go');sender.send('go');
      const results=await Promise.all(pair.map(p=>p.event('client.result',12000)));
      report.rounds.push({sampleRate:receiver.identity.sampleRate,bufferFrames:receiver.identity.bufferFrames,
        rejected:[duplicate.error.code,unavailable.error.code],results});
      assert.equal(results[0].audio.validFrames,results[1].audio.sentFrames,'receiver must verify every frame emitted by sender');
      for(const client of pair)client.send('stop');
      for(const client of pair){const exit=await bounded(client.done,5000,'client shutdown');assert.equal(exit.code,0,JSON.stringify(results));}
      assert(results.every(r=>r.passed),JSON.stringify(results));
      await until(async()=>{state=await get('state');return state.clientRoutings.length===0&&state.configuredRoutes.length===0;},'client and cable cleanup');
    }
    report.passed=true;
  }catch(error){report.error=error.stack;throw error;}
  finally {
    if(poll)clearInterval(poll);socket?.close();
    report.processes=[];
    for(const client of children.slice(1)){
      if(client.child.exitCode===null && client.child.signalCode===null)client.child.kill();
      try{report.processes.push({pid:client.child.pid,...await bounded(client.done,3000,'forced client shutdown')});}
      catch(error){report.passed=false;report.cleanupError=error.message;}
    }
    if(harness.child.exitCode===null && harness.child.signalCode===null){
      harness.child.stdin.end('stop\n');
      try{await bounded(harness.done,5000,'harness shutdown');}catch{harness.child.kill();}
    }
    try{const exit=await bounded(harness.done,3000,'forced harness shutdown');report.processes.push({pid:harness.child.pid,...exit});
      if(exit.code!==0){report.passed=false;report.cleanupError='harness did not close cleanly';}}
    catch(error){report.passed=false;report.cleanupError=error.message;}
    report.finished=new Date().toISOString();fs.writeFileSync(path.join(root,'report.json'),JSON.stringify(report,null,2));
    console.log(JSON.stringify({passed:report.passed,report:path.join(root,'report.json'),midi:report.midi}));
  }
  assert(report.passed,report.cleanupError||report.error);return report;
}
module.exports={validateReady,cables,bounded,main};
if(require.main===module)main().catch(error=>{console.error(error.message);process.exitCode=1;});
