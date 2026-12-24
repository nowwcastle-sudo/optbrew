import { randomBytes, createHash, timingSafeEqual } from 'node:crypto';
import http from 'node:http';
const auth='https://accounts.google.com/o/oauth2/v2/auth';
const token='https://oauth2.googleapis.com/token';
const scopes=Object.freeze({
 'google-search-console':'https://www.googleapis.com/auth/webmasters.readonly',
 'google-analytics':'https://www.googleapis.com/auth/analytics.readonly',
});
const safe= (value,max) => typeof value==='string' && value.length>0 && value.length<=max && /^[\x21-\x7e]+$/.test(value);
export function desktopClientConfig(client) {
 const config=client?.installed;
 if (!config || !/^[A-Za-z0-9._-]+\.apps\.googleusercontent\.com$/.test(config.client_id ?? '') ||
     (config.client_secret!==undefined&&!safe(config.client_secret,512)) ||
     (config.auth_uri && !['https://accounts.google.com/o/oauth2/auth',auth].includes(config.auth_uri)) ||
     (config.token_uri && config.token_uri!==token)) throw new TypeError('Select an approved Google Desktop OAuth client file');
 return {id:config.client_id,secret:config.client_secret??null};
}
export function readOnlyGoogleScope(provider) {
 return Object.hasOwn(scopes,provider)?scopes[provider]:null;
}
const equals=(left,right)=>{
 const a=Buffer.from(left??''),b=Buffer.from(right);
 return a.length===b.length && timingSafeEqual(a,b);
};
async function tokenJson(response) {
 if(!response.ok || !response.headers.get('content-type')?.includes('application/json') || !response.body) {
   throw new Error('Google OAuth token exchange was not verified');
 }
 const chunks=[];let size=0;
 const reader=response.body.getReader();
 try {
   for (;;) {
     const {done,value}=await reader.read();if(done)break;
     size+=value.byteLength;if(size>65536)throw new Error('OAuth response limit exceeded');chunks.push(Buffer.from(value));
   }
   return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(Buffer.concat(chunks)));
 } catch {throw new Error('Google OAuth response unavailable');}
 finally {await reader.cancel().catch(()=>{});reader.releaseLock();}
}
/** User-facing instructions; the callback is usable only on the computer running Optbrew. */
export function googleConsentInstructions(lang='en'){
 return lang==='ko'
   ? 'Optbrew를 실행하는 같은 PC의 브라우저에서 아래 링크를 여세요. 5분 안에 읽기 전용 권한 동의를 마치세요. 시간이 지나면 기존 링크를 닫고 같은 명령을 다시 실행해 새 링크를 받으세요. 취소하려면 실행 중인 터미널에서 Ctrl+C를 누르세요.'
   : 'Open the link below in a browser on the same computer running Optbrew. Approve read-only access within 5 minutes. If it expires, close the old link and rerun the same command for a fresh one. Press Ctrl+C in the terminal to cancel.';
}
export function googleConsentTimeout(lang='en'){
 return lang==='ko'
   ? 'Google 인증 시간이 만료되었습니다. 기존 링크를 사용하지 마세요. 같은 PC에서 기존 명령을 다시 실행해 새 인증 링크를 받으세요.'
   : 'Google authorization timed out. Discard the expired link and rerun the same command on the same computer for a fresh authorization link.';
}
// Only this known safe failure may cross the bound-reader redaction boundary.
export class GoogleConsentTimeoutError extends Error {
 constructor(lang){super(googleConsentTimeout(lang));this.name='GoogleConsentTimeoutError';}
}
/** One authorization, one exact read-only scope; no refresh credentials or token files. */
export async function desktopGoogleGrant({binding,client,announce,fetcher=globalThis.fetch,timeoutMs=300_000,lang='en'}) {
 const scope=readOnlyGoogleScope(binding?.provider);
 if(!scope || binding.scope!==scope || typeof announce!=='function' || !Number.isInteger(timeoutMs) ||
    timeoutMs<1000 || timeoutMs>300000) throw new TypeError('An exact read-only Google scope is required');
 const config=desktopClientConfig(client);
 const state=randomBytes(32).toString('base64url'),verifier=randomBytes(48).toString('base64url');
 const challenge=createHash('sha256').update(verifier).digest('base64url');
 let resolveCode,rejectCode,finished=false,host;
 const callback=new Promise((resolve,reject)=>{resolveCode=resolve;rejectCode=reject;});
 const reply=(res,status,message)=>{
   res.writeHead(status,{'Content-Type':'text/plain; charset=utf-8','Cache-Control':'no-store',
     'Content-Security-Policy':"default-src 'none'",'Referrer-Policy':'no-referrer','Connection':'close'});
   res.end(message);
 };
 const server=http.createServer({maxHeaderSize:8192,requestTimeout:10000,headersTimeout:10000},(req,res)=>{
   let url;
   try {url=new URL(req.url,'http://127.0.0.1');} catch{return reply(res,400,'Invalid callback');}
   const p=url.searchParams;
   if(req.method!=='GET'||req.headers.host!==host||url.pathname!=='/oauth2/callback'||
      p.getAll('state').length!==1 || !equals(p.get('state'),state)||finished) return reply(res,400,'Invalid callback');
   if(p.has('error')) {
     finished=true;reply(res,400,'Authorization was not granted. Return to Optbrew.');
     rejectCode(new Error('Google authorization was declined'));return;
   }
   if(p.getAll('code').length!==1 || !safe(p.get('code'),4096)) return reply(res,400,'Invalid authorization code');
   finished=true;reply(res,200,'Authorization received. Return to Optbrew.');
   resolveCode(p.get('code'));
 });
 try {await new Promise((resolve,reject)=>{server.once('error',reject);server.listen(0,'127.0.0.1',resolve);});}
 catch {throw new Error('Cannot listen for the local Google authorization callback');}
 const redirect='http://127.0.0.1:'+server.address().port+'/oauth2/callback';host=new URL(redirect).host;
 const link=new URL(auth);
 link.search=new URLSearchParams({client_id:config.id,redirect_uri:redirect,response_type:'code',scope,state,
    code_challenge:challenge,code_challenge_method:'S256',access_type:'online',prompt:'select_account consent',include_granted_scopes:'false'}).toString();
 const timer=setTimeout(()=>rejectCode(new GoogleConsentTimeoutError(lang)),timeoutMs);
 let code;
 try {
   [,code]=await Promise.all([Promise.resolve().then(()=>announce(link.href)),callback]);
 } finally {
   clearTimeout(timer);
   finished=true;server.closeAllConnections();await new Promise(resolve=>server.close(resolve));
 }
 let data;
 try {
   data=await tokenJson(await fetcher(token,{method:'POST',redirect:'error',cache:'no-store',signal:AbortSignal.timeout(10000),
     headers:{'content-type':'application/x-www-form-urlencoded','accept':'application/json'},
     body:new URLSearchParams({code,client_id:config.id,...(config.secret&&{client_secret:config.secret}),redirect_uri:redirect,
       grant_type:'authorization_code',code_verifier:verifier}).toString()}));
 } catch {throw new Error('Google OAuth token exchange unavailable');}
 const granted=typeof data?.scope==='string'?data.scope.trim().split(/\s+/):[];
 if(granted.length!==1||granted[0]!==scope) throw new Error('Google granted scope does not match the approved read-only scope');
 if(data.token_type?.toLowerCase()!=='bearer'||!safe(data.access_token,8192)||
    !Number.isInteger(data.expires_in)||data.expires_in<1||data.expires_in>86400) throw new Error('Google grant unavailable');
 return {property:binding.property,scopes:granted,expiresAt:new Date(Date.now()+data.expires_in*1000).toISOString(),accessToken:data.access_token};
}
