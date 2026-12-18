(() => {
  'use strict';
  const {models, modelId, session} = window.ModelComparison;
  const $ = id=>document.getElementById(id);
  const node = (tag,text) => {
    const el=document.createElement(tag);
    el.textContent=text;
    return el;
  };
  async function generate(model,messages,show) {
    show('Checking WebGPU support…');
    const adapter=await navigator.gpu?.requestAdapter();
    if (!adapter) throw new Error('This device has no available WebGPU adapter. Try a supported browser on a device with GPU acceleration, using HTTPS or localhost.');
    const id=modelId(model,adapter.features.has('shader-f16'));
    let engine;
    try {
      const {CreateMLCEngine} = await import('https://cdn.jsdelivr.net/npm/@mlc-ai/web-llm@0.2.89/lib/index.js');
      let last=-1;
      engine=await CreateMLCEngine(id,{initProgressCallback:info=>{
        const mark=Math.floor(info.progress*10);
        if (mark!==last) show('Preparing '+model.name+'… '+(mark*10)+'%');
        last=mark;
      }});
      show('Generating a response…');
      const t=performance.now();
      const result=await engine.chat.completions.create({
        messages,temperature:0,max_tokens:128,stream:false
      });
      const duration=(performance.now()-t)/1000;
      const answer=result.choices[0];
      return {content:answer.message.content,seconds:duration, truncated:answer.finish_reason==='length', id};
    } catch(error) {
      if (/context|length|tokens.*exceed/i.test(error.message)) throw new Error('This conversation is too long. Reset and try a shorter prompt.');
      throw new Error('Cannot load or run this model. Check network access, browser storage and GPU memory. Retry this model alone.');
    } finally {
      if (engine) await engine.unload().catch(()=>{});
    }
  }
  const compare=session(generate);
  function update(key,state) {
    const status=$(key+'-status');
    if (state.message || state.error) {
      status.textContent=state.message||state.error;
      return;
    }
    const {reply,prompt}=state;
    const pair=node('li','');
    for (const [label,text] of [['You',prompt],['Model',reply.content]]) {
      const p=node('p','');
      p.append(node('strong',label+'  '),text);
      pair.append(p);
    }
    $(key+'-thread').append(pair);
    status.textContent='Generation took '+reply.seconds.toFixed(2)+' s.'+(reply.truncated?' Stopped at 128 tokens.':'');
    $(key+'-variant').textContent=reply.id;
  }
  const controls=[...document.querySelectorAll('#comparison-lab button, #comparison-lab textarea, #comparison-lab input')];
  async function send(keys,field) {
    if (!keys.length || !field.value.trim()) {
      $('notice').textContent=!keys.length?'Select at least one model.':'Type a prompt first.';
      (!keys.length?$('smol-selected'):field).focus();
      return;
    }
    const origin=document.activeElement;
    for (const el of controls) el.disabled=true;
    $('notice').textContent='Running selected models one at a time. You can read the results below.';
    for (const k of keys) $(k+'-status').textContent='Queued';
    try {
      const count=await compare.run(keys,field.value,update);
      $('notice').textContent=`${count} of ${keys.length} responses ready.`+
        (count===keys.length?'':' Check the message for each unavailable model. Your prompt is still here.');
      if (count===keys.length) field.value='';
    } catch(err) { $('notice').textContent=err.message; }
    finally {
      for(const el of controls) el.disabled=false;
      if (document.activeElement===document.body) origin.focus();
    }
  }
  for (const model of models) {
    $(model.key+'-send').onclick=()=>send([model.key],$(model.key+'-input'));
  }
  function selection(on) {
    models.forEach(m=>$(m.key+'-selected').checked=on);
  }
  $('all-models').onclick=()=>selection(true);
  $('none').onclick=()=>selection(false);
  $('shared-send').onclick=()=>send(models.filter(m=>$(m.key+'-selected').checked).map(m=>m.key),$('shared'));
  $('reset').onclick=()=>{
    compare.reset();
    for (const m of models) {
      $(m.key+'-input').value='';
      $(m.key+'-status').textContent='Ready for a prompt.';
      $(m.key+'-thread').replaceChildren();
      $(m.key+'-variant').textContent='';
    }
    $('shared').value='';
    $('notice').textContent='Conversations cleared. Model selection and reflection notes are unchanged.';
    $('shared').focus();
  };
})();
