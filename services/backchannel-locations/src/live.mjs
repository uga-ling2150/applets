// Classroom-only sessions. Existing individual collections and audit records are untouched.
import {CLIPS} from './recordings.mjs';
const json=(data,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'no-store'}});
const ID=/^[a-zA-Z0-9_-]{8,100}$/;
const isTRP=id=>typeof id==='string' && id.startsWith('trp-9a-') && Object.hasOwn(CLIPS,id);
export async function liveRequest({store,m,path,r,teacher,body,hash,duration,now=Date.now()}) {
 const query=new URL(r.url).searchParams;
 let id=query.get('session')||await store.get('live-current');
 let session=id?await store.get('live:'+id):null;
 // 9A keeps one room URL. A session owns its excerpt, response window and records.
 // Old sessions use the collection's original excerpt with no extension.
 const trp=isTRP(m.clipId);
 const recording=s=>trp && s?.clipId || m.clipId;
 if(trp)duration=CLIPS[recording(session)];
 const accepting=()=>session?.status==='ended' && now < session.responseUntil;
 // A legacy session had no setting. Keep that distinct from an explicit zero.
 const publicState=()=>({...(trp?{multiRecording:true}:{}),serverTime:Date.now(),code:m.code,clipId:recording(session),duration,expiresAt:m.expiresAt,session:session?{id:session.id,status:session.status,position:session.position,sampleAt:session.sampleAt,heartbeatAt:session.heartbeatAt,startAt:session.startAt,revision:session.revision,released:session.released,joined:session.joined,submitted:session.submitted,...(trp?{clipId:recording(session),postRollMs:session.postRollMs??null,responseUntil:session.responseUntil??null}:{})}:null});
 if(path==='/live'&&r.method==='GET'){const sessions=teacher?[...(await store.list({prefix:'live:'})).values()].map(s=>({id:s.id,createdAt:s.createdAt,status:s.status,...(trp?{clipId:recording(s)}:{})})):undefined;return json({...publicState(),sessions});}
 if(path==='/live-control'&&r.method==='POST') {
  if(!teacher)return json({error:'Teacher sign-in is required.'},403);
  const b=await body(r);
  if(b.action==='prepare') {
   if(trp&&query.has('session'))return json({error:'Prepare the next recording from the current classroom.'},409);
   if(accepting())return json({error:'Wait for the response window to close.'},409);
   if(session&&!['ended','cancelled'].includes(session.status))return json({error:'Finish or cancel the current classroom before preparing another.'},409);
   let recordingOptions={};
   if(trp&&(b.clipId!==undefined||b.postRollMs!==undefined)) {
    const selected=b.clipId??m.clipId, postRollMs=b.postRollMs??2000;
    if(!isTRP(selected))return json({error:'Choose a 9A recording for a 9A classroom.'},400);
    if(!Number.isInteger(postRollMs)||postRollMs<0||postRollMs>10000)return json({error:'Choose 0 to 10000 whole milliseconds.'},400);
    recordingOptions={clipId:selected,postRollMs};
    duration=CLIPS[selected];
   }
   const count=await store.get('live-count')||0;if(count>=20)return json({error:'Start a new collection for more classroom sessions.'},429);
   id=crypto.randomUUID();session={id,...recordingOptions,createdAt:now,status:'ready',position:0,sampleAt:now,heartbeatAt:now,startAt:null,revision:0,joined:0,submitted:0,released:false,controller:null};
   await store.put({'live-current':id,'live-count':count+1,['live:'+id]:session});return json(publicState());
  }
  if(!session||b.sessionId!==session.id)return json({error:'The classroom session has changed. Refresh its state.'},409);
  if(trp&&session.status==='ended'&&(b.action!=='release'||accepting()))return json({error:'Wait for responses or prepare a new recording.'},409);
  if(b.action==='release') {if(session.status!=='ended')return json({error:'Finish playback before sharing results.'},409);session.released=true;}
  else if(b.action==='cancel') {session.status='cancelled';session.heartbeatAt=now;session.revision++;}
  else {
   if(!ID.test(b.controller||''))return json({error:'Invalid teacher controller.'},400);
   if(session.controller&&session.controller!==b.controller&&now-session.heartbeatAt<5000)return json({error:'Another teacher tab is controlling playback. Use that tab, or close it and wait five seconds.'},409);
   if(['ended','cancelled'].includes(session.status))return json({error:'This classroom has finished. Prepare a new one.'},409);
   if(b.action==='start') {if(!['ready','paused'].includes(session.status)&&now-session.heartbeatAt<5000)return json({error:'Playback is already starting or running.'},409);session.status='countdown';session.startAt=now+3000;session.revision++;}
   else if(b.action==='anchor') {
    if(b.revision!==session.revision)return json({error:'Playback state changed. Refresh before continuing.'},409);
    if(!['running','paused','ended'].includes(b.status)||!Number.isFinite(b.position)||b.position<0||b.position>duration||!Number.isFinite(b.sampleAt)||Math.abs(b.sampleAt-now)>5000)return json({error:'Invalid playback position or clock. Reconnect before continuing.'},400);
    if(b.sampleAt<session.sampleAt)return json({error:'An older playback update was ignored.'},409);
    // No backward seeking within a session: comparisons always use one continuous pass.
    if(b.position<session.position-0.05)return json({error:'Rewinding requires a new classroom session.'},409);
    session.status=b.status;session.position=b.position;session.sampleAt=b.sampleAt;session.startAt=null;
    if(trp&&b.status==='ended'&&session.postRollMs)session.responseUntil=b.sampleAt+session.postRollMs;
   } else return json({error:'Unknown classroom action.'},400);
   session.controller=b.controller;session.heartbeatAt=now;
  }
  await store.put('live:'+id,session);return json(publicState());
 }
 if(!session)return json({error:'Wait for the teacher to prepare a classroom.'},404);
 if(path==='/live-results'&&r.method==='GET') {
  if(!teacher&&!session.released)return json({error:'The teacher has not shared this classroom comparison.'},403);
  const records=[...(await store.list({prefix:'live-record:'+id+':'})).values()].filter(x=>x.complete).sort((a,b)=>a.participant-b.participant);
  return json({...publicState(),records:records.map(x=>({participant:x.participant,marks:x.marks,exposed:x.exposed,late:x.late,...(teacher?{submittedAt:x.submittedAt,updatedAt:x.updatedAt}: {})}))});
 }
 const key=r.headers.get('X-Participant-Key')||'';if(!/^[a-zA-Z0-9-]{36,100}$/.test(key))return json({error:'Join from your student browser first.'},401);
 const recordKey='live-record:'+id+':'+await hash(key);let record=await store.get(recordKey);
 if(path==='/live-join'&&r.method==='POST') {
  if(!record) {
   if(['ended','cancelled'].includes(session.status))return json({error:'This classroom is finished. You can view its comparison when shared.'},409);
   if(session.joined>=60)return json({error:'This classroom is full (60 browsers).'},409);
   record={participant:++session.joined,marks:[],exposed:false,late:!['ready','countdown'].includes(session.status),complete:false,sequence:0,updatedAt:now,submittedAt:null};await store.put({[recordKey]:record,['live:'+id]:session});
  }
  return json({...publicState(),record});
 }
 if(path==='/live-save'&&r.method==='POST') {
  if(!record)return json({error:'Join this classroom before saving.'},401);
  const b=await body(r);
  // Delayed retries are valid. Bound the recorded time, not the request's arrival.
  const limit=trp?Math.round(duration*1000+(session.postRollMs??0))/1000:duration;
  if(!Array.isArray(b.marks)||b.marks.length>(trp?1:300)||!b.marks.every((t,i)=>Number.isFinite(t)&&t>=0&&t<=limit&&(!i||t-b.marks[i-1]>=0.12))||typeof b.exposed!=='boolean'||!Number.isInteger(b.sequence)||b.sequence<1||typeof b.complete!=='boolean')return json({error:'Invalid classroom record.'},400);
  if(b.sequence<=record.sequence)return json({ok:true,record});
  if(record.complete)return json({error:'This submitted classroom record cannot be changed.'},409);
  if(session.status==='cancelled')return json({error:'This classroom was cancelled. Download your local clicks if needed.'},409);
  if(trp&&session.clipId&&record.marks.length&&b.marks[0]!==record.marks[0])return json({error:'Your choice for this recording is already saved.'},409);
  if(b.complete&&(session.status!=='ended'||accepting()))return json({error:'Wait for the teacher playback and response window to finish.'},409);
  record={...record,marks:b.marks,exposed:record.exposed||b.exposed,sequence:b.sequence,complete:b.complete,updatedAt:now,submittedAt:b.complete?now:null};
  if(record.complete)session.submitted++;
  await store.put({[recordKey]:record,['live:'+id]:session});return json({ok:true,record});
 }
 return json({error:'Not found.'},404);
}
