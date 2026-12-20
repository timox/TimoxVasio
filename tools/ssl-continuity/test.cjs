const assert = require('node:assert/strict');
const script = require('node:fs').readFileSync(__dirname+'/Controle.html','utf8').split('<script>')[1].split('</script>')[0];
const {analyse,decode,wav} = Function(script+';return {analyse,decode,wav}')();
const original=decode(wav());
const p=48000*45+17;
for(const kind of ['clean','silence','skip','repeat','insert']){
 const x=new Float32Array(original.length+500);
 x.set(original,123);
 if(kind==='silence')x.fill(0,p,p+256);
 if(kind==='skip')x.copyWithin(p,p+256);
 if(kind==='repeat')x.copyWithin(p,p-256,p);
 if(kind==='insert')x.copyWithin(p,p-256);
 for(let i=0;i<x.length;i++)x[i]*=.25;
 const r=analyse(x);
 console.log(kind,r.valid,r.events.slice(0,3));
 assert(r.valid);
 assert.equal(r.events.length,kind==='clean'?0:kind==='repeat'?2:1);
 if(kind==='skip')assert.equal(r.events[0].phaseShiftFrames,256);
 if(kind==='insert')assert.equal(r.events[0].phaseShiftFrames,-256);
}
assert(!analyse(original.slice(0,48000)).valid);
assert.throws(()=>analyse(new Float32Array(50000)));
