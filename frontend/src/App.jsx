import { useEffect, useMemo, useState } from "react";
import { Aperture, ArrowUpRight, Check, ChevronDown, CircleHelp, Clock3, Download, ImagePlus, KeyRound, LoaderCircle, Menu, Plus, RefreshCw, Settings2, ShieldCheck, Sparkles, Trash2, WandSparkles, X } from "lucide-react";

const API = "";
const examples = [
  "A tiny glass greenhouse floating above a sea of clouds at golden hour, cinematic photography",
  "A retro-futuristic street market in Tokyo, rainy night, vibrant neon reflections",
  "An editorial product photograph of a sculptural perfume bottle on warm travertine",
];

async function request(path, options = {}) {
  const response = await fetch(API + path, { ...options, headers: { "Content-Type": "application/json", ...(options.headers || {}) } });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(data.detail || data.message || "Request failed");
  return data;
}

export default function App() {
  const [signedIn,setSignedIn]=useState(false);
  const [password,setPassword]=useState("");
  const [priority,setPriority]=useState(100);
  const [tab, setTab] = useState("create");
  const [workspacePrompt,setWorkspacePrompt]=useState("");
  const [copied,setCopied]=useState(false);
  const [prompt, setPrompt] = useState("");
  const [size, setSize] = useState("1024x1024");
  const [quality, setQuality] = useState("medium");
  const [busy, setBusy] = useState(false);
  const [image, setImage] = useState(null);
  const [history, setHistory] = useState([]);
  const [keys, setKeys] = useState([]);
  const [maxKeys, setMaxKeys] = useState(15);
  const [label, setLabel] = useState("");
  const [secret, setSecret] = useState("");
  const [adding, setAdding] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [apiStatus, setApiStatus] = useState("checking");
  const [mobileMenu, setMobileMenu] = useState(false);

  const activeKeys = useMemo(() => keys.filter(k => k.enabled).length, [keys]);

  async function refresh() {
    try {
      const [keyData, historyData, health] = await Promise.all([request("/api/keys"), request("/api/history"), request("/api/health")]);
      setKeys(keyData); setHistory(historyData); setApiStatus(health.status); setSignedIn(true);
    } catch { setApiStatus("offline"); setSignedIn(false); }
  }
  useEffect(() => { refresh(); }, []);

  async function generate() {
    if (!prompt.trim() || busy) return;
    setBusy(true); setError(""); setNotice(""); setImage(null);
    try {
      const data = await request("/api/generate", { method: "POST", body: JSON.stringify({ prompt: prompt.trim(), size, quality }) });
      setImage({ url: API + data.url, prompt, key: "OpenAI" });
      setNotice("Your image is ready.");
      await refresh();
    } catch (e) { setError(e.message); await refresh(); }
    finally { setBusy(false); }
  }

  async function addKey(e) {
    e.preventDefault(); setAdding(true); setError(""); setNotice("");
    try {
      await request("/api/keys", { method: "POST", body: JSON.stringify({ label, key: secret, priority: Number(priority) }) });
      setLabel(""); setSecret(""); setNotice("API key encrypted and saved."); await refresh();
    } catch (e) { setError(e.message); }
    finally { setAdding(false); }
  }

  async function toggleKey(key) {
    try { await request("/api/keys/" + key.id, { method: "PATCH", body: JSON.stringify({ enabled: !key.enabled }) }); await refresh(); }
    catch (e) { setError(e.message); }
  }
  async function deleteKey(key) {
    if (!confirm("Delete " + key.label + "? This cannot be undone.")) return;
    try { await request("/api/keys/" + key.id, { method: "DELETE" }); await refresh(); }
    catch (e) { setError(e.message); }
  }

  if(!signedIn)return <main style={{maxWidth:420,margin:"12vh auto",padding:24}}><form className="panel add-panel" onSubmit={async e=>{e.preventDefault();setError("");try{await request("/api/login",{method:"POST",body:JSON.stringify({password})});setPassword("");await refresh()}catch(e){setError(e.message)}}}><h1>Imagine AI Studio</h1><p>Sign in to your private studio.</p><input type="password" autoComplete="current-password" required value={password} onChange={e=>setPassword(e.target.value)} placeholder="Owner password"/><button className="primary-button">Sign in</button>{error&&<p role="alert">{error}</p>}</form></main>;
  return <div className="app-shell">
    <aside className={mobileMenu ? "sidebar open" : "sidebar"}>
      <div className="brand"><div className="brand-mark"><Aperture size={21}/></div><span>imagine<span className="brand-light">.studio</span></span><button className="icon-button mobile-close" onClick={() => setMobileMenu(false)}><X size={18}/></button></div>
      <div className="workspace-label">WORKSPACE</div>
      <nav>
        <button className={tab === "create" ? "nav-item selected" : "nav-item"} onClick={() => {setTab("create");setMobileMenu(false)}}><WandSparkles size={17}/> Create image <span className="nav-shortcut">⌘ 1</span></button>
        <button className={tab === "history" ? "nav-item selected" : "nav-item"} onClick={() => {setTab("history");setMobileMenu(false)}}><Clock3 size={17}/> History <span className="nav-count">{history.length}</span></button>
        <button className={tab === "keys" ? "nav-item selected" : "nav-item"} onClick={() => {setTab("keys");setMobileMenu(false)}}><KeyRound size={17}/> API settings <span className="nav-count">{keys.length}/{maxKeys}</span></button>
      <button className={tab==="workspace"?"nav-item selected":"nav-item"} onClick={()=>{setTab("workspace");setMobileMenu(false)}}><Aperture size={17}/> ChatGPT workspace</button></nav>
      <div className="sidebar-bottom">
        <div className="status-card"><div className="status-head"><span className={apiStatus === "ok" ? "status-dot" : "status-dot muted"}/>{apiStatus === "ok" ? "Backend connected" : apiStatus === "offline" ? "Backend offline" : "Connecting…"}</div><p>OpenAI image generation</p><div className="status-meta"><span>{activeKeys} enabled keys</span><span>{keys.length} total</span></div></div>
        <div className="sidebar-foot"><ShieldCheck size={14}/> Your API keys stay on your server.</div>
      </div>
    </aside>

    <main className="main-area">
      <header className="topbar"><button className="icon-button menu-trigger" onClick={() => setMobileMenu(true)}><Menu size={19}/></button><div className="breadcrumb">Studio <span>/</span> {tab === "create" ? "Create image" : tab === "keys" ? "API settings" : tab === "workspace" ? "ChatGPT workspace" : "History"}</div><div className="topbar-right"><span className="model-chip"><span className="model-spark">✳</span> GPT Image</span><button className="avatar" title="Sign out" onClick={async()=>{try{await request("/api/logout",{method:"POST"});setSignedIn(false);setKeys([]);setHistory([]);setImage(null)}catch(e){setError(e.message)}}}>H</button></div></header>
      <div className="content">
        {tab === "create" && <section className="create-view">
          <div className="page-intro"><div className="eyebrow"><Sparkles size={13}/> YOUR CREATIVE CANVAS</div><h1>Imagine it.<br/><span>Bring it to life.</span></h1><p>Describe what you see in your mind. Let AI turn it into something real.</p></div>
          <div className="generator-card">
            <div className="field-top"><label htmlFor="prompt">YOUR PROMPT</label><span>{prompt.length.toLocaleString()} / 32,000</span></div>
            <textarea id="prompt" value={prompt} onChange={e => setPrompt(e.target.value.slice(0,32000))} placeholder="A quiet cabin nestled in an alpine forest, morning mist drifting between pine trees, soft cinematic light…"/>
            <div className="prompt-examples"><span>TRY A PROMPT</span>{examples.map((ex,i) => <button key={i} onClick={() => setPrompt(ex)}>{["Dreamy","Cinematic","Product"][i]} <ArrowUpRight size={11}/></button>)}</div>
            <div className="generator-divider"/>
            <div className="controls-row"><div className="control-group"><label>ASPECT RATIO</label><div className="segmented">{[["1024x1024","Square"],["1536x1024","Landscape"],["1024x1536","Portrait"]].map(([v,t]) => <button key={v} className={size===v?"active":""} onClick={() => setSize(v)}>{t}</button>)}</div></div><div className="control-group quality-control"><label>QUALITY</label><div className="select-wrap"><select value={quality} onChange={e => setQuality(e.target.value)}><option value="low">Low</option><option value="medium">Medium</option><option value="high">High</option><option value="auto">Auto</option></select><ChevronDown size={14}/></div></div></div>
            <button className="generate-button" onClick={generate} disabled={!prompt.trim() || busy}><span>{busy ? <LoaderCircle className="spin" size={17}/> : <Sparkles size={17}/>}</span>{busy ? "Creating your image…" : "Generate image"}<span className="button-arrow">↗</span></button>
            <div className="generate-foot"><ShieldCheck size={13}/> Generation uses your configured OpenAI API keys <span>•</span> Charges may apply</div>
          </div>
          {error && <div className="alert error"><X size={16}/><span>{error}</span><button onClick={() => setError("")}><X size={14}/></button></div>}
          {notice && <div className="alert success"><Check size={16}/>{notice}</div>}
          <div className="result-area">
            <div className="section-heading"><div><h2>{image ? "Your creation" : "Your canvas"}</h2><p>{image ? "Generated just now" : "Your generated image will appear here."}</p></div>{image && <a className="download-link" href={image.url+"?download=1"} download><Download size={15}/> Download PNG</a>}</div>
            {image ? <div className="result-image-wrap"><img src={image.url} alt={image.prompt}/><div className="image-caption"><span>{image.prompt}</span><small>Generated with {image.key}</small></div></div> : <div className="empty-canvas"><div className="empty-art"><div className="art-orbit orbit-one"/><div className="art-orbit orbit-two"/><div className="art-core"><ImagePlus size={27}/></div><span className="art-star star-one">✳</span><span className="art-star star-two">✦</span></div><strong>A blank canvas, full of possibilities.</strong><span>Write a prompt above to create your first image.</span></div>}
          </div>
        </section>}

        {tab === "keys" && <section className="settings-view">
          <div className="page-heading"><div className="eyebrow"><Settings2 size={13}/> CONFIGURATION</div><h1>API settings</h1><p>Connect and manage your OpenAI API keys. Keys are encrypted before they're stored.</p></div>
          {error && <div className="alert error"><X size={16}/>{error}<button onClick={() => setError("")}><X size={14}/></button></div>}
          {notice && <div className="alert success"><Check size={16}/>{notice}</div>}
          <div className="settings-grid">
            <div className="panel key-panel"><div className="panel-title"><div><h2>Connected API keys</h2><p>Sequential failover follows the order shown below.</p></div><span className="count-pill">{keys.length} / {maxKeys}</span></div>
              {keys.length === 0 ? <div className="no-keys"><KeyRound size={24}/><strong>No API keys yet</strong><span>Add your first key to start generating images.</span></div> : <div className="key-list">{keys.map((key,index) => <div className="key-row" key={key.id}><div className="key-index">{String(index+1).padStart(2,"0")}</div><div className="key-info"><strong>{key.label}</strong><span>{key.status === "working" ? "Last used successfully" : key.status === "rate_limited" ? "Rate limited · cooldown " + key.cooldown_remaining + "s" : key.status === "invalid" ? "Invalid key · update or remove" : key.status === "temporary_error" || key.status === "error" ? "Temporarily unavailable" : "Ready to be checked on first use"}</span></div><span className={key.status==="working"?"key-status good":key.status==="invalid"?"key-status bad":key.status==="rate_limited"?"key-status warn":"key-status"}>{key.status==="working"?"Healthy":key.status==="invalid"?"Invalid":key.status==="rate_limited"?"Cooling down":key.status==="untested"?"Not tested":"Check"}</span><button className="icon-button" title="Change priority" onClick={async()=>{const v=window.prompt("Priority (lower first)",String(key.priority));if(v!==null&&Number.isInteger(Number(v)))try{await request("/api/keys/"+key.id,{method:"PATCH",body:JSON.stringify({priority:Number(v)})});await refresh()}catch(e){setError(e.message)}}}>↕</button><button className={key.enabled?"toggle on":"toggle"} onClick={() => toggleKey(key)} aria-label="Toggle key"><span/></button><button className="icon-button delete-key" onClick={() => deleteKey(key)} aria-label="Delete key"><Trash2 size={15}/></button></div>)}</div>}
              <div className="key-note"><CircleHelp size={15}/><span>Keys in the same OpenAI project share project limits. Multiple keys do not multiply a project's quota. Use separately billed projects only where permitted.</span></div>
            </div>
            <form className="panel add-panel" onSubmit={addKey}><div className="panel-title"><div><h2>Add an API key</h2><p>Up to {maxKeys} keys supported.</p></div><div className="add-icon"><Plus size={17}/></div></div><label>KEY LABEL</label><input value={label} onChange={e => setLabel(e.target.value)} placeholder="e.g. Main project" maxLength={60}/><label>PRIORITY (lower first)</label><input type="number" value={priority} onChange={e=>setPriority(e.target.value)}/><label>OPENAI SECRET KEY</label><input type="password" value={secret} onChange={e => setSecret(e.target.value)} placeholder="sk-…" autoComplete="off"/><button className="primary-button" disabled={adding || !secret.trim() || keys.length>=maxKeys}>{adding ? <LoaderCircle className="spin" size={16}/> : <Plus size={16}/>} Save encrypted key</button><div className="secure-note"><ShieldCheck size={14}/> Never shared with the browser after saving. Keep your encryption key safe.</div></form>
          </div>
          <div className="info-banner"><ShieldCheck size={19}/><div><strong>Keep your keys private</strong><span>Keys are encrypted in D1 and access is restricted to the signed-in owner.</span></div></div>
        </section>}

        {tab === "workspace" && <section className="settings-view"><div className="page-heading"><div className="eyebrow"><Aperture size={13}/> MANUAL WORKSPACE</div><h1>ChatGPT workspace</h1><p>Prepare prompts and open ChatGPT in your own browser. This workspace does not manage accounts or usage limits.</p></div><div className="generator-card"><label htmlFor="workspace-prompt">IMAGE PROMPT</label><textarea id="workspace-prompt" value={workspacePrompt} onChange={e=>{setWorkspacePrompt(e.target.value);setCopied(false)}} placeholder="Describe your image…"/><button className="primary-button" disabled={!workspacePrompt.trim()} onClick={async()=>{try{await navigator.clipboard.writeText(workspacePrompt);setCopied(true)}catch{setCopied(false);setError("Clipboard unavailable. Select and copy your prompt manually.")}}}>{copied?"Copied":"Copy prompt"}</button>{error&&<p role="alert">{error}</p>}<a className="download-link" style={{marginTop:12,justifyContent:"center"}} href="https://chatgpt.com/" target="_blank" rel="noopener noreferrer">Open ChatGPT <ArrowUpRight size={16}/></a></div><div className="info-banner"><ShieldCheck size={19}/><div><strong>Browser-managed sessions</strong><span>ChatGPT opens externally. Browser profiles are managed by your browser, not this website. Your login credentials are never collected here.</span></div></div></section>}
        {tab === "history" && <section className="history-view"><div className="page-heading"><div className="eyebrow"><Clock3 size={13}/> YOUR WORK</div><h1>Generation history</h1><p>Revisit your recent creations.</p></div>{history.length ? <div className="history-grid">{history.map(item => <article className="history-card" key={item.id}><img src={API+item.url} alt={item.prompt}/><div><p>{item.prompt}</p><span>{new Date(item.created_at).toLocaleString()}</span><a href={API+item.url+"?download=1"} download><Download size={13}/> Download</a></div></article>)}</div> : <div className="empty-canvas history-empty"><div className="empty-art"><Clock3 size={26}/></div><strong>Nothing here yet.</strong><span>Your generated images will show up here.</span></div>}</section>}
      </div>
      <footer className="main-footer"><span>IMAGINE AI STUDIO <span className="footer-dot">·</span> PRIVATE CREATIVE SPACE</span><span>Built for ideas that deserve to exist.</span></footer>
    </main>
  </div>;
}