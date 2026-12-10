const enc=new TextEncoder();
const json=(data,status=200,headers={})=>Response.json(data,{status,headers:{"Cache-Control":"no-store",...headers}});
const hex=b=>Array.from(new Uint8Array(b),x=>x.toString(16).padStart(2,"0")).join("");
const hash=async s=>hex(await crypto.subtle.digest("SHA-256",enc.encode(s)));
const b64=b=>btoa(Array.from(new Uint8Array(b),x=>String.fromCharCode(x)).join(""));
const un64=s=>Uint8Array.from(atob(s),x=>x.charCodeAt(0));
async function cipher(env){const raw=un64(env.KEY_ENCRYPTION_SECRET);if(raw.length!==32)throw Error("configuration");return crypto.subtle.importKey("raw",raw,"AES-GCM",false,["encrypt","decrypt"])}
async function seal(s,e){const iv=crypto.getRandomValues(new Uint8Array(12));return b64(iv)+"."+b64(await crypto.subtle.encrypt({name:"AES-GCM",iv},await cipher(e),enc.encode(s)))}
async function reveal(s,e){const [iv,data]=s.split(".");return new TextDecoder().decode(await crypto.subtle.decrypt({name:"AES-GCM",iv:un64(iv)},await cipher(e),un64(data)))}
async function telegram(e,method,body){const r=await fetch("https://api.telegram.org/bot"+e.TELEGRAM_BOT_TOKEN+"/"+method,{method:"POST",body:body instanceof FormData?body:JSON.stringify(body),headers:body instanceof FormData?{}:{"Content-Type":"application/json"}});const d=await r.json();if(!r.ok||!d.ok)throw Error("storage");return d.result}
const cookie=r=>r.headers.get("Cookie")?.match(/(?:^|; )studio_session=([a-f0-9]+)/)?.[1];
export default {async fetch(r,e){try{
const u=new URL(r.url),p=u.pathname,m=r.method,db=e.DB,now=Date.now();
if(!p.startsWith("/api/"))return e.ASSETS.fetch(r);
if(m!=="GET"&&r.headers.get("Origin")!==u.origin)return json({detail:"Invalid origin"},403);
if(p==="/api/login"&&m==="POST"){
const limit=await db.prepare("INSERT INTO login_limit VALUES(1,1,?) ON CONFLICT(id) DO UPDATE SET attempts=CASE WHEN expires<? THEN 1 ELSE attempts+1 END,expires=CASE WHEN expires<? THEN excluded.expires ELSE expires END RETURNING attempts").bind(now+600000,now,now).first();
if(limit.attempts>10)return json({detail:"Try again later"},429);
const {password}=await r.json();if(!e.ADMIN_PASSWORD||e.ADMIN_PASSWORD.length<16||typeof password!=="string"||await hash(password)!==await hash(e.ADMIN_PASSWORD))return json({detail:"Invalid login"},401);
const token=hex(crypto.getRandomValues(new Uint8Array(32)));await db.batch([db.prepare("DELETE FROM sessions WHERE expires<?").bind(now),db.prepare("INSERT INTO sessions VALUES(?,?)").bind(await hash(token),now+86400000),db.prepare("DELETE FROM login_limit")]);return json({ok:true},200,{"Set-Cookie":"studio_session="+token+"; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=86400"});}
const token=cookie(r);if(!token||!await db.prepare("SELECT 1 FROM sessions WHERE token_hash=? AND expires>?").bind(await hash(token),now).first())return json({detail:"Sign in required"},401);
if(p==="/api/logout"&&m==="POST"){await db.prepare("DELETE FROM sessions WHERE token_hash=?").bind(await hash(token)).run();return json({ok:true},200,{"Set-Cookie":"studio_session=; Path=/; Max-Age=0; Secure; HttpOnly; SameSite=Strict"})}
if(p==="/api/health")return json({status:"ok",model:e.IMAGE_MODEL||"gpt-image-2.5-flare"});
if(p==="/api/keys"&&m==="GET")return json((await db.prepare("SELECT id,label,enabled,priority,status FROM api_keys ORDER BY priority,id").all()).results);
if(p==="/api/keys"&&m==="POST"){const b=await r.json();if(typeof b.key!=="string"||!b.key.startsWith("sk-")||b.key.length>512||typeof b.label!=="string"||!b.label.trim()||b.label.length>80)return json({detail:"Invalid key or label"},400);const id=crypto.randomUUID();const res=await db.prepare("INSERT INTO api_keys(id,label,secret,priority) SELECT ?,?,?,? WHERE (SELECT count(*) FROM api_keys)<15").bind(id,b.label.trim(),await seal(b.key,e),Number.isInteger(b.priority)?b.priority:100).run();return res.meta.changes?json({id},201):json({detail:"15 key limit"},409)}
const km=p.match(/^\/api\/keys\/([\w-]+)$/);
if(km&&m==="DELETE"){await db.prepare("DELETE FROM api_keys WHERE id=?").bind(km[1]).run();return json({ok:true})}
if(km&&m==="PATCH"){const b=await r.json();if(b.label!==undefined&&(typeof b.label!=="string"||!b.label.trim()||b.label.length>80))return json({detail:"Invalid label"},400);await db.prepare("UPDATE api_keys SET label=coalesce(?,label),enabled=coalesce(?,enabled),priority=coalesce(?,priority),status=CASE WHEN ?=1 THEN 'ready' ELSE status END WHERE id=?").bind(b.label??null,typeof b.enabled==="boolean"?Number(b.enabled):null,Number.isInteger(b.priority)?b.priority:null,b.enabled===true?1:0,km[1]).run();return json({ok:true})}
if(p==="/api/history"&&m==="GET")return json((await db.prepare("SELECT id,prompt,size,quality,created_at FROM generations ORDER BY created_at DESC LIMIT 100").all()).results.map(x=>({...x,url:"/api/images/"+x.id})));
const im=p.match(/^\/api\/images\/([\w-]+)$/);
if(im){const row=await db.prepare("SELECT * FROM generations WHERE id=?").bind(im[1]).first();if(!row)return json({detail:"Not found"},404);if(m==="DELETE"){await telegram(e,"deleteMessage",{chat_id:e.TELEGRAM_CHAT_ID,message_id:row.message_id});await db.prepare("DELETE FROM generations WHERE id=?").bind(row.id).run();return json({ok:true})}if(m==="GET"){const f=await telegram(e,"getFile",{file_id:row.file_id});const res=await fetch("https://api.telegram.org/file/bot"+e.TELEGRAM_BOT_TOKEN+"/"+f.file_path);if(!res.ok)return json({detail:"Image unavailable"},502);return new Response(res.body,{headers:{"Content-Type":"image/png","Cache-Control":"private, no-store","X-Content-Type-Options":"nosniff","Content-Disposition":u.searchParams.has("download")?"attachment; filename=image.png":"inline"}})}}
if(p==="/api/generate"&&m==="POST"){
const b=await r.json();if(typeof b.prompt!=="string"||b.prompt.trim().length<3||b.prompt.length>32000||!["1024x1024","1536x1024","1024x1536"].includes(b.size)||!["low","medium","high","auto"].includes(b.quality))return json({detail:"Invalid generation settings"},400);
const lock=await db.prepare("INSERT INTO locks VALUES(1,?) ON CONFLICT(id) DO UPDATE SET expires=excluded.expires WHERE locks.expires<?").bind(now+600000,now).run();if(!lock.meta.changes)return json({detail:"Generation already running"},409);
try{const keys=(await db.prepare("SELECT * FROM api_keys WHERE enabled=1 AND status='ready' ORDER BY priority,id").all()).results;let image;
for(const k of keys){const res=await fetch("https://api.openai.com/v1/images/generations",{method:"POST",headers:{Authorization:"Bearer "+await reveal(k.secret,e),"Content-Type":"application/json"},body:JSON.stringify({model:e.IMAGE_MODEL||"gpt-image-2.5-flare",prompt:b.prompt,size:b.size,quality:b.quality,output_format:"png",n:1}),signal:AbortSignal.timeout(240000)});
if(res.status===401){await db.prepare("UPDATE api_keys SET status='invalid',enabled=0 WHERE id=?").bind(k.id).run();continue}
if(!res.ok)return json({detail:res.status===429?"Provider rate or quota limit; retry later.": "Image provider rejected or failed the request ("+res.status+")."},res.status===429?429:502);
image=(await res.json()).data?.[0]?.b64_json;break}
if(!image)return json({detail:"No usable API key or image returned"},503);
const bytes=un64(image);if(bytes.length>20*1024*1024)return json({detail:"Image exceeds Telegram retrieval limit"},502);
const form=new FormData();form.set("chat_id",e.TELEGRAM_CHAT_ID);form.set("document",new Blob([bytes],{type:"image/png"}),"image.png");const msg=await telegram(e,"sendDocument",form);const id=crypto.randomUUID(),created_at=new Date().toISOString();await db.prepare("INSERT INTO generations VALUES(?,?,?,?,?,?,?)").bind(id,b.prompt,b.size,b.quality,msg.document.file_id,msg.message_id,created_at).run();return json({id,prompt:b.prompt,size:b.size,quality:b.quality,created_at,url:"/api/images/"+id});
}finally{await db.prepare("DELETE FROM locks WHERE id=1 AND expires=?").bind(now+600000).run()}}
return json({detail:"Not found"},404);
}catch{return json({detail:"Request failed. Check configuration or try again."},500)}}};