import { decryptSecret } from './store.mjs';

export const PRESETS = [
  { id: 'openai', name: 'OpenAI', type: 'openai', baseUrl: 'https://api.openai.com/v1', defaultModel: 'gpt-4o-mini', docs: 'https://platform.openai.com/docs' },
  { id: 'gemini', name: 'Google Gemini', type: 'gemini', baseUrl: 'https://generativelanguage.googleapis.com/v1beta', defaultModel: 'gemini-2.0-flash', docs: 'https://ai.google.dev/gemini-api/docs' },
  { id: 'anthropic', name: 'Anthropic Claude', type: 'anthropic', baseUrl: 'https://api.anthropic.com/v1', defaultModel: 'claude-3-5-sonnet-latest', docs: 'https://docs.anthropic.com' },
  { id: 'deepseek', name: 'DeepSeek', type: 'openai', baseUrl: 'https://api.deepseek.com/v1', defaultModel: 'deepseek-chat', docs: 'https://api-docs.deepseek.com' },
  { id: 'groq', name: 'Groq', type: 'openai', baseUrl: 'https://api.groq.com/openai/v1', defaultModel: 'llama-3.3-70b-versatile', docs: 'https://console.groq.com/docs' },
  { id: 'mistral', name: 'Mistral', type: 'openai', baseUrl: 'https://api.mistral.ai/v1', defaultModel: 'mistral-small-latest', docs: 'https://docs.mistral.ai' },
  { id: 'openrouter', name: 'OpenRouter', type: 'openai', baseUrl: 'https://openrouter.ai/api/v1', defaultModel: 'openai/gpt-4o-mini', docs: 'https://openrouter.ai/docs' },
  { id: 'ollama', name: 'Ollama (local)', type: 'openai', baseUrl: 'http://localhost:11434/v1', defaultModel: 'llama3.1', docs: 'https://github.com/ollama/ollama/blob/main/docs/openai.md' },
  { id: 'custom', name: 'Personalizado (compatível OpenAI)', type: 'openai', baseUrl: '', defaultModel: '', docs: '' },
];

const trim = (u) => String(u || '').replace(/\/+$/, '');

async function fetchJson(url, opts = {}, timeoutMs = 30000) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...opts, signal: ctrl.signal });
    const text = await res.text();
    let json; try { json = JSON.parse(text); } catch { json = { raw: text.slice(0, 500) }; }
    if (!res.ok) throw new Error(`HTTP ${res.status}: ${json?.error?.message || json?.error || text.slice(0, 300)}`);
    return json;
  } finally { clearTimeout(t); }
}

function keyOf(p) {
  if (!p.encryptedKey) throw new Error('Este provedor não tem chave de API cadastrada. Adicione a chave em "Modelos e provedores".');
  return decryptSecret(p.encryptedKey);
}

/** Teste real de conexão: lista modelos do provedor. */
export async function testProvider(p) {
  const key = keyOf(p), base = trim(p.baseUrl);
  if (!base) throw new Error('URL base da API não configurada.');
  if (p.type === 'gemini') {
    const j = await fetchJson(`${base}/models?key=${encodeURIComponent(key)}`);
    return { ok: true, models: (j.models || []).slice(0, 30).map(m => m.name?.replace('models/', '')) };
  }
  if (p.type === 'anthropic') {
    const j = await fetchJson(`${base}/models`, { headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01' } });
    return { ok: true, models: (j.data || []).map(m => m.id) };
  }
  const j = await fetchJson(`${base}/models`, { headers: { Authorization: `Bearer ${key}` } });
  return { ok: true, models: (j.data || []).slice(0, 50).map(m => m.id) };
}

function openAiMessages(messages) {
  return messages.map(m => {
    if (!m.image) return { role: m.role, content: m.content };
    return { role: m.role, content: [
      { type: 'text', text: m.content || 'Descreva esta imagem.' },
      { type: 'image_url', image_url: { url: m.image } },
    ]};
  });
}

/**
 * Chat com streaming. onToken(textoParcial) é chamado conforme chega.
 * Retorna o texto completo. Lança erro claro sem provedor/chave.
 */
export async function chatStream(p, messages, onToken, { signal } = {}) {
  const key = keyOf(p), base = trim(p.baseUrl), model = p.model;
  if (!base || !model) throw new Error('Configure URL base e modelo do provedor.');
  const system = { role: 'system', content: 'Você é a RAEL.AI, assistente em português brasileiro. Seja útil, direto e honesto sobre limitações.' };
  const all = [system, ...messages];

  if (p.type === 'gemini') {
    const contents = messages.filter(m => m.role !== 'system').map(m => {
      const parts = [{ text: m.content || '' }];
      if (m.image) {
        const match = /^data:(.+?);base64,(.+)$/.exec(m.image);
        if (match) parts.push({ inlineData: { mimeType: match[1], data: match[2] } });
      }
      return { role: m.role === 'assistant' ? 'model' : 'user', parts };
    });
    const res = await fetch(`${base}/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse&key=${encodeURIComponent(key)}`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, signal,
      body: JSON.stringify({ contents, systemInstruction: { parts: [{ text: system.content }] } }),
    });
    if (!res.ok) throw new Error(`Gemini HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);
    return readSse(res, (j) => j.candidates?.[0]?.content?.parts?.map(x => x.text || '').join('') || '', onToken);
  }

  if (p.type === 'anthropic') {
    const msgs = messages.filter(m => m.role !== 'system').map(m => {
      if (!m.image) return { role: m.role, content: m.content };
      const match = /^data:(.+?);base64,(.+)$/.exec(m.image);
      return { role: m.role, content: [
        ...(match ? [{ type: 'image', source: { type: 'base64', media_type: match[1], data: match[2] } }] : []),
        { type: 'text', text: m.content || 'Descreva esta imagem.' },
      ]};
    });
    const res = await fetch(`${base}/messages`, {
      method: 'POST', signal,
      headers: { 'Content-Type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' },
      body: JSON.stringify({ model, max_tokens: p.maxTokens || 2048, system: system.content, messages: msgs, stream: true }),
    });
    if (!res.ok) throw new Error(`Claude HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);
    return readSse(res, (j) => j.type === 'content_block_delta' ? (j.delta?.text || '') : '', onToken);
  }

  // Compatível com OpenAI (OpenAI, DeepSeek, Groq, Mistral, OpenRouter, Ollama…)
  const res = await fetch(`${base}/chat/completions`, {
    method: 'POST', signal,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
    body: JSON.stringify({ model, messages: openAiMessages(all), stream: true, temperature: p.temperature ?? 0.7 }),
  });
  if (!res.ok) throw new Error(`Provedor HTTP ${res.status}: ${(await res.text()).slice(0, 300)}`);
  return readSse(res, (j) => j.choices?.[0]?.delta?.content || '', onToken);
}

async function readSse(res, extract, onToken) {
  const reader = res.body.getReader();
  const decoder = new TextDecoder();
  let buf = '', full = '';
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    buf += decoder.decode(value, { stream: true });
    const lines = buf.split('\n'); buf = lines.pop();
    for (const line of lines) {
      const s = line.trim();
      if (!s.startsWith('data:')) continue;
      const data = s.slice(5).trim();
      if (data === '[DONE]') continue;
      try {
        const token = extract(JSON.parse(data));
        if (token) { full += token; onToken?.(token); }
      } catch { /* linha parcial */ }
    }
  }
  return full;
}

export async function chatOnce(p, prompt) {
  let out = '';
  await chatStream(p, [{ role: 'user', content: prompt }], t => { out += t; });
  return out;
}

/** Geração de imagem (apenas provedores compatíveis com OpenAI que expõem /images/generations). */
export async function generateImage(p, prompt, model) {
  if (p.type !== 'openai') throw new Error('Este provedor não usa o endpoint /images/generations. Configure um provedor compatível com OpenAI com modelo de imagem (ex.: OpenAI gpt-image-1 / dall-e-3).');
  const key = keyOf(p);
  const j = await fetchJson(`${trim(p.baseUrl)}/images/generations`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
    body: JSON.stringify({ model: model || 'gpt-image-1', prompt, n: 1, size: '1024x1024' }),
  }, 120000);
  const item = j.data?.[0];
  if (!item) throw new Error('Provedor não retornou imagem.');
  return item.b64_json ? `data:image/png;base64,${item.b64_json}` : item.url;
}
