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
await db.batch([db.prepare("CREATE TABLE IF NOT EXISTS hr_links(id TEXT PRIMARY KEY, category TEXT NOT NULL,title TEXT NOT NULL,url TEXT NOT NULL,desc TEXT NOT NULL,position INTEGER NOT NULL DEFAULT 0,enabled INTEGER NOT NULL DEFAULT 1)"),db.prepare("CREATE TABLE IF NOT EXISTS sessions(token_hash TEXT PRIMARY KEY,expires INTEGER NOT NULL)"),db.prepare("CREATE TABLE IF NOT EXISTS login_limit(id INTEGER PRIMARY KEY,attempts INTEGER NOT NULL,expires INTEGER NOT NULL)")]);
if(p==="/api/public-links"&&m==="GET")return json((await db.prepare("SELECT category,title,url,desc FROM hr_links WHERE enabled=1 ORDER BY position,id").all()).results,200,{"Access-Control-Allow-Origin":"*"});
if(!p.startsWith("/api/"))return e.ASSETS.fetch(r);
if(m!=="GET"&&r.headers.get("Origin")!==u.origin)return json({detail:"Invalid origin"},403);
if(p==="/api/login"&&m==="POST"){
const limit=await db.prepare("INSERT INTO login_limit VALUES(1,1,?) ON CONFLICT(id) DO UPDATE SET attempts=CASE WHEN expires<? THEN 1 ELSE attempts+1 END,expires=CASE WHEN expires<? THEN excluded.expires ELSE expires END RETURNING attempts").bind(now+600000,now,now).first();
if(limit.attempts>10)return json({detail:"Try again later"},429);
const {password}=await r.json();if(!e.ADMIN_PASSWORD||e.ADMIN_PASSWORD.length<16||typeof password!=="string"||await hash(password)!==await hash(e.ADMIN_PASSWORD))return json({detail:"Invalid login"},401);
const token=hex(crypto.getRandomValues(new Uint8Array(32)));await db.batch([db.prepare("DELETE FROM sessions WHERE expires<?").bind(now),db.prepare("INSERT INTO sessions VALUES(?,?)").bind(await hash(token),now+86400000),db.prepare("DELETE FROM login_limit")]);return json({ok:true},200,{"Set-Cookie":"studio_session="+token+"; HttpOnly; Secure; SameSite=Strict; Path=/; Max-Age=86400"});}
const token=cookie(r);if(!token||!await db.prepare("SELECT 1 FROM sessions WHERE token_hash=? AND expires>?").bind(await hash(token),now).first())return json({detail:"Sign in required"},401);
if(p==="/api/logout"&&m==="POST"){await db.prepare("DELETE FROM sessions WHERE token_hash=?").bind(await hash(token)).run();return json({ok:true},200,{"Set-Cookie":"studio_session=; Path=/; Max-Age=0; Secure; HttpOnly; SameSite=Strict"})}
if(p==="/api/links"&&m==="GET")return json((await db.prepare("SELECT * FROM hr_links ORDER BY position,id").all()).results);
const match=p.match(/^\/api\/links\/([\w-]+)$/);
function valid(b){try{return ["Home","Music","Shop","Stocks","Useful","Social","Links"].includes(b.category)&&typeof b.title==="string"&&b.title.trim().length>0&&b.title.length<=200&&typeof b.desc==="string"&&b.desc.length<=500&&typeof b.url==="string"&&b.url.length<=4000&&["https:","http:"].includes(new URL(b.url).protocol)&&Number.isSafeInteger(b.position)&&typeof b.enabled==="boolean"}catch{return false}}
if((p==="/api/links"&&m==="POST")||(match&&m==="PUT")){const b=await r.json();if(!valid(b))return json({detail:"Invalid link"},400);const id=match?match[1]:crypto.randomUUID();await db.prepare("INSERT INTO hr_links(id,category,title,url,desc,position,enabled) VALUES(?,?,?,?,?,?,?) ON CONFLICT(id) DO UPDATE SET category=excluded.category,title=excluded.title,url=excluded.url,desc=excluded.desc,position=excluded.position,enabled=excluded.enabled").bind(id,b.category,b.title.trim(),b.url,b.desc,b.position,Number(b.enabled)).run();return json({id})}
if(match&&m==="DELETE"){await db.prepare("DELETE FROM hr_links WHERE id=?").bind(match[1]).run();return json({ok:true})}
if(p==="/api/import"&&m==="POST"){const rows=await r.json();if(!Array.isArray(rows)||rows.length>200||!rows.every(valid))return json({detail:"Invalid import"},400);for(let i=0;i<rows.length;i+=25){await db.batch(rows.slice(i,i+25).map(b=>db.prepare("INSERT INTO hr_links(id,category,title,url,desc,position,enabled) SELECT ?,?,?,?,?,?,? WHERE NOT EXISTS(SELECT 1 FROM hr_links WHERE category=? AND title=? AND url=?)").bind(crypto.randomUUID(),b.category,b.title,b.url,b.desc,b.position,Number(b.enabled),b.category,b.title,b.url)))}return json({ok:true})}
return json({detail:"Not found"},404);
}catch{return json({detail:"Request failed. Check configuration."},500)}}};