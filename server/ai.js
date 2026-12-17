// Sizzle server: talking to AI services. Everything here uses the OpenAI wire format, which OpenRouter,
// local runners (Ollama, KoboldCpp, LM Studio) and most hosted providers accept.
export class AiError extends Error {
  constructor(message, status) {
    super(message);
    this.status = status;
  }
}
const base = (url) => String(url || '').trim().replace(/\/+$/, '');
const headers = (apiKey) => ({ 'Content-Type': 'application/json', ...(apiKey ? { Authorization: 'Bearer ' + apiKey } : {}) });
const withTimeout = (signal, ms) => (signal ? AbortSignal.any([signal, AbortSignal.timeout(ms)]) : AbortSignal.timeout(ms));

async function failure(res) {
  let detail = '';
  try {
    const text = await res.text();
    try {
      const j = JSON.parse(text);
      detail = (j.error && (j.error.message || j.error)) || j.message || '';
    } catch {
      detail = text;
    }
  } catch {}
  detail = String(typeof detail === 'string' ? detail : JSON.stringify(detail)).replace(/\s+/g, ' ').slice(0, 200);
  const hint = res.status === 401 || res.status === 403 ? 'The AI service refused the key.' : res.status === 404 ? 'The AI service does not know that address or model.'
    : res.status === 429 ? 'The AI service is rate limiting or out of credit.' : 'The AI service returned an error.';
  return new AiError(`${hint} (${res.status}${detail ? ': ' + detail : ''})`, res.status);
}
async function call(url, apiKey, body, signal, ms = 120000) {
  let res;
  try {
    res = await fetch(url, { method: body ? 'POST' : 'GET', headers: headers(apiKey), body: body ? JSON.stringify(body) : undefined, signal: withTimeout(signal, ms) });
  } catch (e) {
    if (signal && signal.aborted) throw e;
    throw new AiError(e && e.name === 'TimeoutError' ? 'The AI service took too long to answer.' : 'Could not reach the AI service. Check its address.', 0);
  }
  if (!res.ok) throw await failure(res);
  return res;
}

// Yields the reply piece by piece as the model writes it.
export async function* streamChat({ baseUrl, apiKey, model, messages, temperature, maxTokens, signal }) {
  const res = await call(base(baseUrl) + '/chat/completions', apiKey, { model, messages, temperature, max_tokens: maxTokens, stream: true }, signal, 180000);
  const type = res.headers.get('content-type') || '';
  if (!type.includes('event-stream')) {
    const j = await res.json();
    const text = j && j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content;
    if (text) yield String(text);
    return;
  }
  const decoder = new TextDecoder();
  let buf = '';
  for await (const chunk of res.body) {
    buf += decoder.decode(chunk, { stream: true });
    let nl;
    while ((nl = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, nl).trim();
      buf = buf.slice(nl + 1);
      if (!line.startsWith('data:')) continue;
      const data = line.slice(5).trim();
      if (data === '[DONE]') return;
      let j;
      try {
        j = JSON.parse(data);
      } catch {
        continue;
      }
      if (j.error) throw new AiError('The AI service returned an error. (' + String(j.error.message || j.error).slice(0, 200) + ')', 502);
      const delta = j.choices && j.choices[0] && j.choices[0].delta && j.choices[0].delta.content;
      if (delta) yield String(delta);
    }
  }
}
export async function completeChat({ baseUrl, apiKey, model, messages, temperature = 0.4, maxTokens = 300, signal }) {
  const res = await call(base(baseUrl) + '/chat/completions', apiKey, { model, messages, temperature, max_tokens: maxTokens }, signal, 90000);
  const j = await res.json();
  return String((j.choices && j.choices[0] && j.choices[0].message && j.choices[0].message.content) || '').trim();
}
export async function listModels({ baseUrl, apiKey }) {
  const res = await call(base(baseUrl) + '/models', apiKey, null, null, 20000);
  const j = await res.json();
  const list = Array.isArray(j) ? j : j.data || j.models || [];
  return list.map((m) => (typeof m === 'string' ? m : m.id || m.name)).filter(Boolean).slice(0, 500);
}

// Returns { bytes, type } for one picture.
export async function makeImage(cfg, prompt, signal) {
  const [w, h] = String(cfg.size || '768x1024').split('x').map((n) => parseInt(n, 10) || 768);
  if (cfg.kind === 'a1111') {
    const res = await call(base(cfg.baseUrl) + '/sdapi/v1/txt2img', cfg.apiKey, { prompt, negative_prompt: 'nsfw, nude, child, text, watermark, lowres', width: w, height: h, steps: 26 }, signal, 180000);
    const j = await res.json();
    if (!j.images || !j.images[0]) throw new AiError('The picture service sent nothing back.', 502);
    return { bytes: Buffer.from(String(j.images[0]).replace(/^data:[^,]+,/, ''), 'base64'), type: 'image/png' };
  }
  const res = await call(base(cfg.baseUrl) + '/images/generations', cfg.apiKey, { model: cfg.model || undefined, prompt, n: 1, size: `${w}x${h}`, response_format: 'b64_json' }, signal, 180000);
  const j = await res.json();
  const d = j.data && j.data[0];
  if (d && d.b64_json) return { bytes: Buffer.from(d.b64_json, 'base64'), type: 'image/png' };
  if (d && d.url && /^https:\/\//.test(d.url)) {
    const img = await fetch(d.url, { signal: withTimeout(signal, 60000) });
    if (!img.ok) throw new AiError('Could not download the picture.', 502);
    return { bytes: Buffer.from(await img.arrayBuffer()), type: img.headers.get('content-type') || 'image/png' };
  }
  throw new AiError('The picture service sent nothing back.', 502);
}
// Returns MP3 bytes of the text read aloud.
export async function makeSpeech(cfg, text, voice, signal) {
  const res = await call(base(cfg.baseUrl) + '/audio/speech', cfg.apiKey, { model: cfg.model || 'tts-1', voice, input: text, response_format: 'mp3' }, signal, 90000);
  return Buffer.from(await res.arrayBuffer());
}
// Optional second opinion on Mature chats. Answers true when the service flags sexual content involving minors.
export async function flagsMinors(cfg, text, signal) {
  if (!cfg.baseUrl) return false;
  try {
    const res = await call(base(cfg.baseUrl) + '/moderations', cfg.apiKey, { model: cfg.model || undefined, input: text }, signal, 15000);
    const j = await res.json();
    const r = j.results && j.results[0];
    return !!(r && r.categories && (r.categories['sexual/minors'] || r.categories.sexual_minors));
  } catch {
    return false; // the word checks and the prompt rules still apply when the service is down
  }
}
