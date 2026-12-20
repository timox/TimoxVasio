const assert = require('node:assert/strict');
const fs = require('node:fs');
const vm = require('node:vm');
const html = fs.readFileSync(__dirname + '/Comparer.html', 'utf8');
const parts = [];
const element = () => ({style:{},append(x){parts.push(x.textContent || x)},replaceChildren(){parts.length=0}});
const input = {};
const document = {createElement:element,querySelector:s=>s==='main'?element():input};
vm.runInNewContext(html.split('<script>')[1].split('</script>')[0],{document});
const A=require('./results/RTL-A-24717218.json');
const B=require('./results/RTL-B-24767921.json');
const mock=(n,valid=12)=>({mode:'C',runs:[{mode:'C',driver:'VB-Matrix VASIO-8',
  sampleRate:48000,bufferFrames:n,medianMs:25,medianFrames:1200,valid}]});
async function compare(...reports){
  input.files=reports.map(r=>({text:async()=>JSON.stringify(r)}));
  await input.onchange();
  return parts.join(' ');
}
(async()=>{
  const text=await compare(A,B,mock(256),mock(128));
  assert.match(text,/C − A = 1.021 ms/);
  assert.match(text,/C − B = -4.042 ms/);
  assert.match(text,/B − A = 5.063 ms/);
  assert.match(await compare(mock(128),mock(128)),/Doublon/);
  assert.doesNotMatch(await compare(A,mock(256,0)),/C − A/);
  assert.match(await compare({mode:'ci',runs:[]}),/Rapport RTL attendu/);
})().catch(err=>{console.error(err);process.exitCode=1});
