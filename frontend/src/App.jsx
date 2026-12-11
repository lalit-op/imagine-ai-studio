import {useState} from "react";
import {Aperture, Monitor, ArrowUpRight, Copy} from "lucide-react";
export default function App(){
 const [screen,setScreen]=useState(0);
 const [drafts,setDrafts]=useState(()=>Array(10).fill(""));
 const [notice,setNotice]=useState("");
 return <main style={{maxWidth:1000,margin:"0 auto",padding:"24px 16px",minHeight:"100dvh"}}>
 <header style={{display:"flex",alignItems:"center",gap:12,marginBottom:24}}><Aperture size={30}/><h1>ChatGPT Workspace</h1></header>
 <div style={{display:"grid",gridTemplateColumns:"repeat(auto-fit,minmax(110px,1fr))",gap:10,marginBottom:24}}>
 {drafts.map((_,i)=><button key={i} aria-pressed={screen===i} onClick={()=>{setScreen(i);setNotice("")}} style={{padding:14,borderRadius:12,border:screen===i?"2px solid #a78bfa":"1px solid #555",background:screen===i?"#35265a":"#20202a",color:"#fff",cursor:"pointer",display:"flex",alignItems:"center",justifyContent:"center",gap:8}}><Monitor size={16}/>Screen {i+1}</button>)}
 </div>
 <section style={{border:"1px solid #555",borderRadius:16,padding:20}}>
 <h2>Screen {screen+1}</h2><p>Independent prompt draft</p>
 <textarea aria-label="Image prompt" style={{width:"100%",minHeight:180,boxSizing:"border-box",padding:14,borderRadius:10,margin:"16px 0"}} value={drafts[screen]} onChange={e=>{setDrafts(old=>old.map((v,i)=>i===screen?e.target.value:v));setNotice("")}} placeholder="Write your prompt here…"/>
 <div style={{display:"flex",flexWrap:"wrap",gap:12}}><button className="primary-button" disabled={!drafts[screen].trim()} onClick={async()=>{try{await navigator.clipboard.writeText(drafts[screen]);setNotice("Prompt copied")}catch{setNotice("Select and copy the prompt manually")}}}><Copy size={16}/> Copy prompt</button><a href="https://chatgpt.com/" target="_blank" rel="noopener noreferrer" style={{display:"inline-flex",alignItems:"center",gap:8,padding:12,color:"inherit"}}>Open ChatGPT <ArrowUpRight size={16}/></a></div>
 <p role="status">{notice}</p><p style={{opacity:.75,fontSize:13}}>Screens separate prompt drafts only. ChatGPT opens externally using your browser session. Drafts reset when this page reloads.</p>
 </section></main>;
}

// Trigger Cloudflare build after Git reconnection.
