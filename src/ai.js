const SYSTEM = `Extract only facts explicitly stated in this synthetic hospital discharge text. Return JSON with keys summary, restrictions (array), instructions (array of {type,title,due}), language. type must be one of medication, appointment, diagnostic, recovery. Copy directions faithfully without paraphrasing. Do not diagnose, recommend, prescribe, calculate doses, infer missing facts, or change treatment. Use literal directions, mark missing dates as Date not specified, and return empty arrays when absent. Output JSON only.`;
const MAX_INPUT = 20_000;
const MAX_OUTPUT = 65_536;
const LOOPBACK_HOSTS = new Set(['127.0.0.1', 'localhost', '::1']);

function loopbackUrl(value) {
  let url;
  try { url = new URL(value); } catch { return null; }
  if (url.protocol !== 'http:' || !LOOPBACK_HOSTS.has(url.hostname) || url.username || url.password) return null;
  return url.toString().replace(/\/$/, '');
}

export function configuredAI(env=process.env) {
  const provider = env.MEDBRIDGE_AI_PROVIDER || (env.OPENAI_API_KEY ? 'openai' : 'openai');
  if (provider === 'ollama') return loopbackUrl(env.MEDBRIDGE_OLLAMA_URL || 'http://127.0.0.1:11434') ? 'ollama' : null;
  if (provider === 'openai') return env.OPENAI_API_KEY ? 'openai' : null;
  return null;
}

async function boundedJson(response) {
  const advertised = Number(response.headers.get('content-length') || 0);
  if (advertised > MAX_OUTPUT) throw Object.assign(new Error('AI response exceeded the size limit.'), { status: 502 });
  if (!response.body) throw Object.assign(new Error('AI provider returned an empty response.'), { status: 502 });
  const reader = response.body.getReader();
  const chunks = [];
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_OUTPUT) {
      await reader.cancel();
      throw Object.assign(new Error('AI response exceeded the size limit.'), { status: 502 });
    }
    chunks.push(value);
  }
  const bytes = new Uint8Array(size);
  let offset = 0;
  for (const chunk of chunks) { bytes.set(chunk, offset); offset += chunk.byteLength; }
  try { return JSON.parse(new TextDecoder().decode(bytes)); }
  catch { throw Object.assign(new Error('AI provider returned invalid JSON.'), { status: 502 }); }
}

function extractionFrom(parsed, mode) {
  if (!Array.isArray(parsed.instructions) || !Array.isArray(parsed.restrictions) || parsed.instructions.length > 20 || parsed.restrictions.length > 20) {
    throw Object.assign(new Error('AI response did not match the required extraction schema.'), { status: 502 });
  }
  return {
    summary: String(parsed.summary ?? '').slice(0, 1000),
    restrictions: parsed.restrictions.map(String).map(x => x.slice(0, 240)),
    instructions: parsed.instructions.map(x => {
      const rawType=String(x?.type ?? '').toLowerCase().trim().replace(/[ _]+/g,'-');
      const type=({medication:'medication',appointment:'appointment','follow-up':'appointment',followup:'appointment',diagnostic:'diagnostic','diagnostic-test':'diagnostic',test:'diagnostic',recovery:'recovery'})[rawType];
      return type ? { type, title: String(x?.title ?? '').slice(0, 240), due: String(x?.due ?? 'Date not specified').slice(0, 80) } : null;
    }).filter(Boolean),
    language: String(parsed.language ?? 'en').slice(0, 20),
    verification: 'unverified',
    mode,
  };
}

export async function extractWithAI(text, options={}) {
  const provider = options.provider || process.env.MEDBRIDGE_AI_PROVIDER || (process.env.OPENAI_API_KEY ? 'openai' : 'openai');
  const input = String(text).slice(0, MAX_INPUT);
  let url, headers, body, mode;
  if (provider === 'ollama') {
    const base = loopbackUrl(options.ollamaUrl || process.env.MEDBRIDGE_OLLAMA_URL || 'http://127.0.0.1:11434');
    if (!base) throw Object.assign(new Error('Ollama is restricted to an HTTP loopback address.'), { status: 503 });
    url = `${base}/api/chat`;
    headers = { 'content-type': 'application/json' };
    body = JSON.stringify({
      model: options.model || process.env.MEDBRIDGE_OLLAMA_MODEL || 'qwen3.5:9b',
      stream: false,
      format: 'json',
      think: false,
      options: { temperature: 0, num_predict: 1024 },
      messages: [{ role: 'system', content: SYSTEM }, { role: 'user', content: input }],
    });
    mode = 'live-ai-ollama';
  } else if (provider === 'openai') {
    const apiKey = options.apiKey ?? process.env.OPENAI_API_KEY;
    if (!apiKey) throw Object.assign(new Error('AI integration is not configured. Set OPENAI_API_KEY on the server or enable local Ollama.'), { status: 503 });
    const base = (options.baseUrl || process.env.OPENAI_BASE_URL || 'https://api.openai.com/v1').replace(/\/$/, '');
    url = `${base}/chat/completions`;
    headers = { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` };
    body = JSON.stringify({ model: options.model || process.env.OPENAI_MODEL || 'gpt-4o-mini', temperature: 0, response_format: { type: 'json_object' }, messages: [{ role: 'system', content: SYSTEM }, { role: 'user', content: input }] });
    mode = 'live-ai';
  } else {
    throw Object.assign(new Error('Unsupported AI provider configuration.'), { status: 503 });
  }

  let response;
  try {
    response = await (options.fetchImpl || fetch)(url, { method: 'POST', headers, body, signal: AbortSignal.timeout(options.timeoutMs || 30_000) });
  } catch {
    throw Object.assign(new Error('AI provider could not be reached. Check its local service and model configuration.'), { status: 502 });
  }
  if (!response.ok) throw Object.assign(new Error(`AI provider returned ${response.status}.`), { status: 502 });
  const data = await boundedJson(response);
  const content = provider === 'ollama' ? data.message?.content : data.choices?.[0]?.message?.content;
  let parsed;
  try { parsed = typeof content === 'string' ? JSON.parse(content) : content; }
  catch { throw Object.assign(new Error('AI returned unreadable extraction data.'), { status: 502 }); }
  if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) throw Object.assign(new Error('AI returned unreadable extraction data.'), { status: 502 });
  return extractionFrom(parsed, mode);
}

export function simulateExtraction(text) {
  const line=(label)=>text.split(/\r?\n/).map(x=>x.trim()).find(x=>new RegExp(`^${label}\\s*:`,`i`).test(x));
  const instructions=[];
  for(const [type,label] of [['medication','Medication'],['appointment','Follow-up'],['diagnostic','Test'],['recovery','Recovery']]) {
    const found=line(label); if(found) { const value=found.split(':').slice(1).join(':').trim(); const due=value.match(/\[due=([^\]]+)\]/i)?.[1] || 'Date not specified'; instructions.push({type,title:value.replace(/\s*\[due=[^\]]+\]/i,'').trim(),due}); }
  }
  const restrictions=line('Restrictions');
  return {summary:line('Summary')?.split(':').slice(1).join(':').trim() || 'Synthetic discharge record received.',restrictions:restrictions?[restrictions.split(':').slice(1).join(':').trim()]:[],instructions,language:/telugu/i.test(text)?'te':'en',verification:'unverified',mode:'demo-simulation'};
}
