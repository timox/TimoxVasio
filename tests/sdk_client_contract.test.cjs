const {test}=require('node:test');
const assert=require('node:assert/strict');
const Ajv=require('../gui/node_modules/ajv');
const schema=require('../api/schemas/api-v1.json');
const ajv=new Ajv({strict:false});ajv.addSchema(schema);
test('virtual inventory ports expose their owning PID without parsing their IDs',()=>{
  const validate=ajv.compile({$ref:`${schema.$id}#/definitions/endpoint`});
  assert.equal(validate({id:'opaque-port',name:'Input',direction:'input',channel:1,processId:42,processStart:'12345'}),true,
    JSON.stringify(validate.errors));
});
test('routing publications require nonempty sources and outputs as the server does',()=>{
  const validate=ajv.compile({$ref:`${schema.$id}#/definitions/clientRoutingReport`});
  const source={id:'in',name:'Input',inputChannels:[1],gain:1,mute:false};
  const output={id:'out',name:'Output',outputChannels:[1],gain:1};
  const report={clientId:'proof',processId:42,processName:'proof.exe',revision:1,sources:[source],outputs:[output],routes:[]};
  assert.equal(validate(report),true);
  assert.equal(validate({...report,sources:[]}),false);
  assert.equal(validate({...report,outputs:[]}),false);
});
