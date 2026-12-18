const test = require('node:test');
const assert = require('node:assert/strict');
const {models,modelId,session} = require('../docs/week_3/model-comparison/core.js');
const noop=()=>{};
test('use the matching WebLLM device variant or explain the missing feature',()=>{
  assert.deepEqual(models.map(m=>m.card),['HuggingFaceTB/SmolLM2-135M-Instruct','Qwen/Qwen2.5-0.5B-Instruct','google/gemma-3-1b-it']);
  models.forEach(m=>assert.match(modelId(m,true),/f16/));
  models.slice(0,2).forEach(m=>assert.match(modelId(m,false),/f32/));
  assert.throws(()=>modelId(models[2],false),/shader-f16/);
});
test('share prompts but keep follow-ups and replies separate, then clear histories',async()=>{
  const calls=[];
  const app=session(async(m,msgs)=>{
    calls.push([m.key,...msgs.map(r=>r.content)]);
    return {content:'from '+m.key};
  });
  assert.equal(await app.run(['smol','qwen','smol'],' first ',noop),2);
  await app.run(['qwen'],'follow up',noop);
  await app.run(['smol'],'another',noop);
  app.reset();
  await app.run(['qwen'],'fresh',noop);
  assert.deepEqual(calls,[['smol','first'],['qwen','first'],['qwen','first','from qwen','follow up'],
    ['smol','first','from smol','another'],['qwen','fresh']]);
});
test('partial errors do not fabricate assistant responses or lose successful pairs',async()=>{
  const results=[],lengths=[];
  const app=session(async (model,messages,progress)=>{
    progress('Preparing'); lengths.push(messages.length);
    if(model.key==='qwen')throw new Error('unavailable');
    return {content:model.key==='smol'?'ok':' '};
  });
  for (let i=0;i<2;i++)
    assert.equal(await app.run(['qwen','smol','gemma'],'same',(k,event)=>results.push([k,event])),1);
  assert.deepEqual(lengths,[1,1,1,1,3,1]);
  assert.equal(results.filter(([,v])=>v.error).length,4);
});
test('empty, oversized and conflicting actions are rejected before inference',async()=>{
  let resume;
  const app=session(()=>new Promise(resolve=>{resume=resolve}));
  for(const [keys,text] of [[[],'abc'],[['invalid'],'abc'],[['smol'],' '],[['smol'],'x'.repeat(601)]])
    await assert.rejects(app.run(keys,text,noop));
  const r=app.run(['smol'],'ok',noop);
  assert.throws(()=>app.reset(),/Wait/);
  await assert.rejects(app.run(['smol'],'again',noop),/Wait/);
  resume({content:'done'});
  assert.equal(await r,1);
});
test('stop keeps completed replies, drops a late answer, and skips queued models',async()=>{
  const request=new AbortController();
  let finish,announce;
  const entered=new Promise(resolve=>{announce=resolve});
  const events=[],seen=[];
  const app=session(async(m,msgs,show,signal)=>{
    seen.push([m.key,msgs.length]);
    if(m.key==='qwen' && signal===request.signal) {
      announce();
      const output=await new Promise(resolve=>{finish=resolve});
      show('stale progress');
      return output;
    }
    return {content:'done'};
  });
  const first=app.run(['smol','qwen','gemma'],'first',(k,s)=>events.push([k,s]),request.signal);
  await entered;
  request.abort();
  assert.equal(await first,1);
  assert.equal(await app.run(['qwen','gemma'],'first',noop),2);
  finish({content:'late'});
  await new Promise(resolve=>setImmediate(resolve));
  assert.deepEqual(events.map(([k])=>k),['smol']);
  await app.run(['smol','qwen','gemma'],'next',noop);
  assert.deepEqual(seen,[['smol',1],['qwen',1],['qwen',1],['gemma',1],['smol',3],['qwen',3],['gemma',3]]);
});
test('a cancelled request never starts a model and does not lock the next turn',async()=>{
  let count=0;
  const app=session(async()=>{count++;return {content:'ok'}});
  const request=new AbortController();
  request.abort();
  assert.equal(await app.run(['smol'],'first',noop,request.signal),0);
  assert.equal(count,0);
  assert.equal(await app.run(['smol'],'fresh',noop),1);
});
