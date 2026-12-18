import test from 'node:test';
import assert from 'node:assert/strict';
import worker,{BackchannelRoom} from '../src/worker.mjs';
import {CLIPS} from '../src/recordings.mjs';
class Store {
  data=new Map();
  async get(k){return structuredClone(this.data.get(k));}
  async put(k,v){if(typeof k==='string')this.data.set(k,structuredClone(v));else for(const [a,b] of Object.entries(k))this.data.set(a,structuredClone(b));}
  async list({prefix}){return new Map([...this.data].filter(([k])=>k.startsWith(prefix)));}
  async delete(k){this.data.delete(k);}
  async deleteAll(){this.data.clear();}
  async setAlarm(){}
}
function setup(){
  const objects=new Map();
  const env={GITHUB_TEACHER_IDS:'43101723',ROOMS:{idFromName:x=>x,get:id=>{
    if(!objects.has(id))objects.set(id,new BackchannelRoom({storage:new Store()},env));
    return {fetch:(input,init)=>objects.get(id).fetch(input instanceof Request?input:new Request(input,init))};
  }}};
  const call=(p,method='GET',body,headers={})=>worker.fetch(new Request('https://test/api'+p,{method,headers:{'Content-Type':'application/json',...headers},...(body?{body:JSON.stringify(body)}:{})}),env);
  return {env,call};
}
async function login(s){
 const auth=s.env.ROOMS.get('teacher-account');
 const issued=await auth.fetch('https://internal/auth/issue',{method:'POST',body:JSON.stringify({id:43101723,login:'teacher-test'})});
 const {handoff}=await issued.json();return (await(await s.call('/teacher/exchange','POST',{handoff})).json()).token;
}
test('public health advertises 9A support without accessing any Durable Object', async () => {
  let accesses = 0;
  const env = {get ROOMS() { accesses++; throw Error('Health must not touch storage'); }};
  const result = await worker.fetch(new Request('https://test/api/health', {
    headers: {Origin:'https://uga-ling2150.github.io'}
  }), env);
  assert.equal(accesses, 0);
  assert.equal(result.status, 200);
  assert.equal(result.headers.get('Cache-Control'), 'no-store');
  assert.equal(result.headers.get('Access-Control-Allow-Origin'), 'https://uga-ling2150.github.io');
  assert.deepEqual(await result.json(), {ok:true, version:'7a-live-1', trpMultiRecording:true});
});

test('9A distinguishes a legacy recording from a deliberate zero-length response window', async () => {
  const s = setup(), teacher = {Authorization:'Bearer ' + await login(s)};
  const clipId = 'trp-9a-access-v1';
  const {code} = await (await s.call('/current?clipId=' + clipId)).json();
  const base = '/rooms/' + code;
  const control = async data => (await s.call(base + '/live-control', 'POST', data, teacher)).json();
  const legacy = await control({action:'prepare'});
  assert.equal(legacy.multiRecording, true);
  assert.equal(legacy.session.postRollMs, null);
  const student = {'X-Participant-Key':crypto.randomUUID()};
  await s.call(base + '/live-join', 'POST', {}, student);
  const delayed = {marks:[legacy.duration + 0.001], sequence:1, complete:false, exposed:false};
  assert.equal((await s.call(base + '/live-save', 'POST', delayed, student)).status, 400);
  await control({action:'cancel', sessionId:legacy.session.id});
  const next = await control({action:'prepare', clipId});
  assert.equal(next.session.postRollMs, 2000);
  await control({action:'cancel', sessionId:next.session.id});
  const zero = await control({action:'prepare', clipId, postRollMs:0});
  assert.equal(zero.session.postRollMs, 0);
  assert.equal((await (await s.call(base + '/live')).json()).session.postRollMs, 0);
  const previous = await (await s.call(base + '/live?session=' + legacy.session.id)).json();
  assert.equal(previous.session.postRollMs, null);
});

test('TRP collections are separate for all five excerpts and from Backchannel',async()=>{
 const s=setup();const codes=[];
 for(const [id,duration] of Object.entries(CLIPS).filter(([id])=>id.startsWith('trp-9a-'))){
  const r=await s.call('/current?clipId='+id);assert.equal(r.status,200);const collection=await r.json();codes.push(collection.code);
  assert.equal(collection.clipId,id);assert.equal((await(await s.call('/rooms/'+collection.code)).json()).duration,duration);
 }
 codes.push((await(await s.call('/current')).json()).code);assert.equal(new Set(codes).size,6);
 assert.equal((await s.call('/current?clipId=__proto__')).status,400);
});
test('TRP accepts one click or no click, preserves retries, and protects unreleased results',async()=>{
 const s=setup(),token=await login(s),teacher={Authorization:'Bearer '+token};
 const {code}=await(await s.call('/current?clipId=trp-9a-access-v1')).json(),base='/rooms/'+code;
 assert.equal((await s.call(base+'/live-control','POST',{action:'prepare'})).status,403);
 const {session}=await(await s.call(base+'/live-control','POST',{action:'prepare'},teacher)).json();
 const keys=Array.from({length:60},()=>crypto.randomUUID());
 for(const key of keys)assert.equal((await s.call(base+'/live-join','POST',{}, {'X-Participant-Key':key})).status,200);
 const h={'X-Participant-Key':keys[0]},save={marks:[2],exposed:false,sequence:1,complete:false};
 assert.equal((await s.call(base+'/live-save','POST',{...save,marks:[2,3]},h)).status,400);
 assert.equal((await s.call(base+'/live-save','POST',save,h)).status,200);
 assert.equal((await s.call(base+'/live-save','POST',{...save,marks:[3]},h)).status,200);
 const own=await(await s.call(base+'/live-join','POST',{},h)).json();assert.deepEqual(own.record.marks,[2]);
 assert.equal((await s.call(base+'/live-results')).status,403);
 const control={sessionId:session.id,controller:crypto.randomUUID()};
 await s.call(base+'/live-control','POST',{...control,action:'start'},teacher);
 const current=(await(await s.call(base+'/live')).json()).session;
 await s.call(base+'/live-control','POST',{...control,action:'anchor',revision:current.revision,status:'ended',position:6.77,sampleAt:Date.now()},teacher);
 for(let i=0;i<keys.length;i++)assert.equal((await s.call(base+'/live-save','POST',{marks:i?[3]:[],exposed:false,sequence:2,complete:true},{'X-Participant-Key':keys[i]})).status,200);
 assert.equal((await s.call(base+'/live-save','POST',{...save,sequence:3},h)).status,409);
 await s.call(base+'/live-control','POST',{sessionId:session.id,action:'release'},teacher);
 const results=await(await s.call(base+'/live-results')).json();assert.equal(results.records.length,60);assert.equal(results.records[0].marks.length,0);
 assert.ok(results.records.every(r=>!Object.hasOwn(r,'submittedAt')));
});
test('9A OAuth returns only to the allowlisted page and retains PKCE and single-use state',async()=>{
 const s=setup();Object.assign(s.env,{GITHUB_CLIENT_ID:'test',GITHUB_CLIENT_SECRET:'test'});
 const response=await s.call('/teacher/start?activity=9a');const target=new URL(response.headers.get('location')),state=target.searchParams.get('state');
 assert.equal(target.searchParams.get('code_challenge_method'),'S256');assert.equal(target.searchParams.get('scope'),null);
 const original=globalThis.fetch;globalThis.fetch=async url=>String(url).includes('access_token')?Response.json({access_token:'fake'}):Response.json({id:43101723,login:'teacher-test'});
 try {
  const result=await s.call('/teacher/callback?state='+state+'&code=test','GET',null,{Cookie:'__Host-7a-oauth='+state});
  assert.match(result.headers.get('location'),/^https:\/\/uga-ling2150\.github\.io\/applets\/week_9\/9A_turn_taking_trps\.html#teacher-signin=/);
  const again=await s.call('/teacher/callback?state='+state+'&code=test','GET',null,{Cookie:'__Host-7a-oauth='+state});assert.match(again.headers.get('location'),/teacher-error=signin$/);
  const other=await s.call('/teacher/start?activity=https://example.com');const state2=new URL(other.headers.get('location')).searchParams.get('state');
  const returned=await s.call('/teacher/callback?state='+state2+'&code=test','GET',null,{Cookie:'__Host-7a-oauth='+state2});assert.ok(returned.headers.get('location').includes('/week_7/7A_backchannel_locations.html'));
 }finally{globalThis.fetch=original;}
});

test('9A keeps one room, separates successive clips, and accepts a delayed retry for the correct recording', async t => {
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const s = setup(), teacher = {Authorization:'Bearer ' + await login(s)};
  const student = {'X-Participant-Key':crypto.randomUUID()};
  const {code} = await (await s.call('/current?clipId=trp-9a-access-v1')).json();
  const base = '/rooms/' + code;
  const control = (body, id = '') => s.call(base + '/live-control' + (id ? '?session=' + id : ''), 'POST', body, teacher);
  const join = id => s.call(base + '/live-join?session=' + id, 'POST', {}, student);
  const save = (id, marks, sequence, complete) => s.call(base + '/live-save?session=' + id, 'POST', {marks, sequence, complete, exposed:false}, student);
  const first = 'trp-9a-email-v1', next = 'trp-9a-beeping-v1';
  const prepare = (clipId, postRollMs) => control({action:'prepare', clipId, postRollMs});
  for (const ms of [-1, 10001, 1.25, '1000']) assert.equal((await prepare(first, ms)).status, 400);
  for (const id of ['__proto__','trp-9a-nope','ami-is1008b-b-383000-450300-v1']) assert.equal((await prepare(id, 100)).status, 400);
  const start = await (await prepare(first)).json();
  const a = start.session.id;
  assert.equal(start.clipId, first);
  assert.equal(start.duration, 6.15);
  assert.equal(start.session.postRollMs, 2000);
  assert.equal((await join(a)).status, 200);
  const end = async (sessionId, duration) => {
    const controller = crypto.randomUUID();
    const d = await (await control({action:'start', sessionId, controller}, sessionId)).json();
    now += duration * 1000 + 3000;
    return (await control({action:'anchor', controller, sessionId, status:'ended',
      position:duration, revision:d.session.revision, sampleAt:now}, sessionId)).json();
  };
  const previous = await end(a, 6.15);
  assert.equal(previous.session.responseUntil, now + 2000);
  now += 1200;
  assert.equal((await save(a, [8.151], 1, false)).status, 400);
  assert.equal((await save(a, [7.35], 1, false)).status, 200);
  assert.equal((await save(a, [7.34], 2, false)).status, 409);
  assert.equal((await save(a, [], 2, false)).status, 409);
  assert.equal((await save(a, [7.35], 2, true)).status, 409);
  assert.equal((await control({action:'release', sessionId:a})).status, 409);
  assert.equal((await prepare(next)).status, 409);
  now += 800;
  const current = await (await prepare(next, 500)).json();
  const b = current.session.id;
  assert.notEqual(a, b);
  assert.equal(current.duration, 12.5);
  assert.equal(current.session.postRollMs, 500);
  assert.equal(current.session.joined, 0);
  assert.equal((await control({action:'prepare', clipId:next}, a)).status, 409);
  const fresh = await (await join(b)).json();
  assert.equal(fresh.record.participant, 1);
  assert.deepEqual(fresh.record.marks, []);
  assert.equal((await save(a, [7.35], 2, true)).status, 200);
  assert.equal((await save(a, [7.35], 2, true)).status, 200);
  assert.equal((await control({action:'release', sessionId:a}, a)).status, 200);
  const shared = await (await s.call(base + '/live-results?session=' + a)).json();
  assert.equal(shared.clipId, first);
  assert.equal(shared.session.submitted, 1);
  assert.deepEqual(shared.records[0].marks, [7.35]);
  assert.equal(Object.hasOwn(shared.records[0], 'submittedAt'), false);
  assert.equal((await s.call(base + '/live-results')).status, 403);
  const currentState = await (await s.call(base + '/live','GET',undefined,teacher)).json();
  assert.equal(currentState.session.id, b);
  assert.equal(currentState.session.submitted, 0);
  assert.equal(currentState.sessions.find(x => x.id === a).clipId, first);
  await end(b, 12.5);
  now += 501;
  assert.equal((await save(b, [13.001], 1, true)).status, 400);
  assert.equal((await save(b, [], 1, true)).status, 200);
  const latest = await (await s.call(base + '/live-results','GET',undefined,teacher)).json();
  assert.equal(latest.clipId, next);
  assert.equal(latest.records.length, 1);
  assert.deepEqual(latest.records[0].marks, []);
  assert.equal((await (await join(a)).json()).record.complete, true);
});
