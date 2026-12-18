(() => {
  'use strict';
  const {models, modelId, session} = window.ModelComparison;
  const $ = id=>document.getElementById(id);
  const node = (tag,text) => {
    const el=document.createElement(tag);
    el.textContent=text;
    return el;
  };
  async function generate(model,messages,show,signal) {
    show('Checking WebGPU support…');
    const adapter=await navigator.gpu?.requestAdapter();
    if (signal.aborted) return;
    if (!adapter) throw new Error('This browser cannot run a model here. Open the course link in a WebGPU browser with graphics acceleration enabled.');
    const id=modelId(model,adapter.features.has('shader-f16'));
    let engine, generating=false, unloading;
    const unload=()=>unloading ??= engine.unload().catch(()=>{});
    function stop() {
      if (generating) engine.interruptGenerate();
      else unload();
    }
    try {
      const {MLCEngine} = await import('https://cdn.jsdelivr.net/npm/@mlc-ai/web-llm@0.2.89/lib/index.js');
      if (signal.aborted) return;
      let last=-1;
      engine=new MLCEngine({initProgressCallback:info=>{
        const mark=Math.floor(info.progress*10);
        if (mark!==last) show('Preparing '+model.name+'… '+(mark*10)+'%');
        last=mark;
      }});
      signal.addEventListener('abort',stop,{once:true});
      await engine.reload(id);
      if (signal.aborted) return;
      generating=true;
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
      signal.removeEventListener('abort',stop);
      if (engine) await unload();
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
  const stopButton=$('stop-round'), retryButton=$('retry-models');
  const controls=[...document.querySelectorAll('#comparison-lab button, #comparison-lab textarea, #comparison-lab input')]
    .filter(el=>el!==stopButton && el!==retryButton);
  let running, retry;
  function actions() {
    stopButton.hidden=!running;
    retryButton.hidden=!retry;
    $('round-actions').hidden=!running && !retry;
  }
  function clearRetry() { retry=null; actions(); }
  function updateExample() {
    $('use-example').disabled=Boolean($('shared').value.trim());
  }
  $('shared').addEventListener('input',()=>{
    clearRetry();
    updateExample();
  });
  $('use-example').addEventListener('click',()=>{
    if (!$('shared').value.trim()) {
      $('shared').value=$('sample-text').textContent;
      clearRetry();
      updateExample();
    }
    $('shared').focus();
  });
  updateExample();
  stopButton.addEventListener('click',()=>running?.abort());
  retryButton.addEventListener('click',()=>{
    if (retry && retry.prompt===$('shared').value) send(retry.keys,$('shared'));
  });
  async function send(keys,field) {
    if (running) return;
    if (!keys.length || !field.value.trim()) {
      $('notice').textContent=!keys.length?'Select at least one model.':'Type a prompt first.';
      (!keys.length?$('smol-selected'):field).focus();
      return;
    }
    const shared=field===$('shared');
    const origin=document.activeElement===retryButton?$('shared-send'):document.activeElement;
    const pending=new Set(keys), failed=new Set();
    running=new AbortController();
    const {signal}=running;
    clearRetry();
    for (const el of controls) el.disabled=true;
    $('notice').textContent='Running selected models one at a time. You can stop without losing completed replies.';
    for (const k of keys) $(k+'-status').textContent='Queued';
    if (document.activeElement===document.body) stopButton.focus();
    try {
      const count=await compare.run(keys,field.value,(key,state)=>{
        if (state.error) failed.add(key);
        if (state.reply) pending.delete(key);
        update(key,state);
      },signal);
      if (signal.aborted) {
        for (const k of pending) if (!failed.has(k)) $(k+'-status').textContent='Stopped. No reply added.';
      }
      let notice=(signal.aborted?'Stopped. ':'')+count+' of '+keys.length+' responses ready.';
      if (!pending.size) {
        field.value='';
      } else if (shared) {
        const names=models.filter(m=>pending.has(m.key)).map(m=>m.name);
        retry={keys:[...pending],prompt:field.value};
        retryButton.textContent='Retry only '+names.join(', ');
        notice+=' Your prompt is still here. Retry only the unfinished models to keep completed conversations unchanged.';
      } else {
        notice+=' Your prompt is still here. Check the model message before trying again.';
      }
      $('notice').textContent=notice;
    } catch(err) { $('notice').textContent=err.message; }
    finally {
      const restore=document.activeElement===document.body || document.activeElement===stopButton;
      running=null;
      actions();
      for (const el of controls) el.disabled=false;
      updateExample();
      if (restore) (retry?retryButton:origin).focus();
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
    clearRetry();
    compare.reset();
    for (const m of models) {
      $(m.key+'-input').value='';
      $(m.key+'-status').textContent='Ready for a prompt.';
      $(m.key+'-thread').replaceChildren();
      $(m.key+'-variant').textContent='';
    }
    $('shared').value='';
    updateExample();
    $('notice').textContent='Conversations cleared. Model selection and reflection notes are unchanged.';
    $('shared').focus();
  };
})();
