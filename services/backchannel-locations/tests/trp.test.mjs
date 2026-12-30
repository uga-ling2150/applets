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
const trpPage = 'https://uga-ling2150.github.io/applets/week_9/9A_turn_taking_trps.html';
const backchannelPage = 'https://uga-ling2150.github.io/applets/week_7/7A_backchannel_locations.html';
function oauthHarness(t) {
  const s = setup();
  const warnings = t.mock.method(console, 'warn', () => {});
  Object.assign(s.env,{GITHUB_CLIENT_ID:'test',GITHUB_CLIENT_SECRET:'test'});
  const github = t.mock.method(globalThis, 'fetch', async url => {
    if (url === 'https://github.com/login/oauth/access_token') return Response.json({access_token:'fake'});
    if (url === 'https://api.github.com/user') return Response.json({id:43101723,login:'teacher-test'});
    throw Error('Unexpected request');
  });
  async function begin(activity = '9a') {
    const response = await s.call('/teacher/start?activity='+encodeURIComponent(activity));
    const target = new URL(response.headers.get('location'));
    const state = target.searchParams.get('state');
    const cookie = response.headers.get('set-cookie');
    assert.equal(target.searchParams.get('code_challenge_method'),'S256');
    assert.equal(target.searchParams.get('redirect_uri'),'https://test/api/teacher/callback');
    assert.equal(target.searchParams.get('scope'),null);
    assert.ok(cookie.endsWith('; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=600'));
    const pair = cookie.split(';')[0];
    return {pair, state, name:pair.split('=')[0], callback:(cookies=pair, query='code=test') =>
      s.call('/teacher/callback?state='+state+'&'+query,'GET',null,{Cookie:cookies})};
  }
  const logs = () => warnings.mock.calls.map(c => c.arguments);
  const methods = () => github.mock.calls.map(c => c.arguments[1]?.method || 'GET');
  return {...s, begin, github, logs, methods};
}

test('classroom OAuth handles redirects manually on the deployed Workers compatibility date',async t=>{
  const s = oauthHarness(t), a = await s.begin();
  assert.ok((await a.callback()).headers.get('location').startsWith(trpPage+'#teacher-signin='));
  assert.deepEqual(s.methods(),['POST','GET']);
  for (const {arguments:[,options]} of s.github.mock.calls) {
    assert.equal(options.redirect,'manual');
    assert.ok(options.headers['User-Agent']);
  }
  const b = await s.begin();
  s.github.mock.mockImplementationOnce(async()=>{throw new TypeError('Network connection lost: private content');});
  const failed = await b.callback();
  assert.equal(failed.headers.get('location'),trpPage+'#teacher-error=exchange');
  assert.deepEqual(s.logs(),[['classroom-auth 9a exchange 0 disconnected']]);
});

test('9A never repeats a failed exchange, and logs only known reasons', async t => {
  const s = oauthHarness(t);
  const cases = [
    [503, 'private upstream text', 'exchange', 'no_token'],
    [200, 'bad_verification_code', 'exchange', 'bad_verification_code'],
    [200, 'redirect_uri_mismatch', 'configuration', 'redirect_uri_mismatch'],
    [429, 'rate_limit_exceeded', 'limited', 'rate_limit_exceeded']
  ];
  for (const [status,error,kind,reason] of cases) {
    const a = await s.begin();
    s.github.mock.mockImplementationOnce(async () => Response.json(
      {error, error_description:'private body', login:'private user'}, {status}
    ));
    const failed = await a.callback(a.pair,'code=private-code');
    assert.equal(failed.headers.get('location'),trpPage+'#teacher-error='+kind);
    assert.equal((await a.callback()).headers.get('location'),trpPage+'#teacher-error=expired');
    assert.deepEqual(s.logs().at(-1),['classroom-auth 9a exchange '+status+' '+reason]);
  }
  assert.deepEqual(s.methods(), cases.map(()=>'POST'));
  assert.equal(s.logs().length,cases.length);
});

test('9A exchange 429 no_token sends only a validated wait, never raw headers, and does not retry', async t => {
  const now = Date.UTC(2026,11,30,17,30,0,250);
  t.mock.method(Date, 'now', () => now);
  const s = oauthHarness(t);
  const after = seconds => new Date(now+seconds*1000).toUTCString();
  const reset = {'x-ratelimit-remaining':'0','x-ratelimit-reset':String(Math.floor(now/1000)+58)};
  const cases = [
    [{'retry-after':'12'},12],
    [{'retry-after':after(47)},47],
    [reset,58],
    [{...reset,'retry-after':'13'},58],
    [{...reset,'retry-after':after(90)},90],
    [{...reset,'retry-after':'private-value'},58],
    [{...reset,'x-ratelimit-remaining':'1'},0],
    [{...reset,'x-ratelimit-reset':'12&extra=private'},0],
    [{'retry-after':after(-20)},0],
    [{'retry-after':'0'},0],
    [{'retry-after':'1.5'},0],
    [{'retry-after':'-4'},0],
    [{'retry-after':'2027-01-01'},0],
    [{'retry-after':'99999999999999999999'},0],
    [{'retry-after':'77&code=private'},0],
    [{},0]
  ];
  for (const [headers, seconds] of cases) {
    const a = await s.begin();
    s.github.mock.mockImplementationOnce(async () => Response.json(
      {message:'private upstream details'}, {status:429,headers}
    ));
    const result = await a.callback(a.pair,'code=private-code');
    assert.equal(result.headers.get('location'),trpPage+'#teacher-error=limited'+(seconds?'&retry-after='+seconds:''));
  }
  assert.deepEqual(s.methods(),cases.map(()=> 'POST'));
  assert.deepEqual(s.logs(),cases.map(()=> ['classroom-auth 9a exchange 429 no_token']));
});

test('7A retains the original rate limit redirect without a wait parameter', async t => {
  const s = oauthHarness(t), a = await s.begin('7a');
  s.github.mock.mockImplementationOnce(async () => Response.json(
    {}, {status:429,headers:{'retry-after':'60'}}
  ));
  assert.equal((await a.callback()).headers.get('location'),backchannelPage+'#teacher-error=signin');
  assert.deepEqual(s.methods(),['POST']);
  assert.deepEqual(s.logs(),[['classroom-auth 7a exchange 429 no_token']]);
});

test('9A retries only the profile GET after a transient 503 and completes sign-in', async t => {
  const s = oauthHarness(t), a = await s.begin();
  s.github.mock.mockImplementationOnce(async () => new Response('private upstream details',{status:503}),1);
  const result = await a.callback();
  assert.ok(result.headers.get('location').startsWith(trpPage+'#teacher-signin='));
  assert.deepEqual(s.methods(),['POST','GET','GET']);
  assert.deepEqual(s.logs(),[['classroom-auth 9a profile 503 retry']]);
});

test('9A does not retry limited or unauthorized profile responses, or teachers outside the allowlist', async t => {
  const s = oauthHarness(t);
  const cases = [
    [503,{'retry-after':'5'},'limited&retry-after=5','rate_limit_exceeded'],
    [429,{'retry-after':'19'},'limited&retry-after=19','rate_limit_exceeded'],
    [429,{'retry-after':'private header'},'limited','rate_limit_exceeded'],
    [403,{'x-ratelimit-remaining':'0'},'limited','rate_limit_exceeded'],
    [429,{},'limited','rate_limit_exceeded'],
    [401,{},'profile','profile_failed'],
    [403,{},'profile','profile_failed'],
    [200,{},'unauthorized',null]
  ];
  const expected = [];
  for (const [status,headers,kind,reason] of cases) {
    const a = await s.begin(), first = s.github.mock.callCount();
    s.github.mock.mockImplementationOnce(async () => Response.json(
      {id:999, login:'private user', message:'private message'}, {status,headers}
    ),first+1);
    assert.equal((await a.callback()).headers.get('location'),trpPage+'#teacher-error='+kind);
    assert.deepEqual(s.methods().slice(first),['POST','GET']);
    if (reason) expected.push(['classroom-auth 9a profile '+status+' '+reason]);
    assert.deepEqual(s.logs(),expected);
  }
});

test('9A and 7A can sign in concurrently, with independent 9A attempts and single-use states',async t=>{
  const s = oauthHarness(t);
  const first = await s.begin(), other = await s.begin('https://example.com'), last = await s.begin();
  assert.equal(other.name, '__Host-7a-oauth');
  assert.equal(new Set([first.name, other.name, last.name]).size, 3);
  const jar = new Map([first,other,last].map(a=>[a.name,a.pair]));
  for(const a of [first,last,other]){
    const result = await a.callback([...jar.values()].join('; '));
    const page = a===other ? backchannelPage : trpPage;
    assert.ok(result.headers.get('location').startsWith(page+'#teacher-signin='));
    const clear = result.headers.get('set-cookie');
    assert.equal(clear,a.name+'=; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=0');
    jar.delete(a.name);
  }
  const again = await first.callback();
  assert.equal(again.headers.get('location'),trpPage+'#teacher-error=expired');
  assert.equal(s.github.mock.callCount(),6);
});

test('missing or swapped 9A cookies preserve the pending login, and cancellation clears only its cookie',async t=>{
  const s = oauthHarness(t);
  const a = await s.begin(), b = await s.begin();
  for(const cookies of ['',b.pair,a.name+'='+b.state,'__Host-7a-oauth='+a.state]){
    const result = await a.callback(cookies);
    assert.equal(result.headers.get('location'),trpPage+'#teacher-error=cookie');
    assert.equal(result.headers.get('set-cookie'),null);
  }
  const denied = await a.callback(b.pair+'; '+a.pair,'error=access_denied&activity=7a');
  assert.equal(denied.headers.get('location'),trpPage+'#teacher-error=denied');
  assert.ok(denied.headers.get('set-cookie').startsWith(a.name+'=;'));
  assert.equal((await a.callback()).headers.get('location'),trpPage+'#teacher-error=expired');
  assert.equal(s.github.mock.callCount(),0);
  assert.ok((await b.callback()).headers.get('location').startsWith(trpPage+'#teacher-signin='));
});

test('expired 9A sign-in returns to 9A with or without a retained browser cookie',async t=>{
  let now = Date.now();
  t.mock.method(Date, 'now', () => now);
  const s = oauthHarness(t), a = await s.begin(), b = await s.begin();
  now += 600001;
  for(const result of [await a.callback(),await b.callback('')]){
    assert.equal(result.headers.get('location'),trpPage+'#teacher-error=expired');
  }
  assert.equal(s.github.mock.callCount(),0);
});

test('9A keeps the shared 20-start quota and configuration errors on its fixed page',async t=>{
  const now = Date.now();
  t.mock.method(Date,'now',()=>now);
  const s = oauthHarness(t);
  const a = await s.begin();
  for(let i=1;i<20;i++)await s.begin(i%2?'7a':'9a');
  const busy = await s.call('/teacher/start?activity=9a');
  assert.equal(busy.headers.get('location'),trpPage+'#teacher-error=busy');
  delete s.env.GITHUB_CLIENT_ID;
  assert.equal((await a.callback()).headers.get('location'),trpPage+'#teacher-error=configuration');
  assert.equal(s.github.mock.callCount(),0);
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
