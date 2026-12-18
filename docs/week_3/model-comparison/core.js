/* Model identifiers checked against @mlc-ai/web-llm 0.2.89. */
(function(root,create){
  if (typeof module === 'object' && module.exports) module.exports = create();
  else root.ModelComparison = create();
})(globalThis, () => {
  'use strict';
  const models = [
    {key:'smol', name:'SmolLM2', size:'135M', lab:'Hugging Face', card:'HuggingFaceTB/SmolLM2-135M-Instruct',
      f16:'SmolLM2-135M-Instruct-q0f16-MLC',f32:'SmolLM2-135M-Instruct-q0f32-MLC'},
    {key:'qwen', name:'Qwen2.5', size:'0.5B', lab:'Alibaba Cloud', card:'Qwen/Qwen2.5-0.5B-Instruct',
      f16:'Qwen2.5-0.5B-Instruct-q4f16_1-MLC',f32:'Qwen2.5-0.5B-Instruct-q4f32_1-MLC'},
    {key:'gemma', name:'Gemma 3', size:'1B', lab:'Google DeepMind', card:'google/gemma-3-1b-it',
      f16:'gemma3-1b-it-q4f16_1-MLC'}
  ];
  function modelId(model,half) {
    if (half) return model.f16;
    if (model.f32) return model.f32;
    throw new Error('Gemma 3 requires shader-f16 support on this device. Try another model.');
  }

  // A round retains only complete pairs. Each model keeps a separate conversation.
  function session(generate) {
    const histories = new Map();
    let busy = false;
    async function run(keys,raw,onState,signal) {
      if (busy) throw new Error('Wait for the current round to finish.');
      if (!keys.length) throw new Error('Select at least one model.');
      if (!raw.trim()) throw new Error('Type a prompt first.');
      if (raw.length > 600) throw new Error('Shorten the prompt to 600 characters.');
      const selected = [...new Set(keys)].map(k=>models.find(m=>m.key===k));
      if (selected.includes(undefined)) throw new Error('Unknown model.');
      const prompt = {role:'user',content:raw.trim()};
      busy=true;
      let ok=0;
      try {
        // Limit peak GPU memory. Do not time other models' load time or waits in the queue.
        for (const model of selected) {
          if (signal?.aborted) break;
          const key=model.key, old=histories.get(key)||[];
          const messages=[...old,prompt];
          let reply;
          let cancel;
          try {
            // An import or model download may still be pending when the student stops.
            const output=generate(model,messages,message=>{
              if (!signal?.aborted) onState(key,{message});
            },signal);
            if (signal) {
              const stopped=new Promise(resolve=>{
                cancel=resolve;
                signal.addEventListener('abort',cancel,{once:true});
                if (signal.aborted) resolve();
              });
              reply=await Promise.race([output,stopped]);
              if (signal.aborted) break;
            } else reply=await output;
            if (!reply.content || !reply.content.trim()) throw new Error('No text was returned. Try a shorter prompt.');
          } catch(err) {
            if (signal?.aborted) break;
            onState(key,{error:err.message||'Generation failed. Try again.'});
            continue;
          } finally {
            if (cancel) signal.removeEventListener('abort',cancel);
          }
          histories.set(key,[...messages,{role:'assistant',content:reply.content}]);
          ok++;
          onState(key,{prompt:prompt.content,reply});
        }
        return ok;
      } finally { busy=false; }
    }
    return {run, reset() {
      if (busy) throw new Error('Wait for the current round to finish.');
      histories.clear();
    }};
  }
  return {session,models,modelId};
});
