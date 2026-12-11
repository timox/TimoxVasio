const {test}=require('node:test');
const assert=require('node:assert/strict');
const {validateReady,cables}=require('./run.cjs');
test('only the spawned isolated harness can authorize the API connection',()=>{
  const ready={event:'api.ready',protocol:'sdk-proof-harness-1',pid:42,port:53642,driverId:299};
  assert.equal(validateReady(ready,42),53642);
  for(const changed of [{pid:43},{port:52525},{protocol:'api.ready'},{driverId:1},{port:0},{port:70000}])
    assert.throws(()=>validateReady({...ready,...changed},42));
});
test('cables use the inventory identifiers and direction, never executable names',()=>{
  const source={pid:10},destination={pid:20};
  const state={virtualDrivers:[{outputEndpoints:[{id:'opaque-a',processId:10,channel:1},{id:'opaque-b',processId:10,channel:2}],
    inputEndpoints:[{id:'opaque-c',processId:20,channel:1},{id:'opaque-d',processId:20,channel:2}]}]};
  assert.deepEqual(cables(state,source,destination).map(c=>[c.sourceEndpointId,c.destinationEndpointId]),
    [['opaque-a','opaque-c'],['opaque-b','opaque-d']]);
  state.virtualDrivers[0].inputEndpoints.pop();assert.throws(()=>cables(state,source,destination));
});
