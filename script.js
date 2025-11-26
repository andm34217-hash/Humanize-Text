/* script.js - Groq + Ollama fallback integration
   Save as UTF-8
*/

/* CONFIG */
const SERVERLESS_GROQ_ENDPOINT = "/api/groq"; // function serverless (Vercel / Netlify)
const OLLAMA_PROXY_LOCAL = "http://localhost:8000/api/chat"; // only if you run proxy locally
// If you run Ollama on another machine in LAN, replace with "http://192.168.x.y:8000/api/chat"

const $ = id => document.getElementById(id);

// UI elements
const inputText = $("inputText");
const outputText = $("outputText");
const summaryBox = $("summaryBox");
const aiScoreBar = $("aiScoreBar");
const aiScoreText = $("aiScoreText");
const useLocalModel = $("useLocalModel");
const autoSummaryCheckbox = $("autoSummary");
const shortBulletsCheckbox = $("shortBullets");
const statusMessage = $("statusMessage");
const modelStatus = $("modelStatus");

// small helpers
function sentencesFrom(text){ return (text||"").replace(/\n+/g," ").split(/(?<=[.!?])\s+/).map(s=>s.trim()).filter(Boolean); }
function clamp(v,a,b){return Math.max(a,Math.min(b,v));}

// DETECTION heuristic
function detectHeuristic(text){
  if(!text || !text.trim()) { aiScoreBar.style.width="0%"; aiScoreText.innerText="0%"; return 0; }
  let score=5;
  if(text.length>300) score+=15;
  const commas=(text.match(/,/g)||[]).length; score+=Math.min(20, commas*3);
  const patterns=['în esență','în realitate','pe scurt','de fapt','astfel','prin urmare'];
  patterns.forEach(p=>{ if(text.toLowerCase().includes(p)) score+=8 });
  const sents=sentencesFrom(text); const lens=sents.map(s=>s.split(/\s+/).length);
  if(lens.length>1){ const variance=Math.max(...lens)-Math.min(...lens); if(variance<6) score+=8; }
  score = clamp(Math.round(score),0,100);
  aiScoreBar.style.width = score + "%";
  aiScoreText.innerText = score + "%";
  return score;
}

// Call serverless GROQ endpoint
async function callGroqServerless(model, prompt, temperature=0.6){
  try{
    const res = await fetch(SERVERLESS_GROQ_ENDPOINT, {
      method:"POST",
      headers: {"Content-Type":"application/json"},
      body: JSON.stringify({ model, prompt, temperature })
    });
    if(!res.ok) {
      const text = await res.text();
      throw new Error("Serverless error: "+ text);
    }
    const j = await res.json();
    return j.text || j.result || "";
  }catch(err){
    console.error("Groq serverless error:", err);
    throw err;
  }
}

// Call Ollama local proxy (if enabled)
async function callOllamaLocal(prompt){
  try{
    const res = await fetch(OLLAMA_PROXY_LOCAL, {
      method:"POST",
      headers: {"Content-Type":"application/json"},
      body: JSON.stringify({ model:"llama3.1", messages:[{role:"user",content:prompt}] })
    });
    if(!res.ok) throw new Error("Ollama local error");
    const text = await res.text();
    // Try to parse streaming JSON lines
    try{
      const lines = text.split("\n").filter(Boolean);
      let out="";
      for(const line of lines){
        try{ const j=JSON.parse(line); if(j.message && j.message.content) out += j.message.content; }catch(e){}
      }
      if(out) return out;
    }catch(e){}
    return text;
  }catch(e){
    console.warn("Ollama local call failed:", e);
    throw e;
  }
}

// Humanize (rescriere) - tries GROQ first, then Ollama local (if set)
async function humanize(){
  const text = (inputText.value||"").trim();
  if(!text) return alert("Introdu textul.");
  outputText.value = "Se procesează...";
  statusMessage.innerText = "Rescriere în curs...";
  const prompt = `Rescrie textul următor într-un stil natural, de student, coerent, fără cuvinte excesiv de tehnice. Păstrează sensul și claritatea.\n\nTEXT:\n${text}`;
  // try serverless Groq
  try{
    const res = await callGroqServerless("llama3-70b-8192", prompt, 0.7);
    outputText.value = res || "(răspuns gol de la Groq)";
  }catch(e){
    // if Groq fails and user asked for local model or fallback, try Ollama local
    if(useLocalModel.checked){
      try{
        const res2 = await callOllamaLocal(prompt);
        outputText.value = res2 || "(răspuns gol de la Ollama)";
      }catch(e2){
        outputText.value = "(Eroare: nu am putut obține răspuns Groq sau Ollama)";
      }
    }else{
      outputText.value = "(Eroare: Groq indisponibil. Activează 'Folosește Ollama local' pentru fallback.)";
    }
  } finally {
    statusMessage.innerText = "Gata";
    detectHeuristic(outputText.value);
    if(autoSummaryCheckbox.checked) summarize(outputText.value);
  }
}

// Summarize: try Mixtral on Groq serverless, fallback to simple extractive summarizer
async function summarize(source){
  const text = (source || inputText.value || "").trim();
  if(!text) return alert("Introduce text pentru rezumat.");
  summaryBox.innerHTML = "Se generează rezumatul...";
  statusMessage.innerText = "Rezumat în curs...";
  const shortOpt = shortBulletsCheckbox.checked ? "Folosește fraze scurte (maxim 10 cuvinte)." : "";
  const prompt = `Rezumă textul de mai jos în 4-6 puncte clare. Nu folosi propoziții lungi. ${shortOpt}\n\nTEXT:\n${text}`;
  try{
    const res = await callGroqServerless("mixtral-8x7b-32768", prompt, 0.2);
    // normalize into bullets
    const lines = (res || "").split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    const html = lines.map(l => `<div>• ${escapeHtml(l.replace(/^[-•\d.\s]+/,''))}</div>`).join("");
    summaryBox.innerHTML = html || "<em>Nu s-a generat rezumat.</em>";
  }catch(e){
    // fallback extractive
    summaryBox.innerHTML = extractiveSummary(text, 5).map(b=>`<div>• ${escapeHtml(b)}</div>`).join("");
  } finally {
    statusMessage.innerText = "Gata";
  }
}

// simple extractive summarizer (fallback)
function extractiveSummary(text, maxBullets=5){
  const sents = sentencesFrom(text);
  if(!sents.length) return [];
  // simple keyword scoring
  const keywords = extractKeywords(text);
  const scores = sents.map(s=>{
    let score=0;
    const words=s.toLowerCase().split(/\W+/).filter(Boolean);
    keywords.forEach(k=>{ if(words.includes(k)) score+=3; });
    const L = words.length;
    score += Math.max(0, 10 - Math.abs(12 - L));
    if(L<3) score -= 2;
    return score;
  });
  const pairs = sents.map((s,i)=>({s,score:scores[i],i}));
  pairs.sort((a,b)=> b.score-a.score || a.i-b.i);
  return pairs.slice(0,maxBullets).sort((a,b)=>a.i-b.i).map(x=>cleanBullet(x.s));
}
function extractKeywords(text){
  const stop = new Set(['si','și','este','sunt','in','în','pe','de','la','cu','un','o','care','pentru','ca','se','a','din','acest','aceasta']);
  const words = (text.toLowerCase().match(/\b[\p{L}]+\b/gu)||[]);
  const freq = {};
  words.forEach(w=>{ if(stop.has(w)) return; if(w.length<3) return; freq[w]=(freq[w]||0)+1; });
  return Object.keys(freq).sort((a,b)=>freq[b]-freq[a]).slice(0,8);
}
function cleanBullet(s){ let t=s.trim(); if(t.length>150) t=t.slice(0,147)+"..."; return t.charAt(0).toUpperCase()+t.slice(1); }
function escapeHtml(s){ return s.replace(/[&<>"']/g, c=> ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]) ); }

// copy / download / export pdf
async function copyOutput(){ if(!outputText.value) return alert("Niciun text."); await navigator.clipboard.writeText(outputText.value); statusMessage.innerText="Copiat!"; }
function downloadOutput(){ if(!outputText.value) return alert("Niciun text."); const bl=new Blob([outputText.value],{type:"text/plain;charset=utf-8"}); const url=URL.createObjectURL(bl); const a=document.createElement('a'); a.href=url; a.download="humanized.txt"; document.body.appendChild(a); a.click(); a.remove(); URL.revokeObjectURL(url); statusMessage.innerText="Descărcat."; }
function exportPDF(){
  const element = document.createElement('div');
  element.style.padding='18px';
  const title = document.createElement('h2'); title.innerText='Humanized text'; element.appendChild(title);
  const pre = document.createElement('pre'); pre.style.whiteSpace='pre-wrap'; pre.style.fontSize='12px'; pre.innerText = outputText.value || inputText.value || '';
  element.appendChild(pre);
  const bullets = (summaryBox.innerText||"").trim();
  if(bullets) { const hr=document.createElement('hr'); element.appendChild(hr); const h=document.createElement('h3'); h.innerText='Rezumat:'; element.appendChild(h); const ul=document.createElement('div'); ul.innerHTML = summaryBox.innerHTML; element.appendChild(ul); }
  html2pdf().set({margin:10, filename:'humanized.pdf', image:{type:'jpeg',quality:0.98}, html2canvas:{scale:2}, jsPDF:{unit:'mm',format:'a4',orientation:'portrait'}}).from(element).save();
  statusMessage.innerText="PDF generat.";
}

// UI wiring
document.addEventListener('DOMContentLoaded', ()=>{
  // bind buttons
  $("btnHumanize")?.addEventListener('click', humanize);
  $("btnDetect")?.addEventListener('click', ()=> detectHeuristic(inputText.value));
  $("btnSummary")?.addEventListener('click', ()=> summarize());
  $("btnCopy")?.addEventListener('click', copyOutput);
  $("btnDownload")?.addEventListener('click', downloadOutput);
  $("btnExport")?.addEventListener('click', exportPDF);
  $("btnClear")?.addEventListener('click', ()=>{ inputText.value=''; outputText.value=''; summaryBox.innerHTML=''; aiScoreBar.style.width='0%'; aiScoreText.innerText='0%'; statusMessage.innerText=''; });
  $("btnApply")?.addEventListener('click', async ()=>{ await humanize(); setTimeout(()=> summarize(outputText.value),600); });
  $("toggleTheme")?.addEventListener('click', ()=> document.body.classList.toggle('dark'));
  $("useLocalModel")?.addEventListener('change', ()=> modelStatus.innerText = $("useLocalModel").checked ? "local (Ollama) - activ" : "deconectat");
  // side buttons
  $("btnHumanizeSide")?.addEventListener('click', ()=> $("btnHumanize").click());
  $("btnDetectSide")?.addEventListener('click', ()=> $("btnDetect").click());
  $("btnSummSide")?.addEventListener('click', ()=> $("btnSummary").click());

  // init
  aiScoreBar.style.width='0%'; aiScoreText.innerText='0%';
  modelStatus.innerText = $("useLocalModel").checked ? "local (Ollama) - activ" : "deconectat";
});
