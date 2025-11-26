// api/groq.js  (Node 18+ / Vercel serverless)
export default async function handler(req, res){
  if(req.method !== 'POST') return res.status(405).send('Method Not Allowed');

  const { model, prompt, temperature } = req.body || {};
  const key = process.env.GROQ_API_KEY; // citim cheia GROQ fără să o punem în script

  if(!key) return res.status(500).json({ error: 'Missing GROQ_API_KEY env var' });

  try{
    const r = await fetch("https://api.groq.com/openai/v1/chat/completions", {
      method:'POST',
      headers: {
        'Content-Type':'application/json',
        'Authorization': `Bearer ${key}`
      },
      body: JSON.stringify({
        model: model || 'llama3-70b-8192',
        messages: [{ role: 'user', content: prompt || '' }],
        temperature: typeof temperature === 'number' ? temperature : 0.7,
        max_tokens: 1400
      })
    });

    if(!r.ok){
      const t = await r.text();
      return res.status(502).json({ error: 'Groq upstream error', detail: t });
    }

    const j = await r.json();
    const text = j?.choices?.[0]?.message?.content || "";

    return res.status(200).json({ text });
  }catch(err){
    console.error(err);
    return res.status(500).json({ error: 'Server error', detail: String(err) });
  }
}
