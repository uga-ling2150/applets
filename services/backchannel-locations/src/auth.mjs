const json=(data,status=200)=>Response.json(data,{status,headers:{'Cache-Control':'no-store'}});
export const digest=async value=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(value))),x=>x.toString(16).padStart(2,'0')).join('');
export const token=()=>crypto.randomUUID()+crypto.randomUUID();
export async function authHandle(ctx,env,r,readBody){
 const store=ctx.storage,path=new URL(r.url).pathname,now=Date.now();
 const bearer=r.headers.get('Authorization')?.match(/^Bearer ([a-zA-Z0-9-]{72})$/)?.[1];
 const sessionKey=bearer?'session:'+await digest(bearer):'';
 const session=sessionKey?await store.get(sessionKey):null;
 const loggedIn=session&&session.expiresAt>now&&(env.GITHUB_TEACHER_IDS||'').split(',').map(x=>x.trim()).includes(session.teacherId);
 if(path==='/auth/check')return loggedIn?json({username:session.username,teacherId:session.teacherId}):json({error:'Please sign in with your authorized GitHub account.'},401);
 if(path==='/auth/logout'){if(sessionKey)await store.delete(sessionKey);return json({ok:true});}
 if(path==='/auth/add-room'){const room=await readBody(r);await store.put('room:'+room.code,room);return json({ok:true});}
 if(path==='/auth/rooms'){if(!loggedIn)return json({error:'Teacher sign-in is required.'},401);const rooms=[...(await store.list({prefix:'room:'})).values()].filter(x=>x.expiresAt>now&&x.teacherId===session.teacherId).sort((a,b)=>b.createdAt-a.createdAt);return json({username:session.username,rooms});}
 if(path==='/auth/new-state'){const b=await readBody(r);const rate='rate:'+Math.floor(now/600000)+':'+await digest(r.headers.get('CF-Connecting-IP')||'unknown');const n=await store.get(rate)||0;if(n>=20)return json({error:'Too many sign-in attempts. Try again in 10 minutes.'},429);await store.put(rate,n+1);await store.put('state:'+await digest(b.state),{verifier:b.verifier,activity:b.activity==='9a'?'9a':'7a',expiresAt:now+600000});await store.put('auth-store',true);await store.setAlarm(now+86400000);return json({ok:true});}
 if(path==='/auth/use-state'){const b=await readBody(r),key='state:'+await digest(b.state),value=await store.get(key);await store.delete(key);return value&&value.expiresAt>now?json(value):json({error:'Sign-in expired. Please try again.'},401);}
 if(path==='/auth/issue'){const b=await readBody(r);const allowed=(env.GITHUB_TEACHER_IDS||'').split(',').map(x=>x.trim());if(!allowed.includes(String(b.id)))return json({error:'This GitHub account is not authorized as a teacher.'},403);const handoff=token();await store.put('handoff:'+await digest(handoff),{teacherId:String(b.id),username:b.login,expiresAt:now+60000});return json({handoff});}
 if(path==='/auth/exchange'&&r.method==='POST'){const b=await readBody(r);if(typeof b.handoff!=='string'||b.handoff.length>100)return json({error:'Invalid sign-in response.'},400);const key='handoff:'+await digest(b.handoff),value=await store.get(key);await store.delete(key);if(!value||value.expiresAt<=now)return json({error:'Sign-in expired. Please try again.'},401);const sessionToken=token(),expiresAt=now+8*3600000;await store.put('session:'+await digest(sessionToken),{...value,expiresAt});return json({token:sessionToken,username:value.username,expiresAt});}
 return json({error:'Not found.'},404);
}
export async function cleanAuth(ctx){for(const prefix of ['session:','state:','handoff:','room:','rate:'])for(const [key,value]of await ctx.storage.list({prefix})){if(prefix==='rate:'||value.expiresAt<=Date.now())await ctx.storage.delete(key);}await ctx.storage.setAlarm(Date.now()+86400000);}
const PAGE='https://uga-ling2150.github.io/applets/week_7/7A_backchannel_locations.html';
const TRP_PAGE='https://uga-ling2150.github.io/applets/week_9/9A_turn_taking_trps.html';
const trpState=/^9a-(\d{13})-[0-9a-f-]{72}$/;
// Scope each 9A cookie to one pending attempt. Keep the original 7A cookie
// for 7A and for callbacks already in flight when this change is deployed.
const cookieName=state=>trpState.test(state)?'__Host-9a-oauth-'+state.slice(-36):'__Host-7a-oauth';
const cookieAttrs='; Path=/; HttpOnly; Secure; SameSite=Lax; Max-Age=';
// Return only whole seconds. Never forward upstream header text into the URL.
function retrySeconds(headers){
 const now=Date.now(),retry=headers.get('retry-after')||'';
 const seconds=value=>/^\d{1,10}$/.test(value)?Number(value):0;
 let delay=seconds(retry);
 // Date.parse also accepts unrelated strings. Require a real HTTP date.
 if(retry.length===29){
  const date=new Date(retry);
  if(date.toUTCString()===retry)delay=Math.ceil((date.getTime()-now)/1000);
 }
 const reset=headers.get('x-ratelimit-remaining')==='0'?seconds(headers.get('x-ratelimit-reset')):0;
 return Math.max(0,delay,Math.ceil((reset*1000-now)/1000));
}
export async function oauth(r,env,auth){
 const url=new URL(r.url),callback=url.origin+'/api/teacher/callback';
 const starting=url.pathname.endsWith('/start');
 const returned=url.searchParams.get('state')||'';
 // This hint selects only a fixed error page and timeout message. Only the
 // single-use server record below supplies the authenticated activity.
 const trp=trpState.exec(returned);
 let activity=(starting?url.searchParams.get('activity')==='9a':!!trp)?'9a':'7a';
 const page=()=>activity==='9a'?TRP_PAGE:PAGE;
 const redirect=(fragment,cookie='')=>new Response(null,{status:302,headers:{Location:page()+'#'+fragment,'Cache-Control':'no-store','Referrer-Policy':'no-referrer',...(cookie?{'Set-Cookie':cookie}:{})}});
 if(!env.GITHUB_CLIENT_ID||!env.GITHUB_CLIENT_SECRET||!env.GITHUB_TEACHER_IDS)return redirect('teacher-error=configuration');
 if(starting){
  const state=activity==='9a'?'9a-'+Date.now()+'-'+token():token(),verifier=token();
  const admitted=await auth.fetch('https://internal/auth/new-state',{method:'POST',headers:r.headers,body:JSON.stringify({state,verifier,activity})});if(!admitted.ok)return redirect('teacher-error=busy');
  const bytes=new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(verifier)));const challenge=btoa(String.fromCharCode(...bytes)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');
  const params=new URLSearchParams({client_id:env.GITHUB_CLIENT_ID,redirect_uri:callback,state,code_challenge:challenge,code_challenge_method:'S256',allow_signup:'false'});
  return new Response(null,{status:302,headers:{Location:'https://github.com/login/oauth/authorize?'+params,'Set-Cookie':cookieName(state)+'='+state+cookieAttrs+'600','Cache-Control':'no-store','Referrer-Policy':'no-referrer'}});
 }
 const state=returned,code=url.searchParams.get('code');
 const name=cookieName(state);
 const matched=state && (r.headers.get('Cookie')||'').split(';').some(pair=>pair.trim()===name+'='+state);
 if(!matched){
  // Browsers normally discard the cookie at the same time the state expires.
  const reason=trp?(Date.now()-Number(trp[1])>=600000?'expired':'cookie'):'signin';
  return redirect('teacher-error='+reason);
 }
 const clear=name+'='+cookieAttrs+'0';
 const stateResult=await auth.fetch('https://internal/auth/use-state',{method:'POST',body:JSON.stringify({state})});
 if(!stateResult.ok)return redirect(trp&&stateResult.status===401?'teacher-error=expired':'teacher-error=signin',clear);
 const {verifier,activity:source}=await stateResult.json();
 activity=source==='9a'?'9a':'7a';
 const error=url.searchParams.get('error');
 if(error||!code)return redirect(activity==='9a'&&error==='access_denied'?'teacher-error=denied':'teacher-error=signin',clear);
 // Never log URLs, headers, identifiers, codes, tokens or GitHub response bodies.
 let stage='exchange';
 const log=(status,reason)=>console.warn(`classroom-auth ${activity} ${stage} ${status} ${reason}`);
 const failure=(status,reason,kind=stage,headers)=>{
  log(status,reason);
  const wait=activity==='9a'&&kind==='limited'?retrySeconds(headers):0;
  return redirect('teacher-error='+(activity==='9a'?kind:'signin')+(wait?'&retry-after='+wait:''),clear);
 };
 const knownErrors=new Set(['incorrect_client_credentials','redirect_uri_mismatch','bad_verification_code','unverified_user_email','incorrect_code_verifier','pkce_verification_failed','invalid_grant','rate_limit_exceeded']);
 const limited=res=>res.status===429||res.headers.has('retry-after')||res.headers.get('x-ratelimit-remaining')==='0';
 const agent='LING2150-Classroom';
 try {
  // A code can be spent only once. An interrupted exchange needs a fresh login.
  const response=await fetch('https://github.com/login/oauth/access_token',{
   method:'POST',redirect:'manual',signal:AbortSignal.timeout(10000),
   headers:{Accept:'application/json','Content-Type':'application/json','User-Agent':agent},
   body:JSON.stringify({client_id:env.GITHUB_CLIENT_ID,client_secret:env.GITHUB_CLIENT_SECRET,code,redirect_uri:callback,code_verifier:verifier})
  });
  const value=await response.json().catch(()=>null);
  if(!response.ok||!value?.access_token){
   const reason=!value?'invalid_response':knownErrors.has(value.error)?value.error:'no_token';
   if(limited(response)||reason==='rate_limit_exceeded')return failure(response.status,reason,'limited',response.headers);
   if(['incorrect_client_credentials','redirect_uri_mismatch'].includes(reason))return failure(response.status,reason,'configuration');
   return failure(response.status,reason);
  }
  stage='profile';
  // A profile GET is safe to repeat once on a transient upstream/network failure.
  const getProfile=()=>fetch('https://api.github.com/user',{
   headers:{Authorization:'Bearer '+value.access_token,Accept:'application/vnd.github+json','User-Agent':agent},
   redirect:'manual',signal:AbortSignal.timeout(6000)
  });
  let profile=await getProfile().catch(()=>null);
  if(activity==='9a'&&(!profile||(!limited(profile)&&[408,500,502,503,504].includes(profile.status)))){
   log(profile?.status||0,'retry');
   await profile?.body?.cancel().catch(()=>{});
   await new Promise(resolve=>setTimeout(resolve,400));
   profile=await getProfile();
  }
  if(!profile)return failure(0,'exception');
  if(!profile.ok)return limited(profile)?failure(profile.status,'rate_limit_exceeded','limited',profile.headers):failure(profile.status,'profile_failed');
  const user=await profile.json();
  if(!Number.isSafeInteger(user?.id)||!user?.login)return failure(profile.status,'invalid_profile');
  stage='session';
  const issued=await auth.fetch('https://internal/auth/issue',{method:'POST',body:JSON.stringify({id:user.id,login:user.login})});
  if(issued.status===403)return redirect('teacher-error=unauthorized',clear);
  if(!issued.ok)return failure(issued.status,'unavailable');
  const {handoff}=await issued.json();
  if(!handoff)return failure(issued.status,'invalid_handoff');
  return redirect('teacher-signin='+handoff,clear);
 } catch (error) {
  // Classify known transport failures, without exposing the request in a message.
  const reason = /network connection lost|disconnected|connection reset/i.test(error?.message) ? 'disconnected'
   : /time.?out|timed out/i.test(error?.name+' '+error?.message) ? 'timeout'
   : error?.name==='TypeError' ? 'request_error' : 'exception';
  return failure(0,reason);
 }
}
