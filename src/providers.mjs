import { decryptSecret } from './store.mjs';

/**
 * Provedores de IA da RAEL.AI.
 *
 * Dois modos:
 *  - BYOK (principal): a chave fica no navegador do usuário e chega junto de
 *    cada pedido (`apiKey` em memória). O servidor usa na hora e NÃO grava.
 *  - Servidor (avançado): provedor salvo com chave criptografada (`encryptedKey`),
 *    protegido pelo RAEL_ADMIN_TOKEN.
 */

export const GEMINI_FREE_MODELS = [
  'gemini-3.8-flash',
  'gemini-4-hydrogen',
  'gemini-3.6-flash',
  'gemini-3.5-flash-lite',
  'gemini-3.1-flash-lite',
  'gemini-2.5-flash-lite',
];

export const PRESETS = [
  { id: 'gemini', name: 'Google Gemini', badge: 'Grátis', type: 'gemini', baseUrl: 'https://generativelanguage.googleapis.com/v1beta', defaultModel: 'gemini-3.8-flash', models: GEMINI_FREE_MODELS, docs: 'https://aistudio.google.com/apikey', hint: 'Chave gratuita no Google AI Studio, sem cartão.' },
  { id: 'groq', name: 'Groq', badge: 'Grátis', type: 'openai', baseUrl: 'https://api.groq.com/openai/v1', defaultModel: 'llama-3.3-70b-versatile', models: ['llama-3.3-70b-versatile', 'llama-3.1-8b-instant'], docs: 'https://console.groq.com/keys', hint: 'Chave gratuita no console da Groq.' },
  { id: 'openrouter', name: 'OpenRouter', badge: '', type: 'openai', baseUrl: 'https://openrouter.ai/api/v1', defaultModel: 'openai/gpt-4o-mini', models: [], docs: 'https://openrouter.ai/keys', hint: 'Vários modelos com uma chave só.' },
  { id: 'openai', name: 'OpenAI', badge: '', type: 'openai', baseUrl: 'https://api.openai.com/v1', defaultModel: 'gpt-4o-mini', models: ['gpt-4o-mini', 'gpt-4o'], docs: 'https://platform.openai.com/api-keys', hint: 'ChatGPT via API (pago por uso).' },
  { id: 'anthropic', name: 'Anthropic Claude', badge: '', type: 'anthropic', baseUrl: 'https://api.anthropic.com/v1', defaultModel: 'claude-3-5-sonnet-latest', models: [], docs: 'https://console.anthropic.com/settings/keys', hint: 'Claude via API (pago por uso).' },
  { id: 'deepseek', name: 'DeepSeek', badge: '', type: 'openai', baseUrl: 'https://api.deepseek.com/v1', defaultModel: 'deepseek-chat', models: ['deepseek-chat'], docs: 'https://platform.deepseek.com/api_keys', hint: 'DeepSeek via API.' },
  { id: 'mistral', name: 'Mistral', badge: '', type: 'openai', baseUrl: 'https://api.mistral.ai/v1', defaultModel: 'mistral-small-latest', models: ['mistral-small-latest'], docs: 'https://console.mistral.ai/api-keys', hint: 'Mistral via API.' },
  { id: 'ollama', name: 'Ollama (local)', badge: '', type: 'openai', baseUrl: 'http://localhost:11434/v1', defaultModel: 'llama3.1', models: ['llama3.1'], docs: 'https://github.com/ollama/ollama/blob/main/docs/openai.md', hint: 'Modelo rodando no seu computador (só com servidor local).' },
  { id: 'custom', name: 'Outro (compatível OpenAI)', badge: '', type: 'openai', baseUrl: '', defaultModel: '', models: [], docs: '', hint: 'Informe a URL da API e o modelo.' },
];

const trim = (u) => String(u || '').replace(/\/+$/, '');

export class ProviderError extends Error {
  constructor(message, { status = 0, code = 'provider_error' } = {}) {
    super(message);
    this.status = status;
    this.code = code;
  }
}

/** Traduz erros do provedor para pt-BR simples e acionável. */
export function friendlyError(status, raw, providerName = 'provedor') {
  const text = String(raw || '');
  const low = text.toLowerCase();
  if (/api key not valid|api_key_invalid|invalid api key|invalid_api_key|incorrect api key|authentication|unauthorized/.test(low) || status === 401) {
    return new ProviderError(`A chave do ${providerName} não foi aceita. Confira se copiou a chave inteira, sem espaços, e tente de novo.`, { status, code: 'invalid_key' });
  }
  if (status === 403) {
    return new ProviderError(`O ${providerName} recusou o acesso (403). A chave pode estar sem permissão para este modelo ou o projeto precisa de verificação. Detalhe: ${text.slice(0, 200)}`, { status, code: 'forbidden' });
  }
  if (status === 404 || /model.*(not found|not supported|does not exist|invalid)|not found.*model|unsupported model/.test(low)) {
    return new ProviderError(`O modelo escolhido não está disponível na sua chave do ${providerName}. Escolha um modelo Flash na tela “Chave de IA”.`, { status: status || 404, code: 'model_unavailable' });
  }
  if (status === 429 || /quota|rate limit|resource_exhausted|too many requests/.test(low)) {
    return new ProviderError(`Limite do plano gratuito do ${providerName} atingido por agora. Espere alguns minutos e tente de novo.`, { status: status || 429, code: 'rate_limit' });
  }
  if (status >= 500) {
    return new ProviderError(`O ${providerName} está com problema no momento (erro ${status}). Tente de novo em instantes.`, { status, code: 'provider_down' });
  }
  return new ProviderError(`O ${providerName} respondeu com erro${status ? ` ${status}` : ''}: ${text.slice(0, 250)}`, { status });
}

function upstreamMessage(text) {
  try {
    const j = JSON.parse(text);
    return j?.error?.message || (typeof j?.error === 'string' ? j.error : '') || text;
  } catch { return text; }
}

async function fetchJson(url, opts = {}, timeoutMs = 30000, providerName) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...opts, signal: ctrl.signal });
    const text = await res.text();
    if (!res.ok) throw friendlyError(res.status, upstreamMessage(text), providerName);
    try { return JSON.parse(text); } catch { return { raw: text.slice(0, 500) }; }
  } catch (e) {
    if (e instanceof ProviderError) throw e;
    if (e.name === 'AbortError') throw new ProviderError(`O ${providerName || 'provedor'} demorou demais para responder. Tente de novo.`, { code: 'timeout' });
    throw new ProviderError(`Não consegui falar com o ${providerName || 'provedor'} (${e.message}). Confira a URL da API e tente de novo.`, { code: 'network' });
  } finally { clearTimeout(t); }
}

function keyOf(p) {
  if (p.apiKey) return String(p.apiKey).trim(); // BYOK: usado na hora, nunca gravado
  if (!p.encryptedKey) throw new ProviderError('Falta a chave de IA. Abra a tela “Chave de IA”, cole sua chave gratuita do Gemini e toque em “Salvar e testar”.', { code: 'no_key' });
  return decryptSecret(p.encryptedKey);
}

/** Escolhe um modelo Flash disponível na lista do provedor. */
export function pickFlashModel(models) {
  const list = (models || []).map(m => String(m).replace(/^models\//, ''));
  for (const wanted of GEMINI_FREE_MODELS) if (list.includes(wanted)) return wanted;
  const flash = list.find(m => /flash/i.test(m) && !/image|tts|live|embedding|audio/i.test(m));
  if (flash) return flash;
  return list.find(m => /gemini/i.test(m) && !/image|tts|live|embedding|audio/i.test(m)) || null;
}

export async function listModels(p) {
  const key = keyOf(p), base = trim(p.baseUrl);
  if (!base) throw new ProviderError('URL da API não configurada.', { code: 'no_base_url' });
  if (p.type === 'gemini') {
    const j = await fetchJson(`${base}/models?key=${encodeURIComponent(key)}`, {}, 30000, p.name || 'Google Gemini');
    return (j.models || [])
      .filter(m => !m.supportedGenerationMethods || m.supportedGenerationMethods.includes('generateContent'))
      .map(m => String(m.name || '').replace(/^models\//, ''))
      .filter(Boolean);
  }
  if (p.type === 'anthropic') {
    const j = await fetchJson(`${base}/models`, { headers: { 'x-api-key': key, 'anthropic-version': '2023-06-01' } }, 30000, p.name || 'Anthropic Claude');
    return (j.data || []).map(m => m.id);
  }
  const j = await fetchJson(`${base}/models`, { headers: { Authorization: `Bearer ${key}` } }, 30000, p.name || 'provedor');
  return (j.data || []).map(m => m.id);
}

/**
 * Teste real de conexão: valida a chave listando os modelos e confere se o
 * modelo escolhido existe para essa chave. Se não existir, sugere um Flash
 * disponível (a interface troca automaticamente e avisa).
 */
export async function testProvider(p) {
  const models = await listModels(p);
  const wanted = String(p.model || '').replace(/^models\//, '');
  const available = !wanted || models.includes(wanted);
  const suggested = available ? wanted : (pickFlashModel(models) || models[0] || wanted);
  return {
    ok: true,
    models: models.slice(0, 60),
    model: wanted,
    modelAvailable: available,
    suggestedModel: suggested,
    note: available
      ? `Chave válida. Modelo ${wanted} pronto para conversar.`
      : `Chave válida, mas o modelo ${wanted} não está disponível nela. Troquei para ${suggested}.`,
  };
}

/**
 * Valida um provedor BYOK vindo do navegador. A chave é usada só neste pedido.
 * Proteção anti-SSRF: só hosts conhecidos dos presets ou HTTPS público;
 * localhost apenas com RAEL_ALLOW_LOCAL_PROVIDER=1 (desenvolvimento/testes).
 */
export function validateByok(byok) {
  if (!byok || !String(byok.apiKey || '').trim()) {
    throw new ProviderError('Falta a chave de IA. Abra a tela “Chave de IA”, cole sua chave gratuita do Gemini e toque em “Salvar e testar”.', { code: 'no_key' });
  }
  const preset = PRESETS.find(x => x.id === byok.presetId);
  const type = ['openai', 'gemini', 'anthropic'].includes(byok.type) ? byok.type : (preset?.type || 'openai');
  const baseUrl = trim(byok.baseUrl || preset?.baseUrl || '');
  const model = String(byok.model || preset?.defaultModel || '').trim();
  if (!baseUrl) throw new ProviderError('Informe a URL da API do provedor.', { code: 'no_base_url' });
  if (!model) throw new ProviderError('Escolha um modelo na tela “Chave de IA”.', { code: 'no_model' });
  let url;
  try { url = new URL(baseUrl); } catch { throw new ProviderError('A URL da API parece inválida. Confira e tente de novo.', { code: 'bad_url' }); }
  const host = url.hostname.toLowerCase();
  const isLocal = host === 'localhost' || host === '127.0.0.1' || host === '::1';
  const knownHosts = new Set(PRESETS.map(x => { try { return new URL(x.baseUrl).hostname; } catch { return ''; } }));
  const privateHost = /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.|169\.254\.|0\.)/.test(host) || host.endsWith('.local') || host === 'metadata.google.internal';
  if (isLocal) {
    if (process.env.RAEL_ALLOW_LOCAL_PROVIDER !== '1') {
      throw new ProviderError('Provedor local (localhost) só funciona com o servidor rodando no seu computador.', { code: 'local_not_allowed' });
    }
  } else if (privateHost || url.protocol !== 'https:') {
    throw new ProviderError('Por segurança, a URL da API precisa ser HTTPS pública (ex.: a oficial do Gemini).', { code: 'bad_url' });
  } else if (!knownHosts.has(host) && type !== 'openai') {
    throw new ProviderError('URL da API não reconhecida para este provedor. Use a URL oficial.', { code: 'bad_url' });
  }
  return {
    id: 'byok',
    name: String(byok.name || preset?.name || 'Minha IA').slice(0, 60),
    type, baseUrl, model,
    apiKey: String(byok.apiKey).trim(),
    temperature: byok.temperature, maxTokens: byok.maxTokens,
  };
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

const SYSTEM = 'Você é a RAEL.AI, assistente em português brasileiro. Seja útil, direto e honesto sobre limitações. Responda em pt-BR.';

/**
 * Chat com streaming. onToken(textoParcial) conforme chega.
 * Retorna o texto completo. Erros vêm traduzidos (ProviderError).
 */
export async function chatStream(p, messages, onToken, { signal } = {}) {
  const key = keyOf(p), base = trim(p.baseUrl), model = String(p.model || '').replace(/^models\//, '');
  if (!base || !model) throw new ProviderError('Escolha o provedor e o modelo na tela “Chave de IA”.', { code: 'no_model' });
  const name = p.name || 'provedor';
  let res;
  try {
    if (p.type === 'gemini') {
      const contents = messages.filter(m => m.role !== 'system').map(m => {
        const parts = [{ text: m.content || '' }];
        if (m.image) {
          const match = /^data:(.+?);base64,(.+)$/.exec(m.image);
          if (match) parts.push({ inlineData: { mimeType: match[1], data: match[2] } });
        }
        return { role: m.role === 'assistant' ? 'model' : 'user', parts };
      });
      res = await fetch(`${base}/models/${encodeURIComponent(model)}:streamGenerateContent?alt=sse&key=${encodeURIComponent(key)}`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, signal,
        body: JSON.stringify({ contents, systemInstruction: { parts: [{ text: SYSTEM }] } }),
      });
      if (!res.ok) throw friendlyError(res.status, upstreamMessage(await res.text()), name);
      return await readSse(res, (j) => j.candidates?.[0]?.content?.parts?.map(x => x.text || '').join('') || '', onToken);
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
      res = await fetch(`${base}/messages`, {
        method: 'POST', signal,
        headers: { 'Content-Type': 'application/json', 'x-api-key': key, 'anthropic-version': '2023-06-01' },
        body: JSON.stringify({ model, max_tokens: p.maxTokens || 2048, system: SYSTEM, messages: msgs, stream: true }),
      });
      if (!res.ok) throw friendlyError(res.status, upstreamMessage(await res.text()), name);
      return await readSse(res, (j) => j.type === 'content_block_delta' ? (j.delta?.text || '') : '', onToken);
    }

    res = await fetch(`${base}/chat/completions`, {
      method: 'POST', signal,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
      body: JSON.stringify({ model, messages: openAiMessages([{ role: 'system', content: SYSTEM }, ...messages]), stream: true, temperature: p.temperature ?? 0.7 }),
    });
    if (!res.ok) throw friendlyError(res.status, upstreamMessage(await res.text()), name);
    return await readSse(res, (j) => j.choices?.[0]?.delta?.content || '', onToken);
  } catch (e) {
    if (e instanceof ProviderError || e.name === 'AbortError') throw e;
    throw new ProviderError(`Não consegui falar com o ${name} (${e.message}). Tente de novo em instantes.`, { code: 'network' });
  }
}

/**
 * Chat com troca automática de modelo: se o modelo escolhido não existir para
 * a chave (ex.: modelo antigo), lista os modelos, escolhe um Flash disponível
 * e tenta de novo uma vez, avisando qual modelo foi usado.
 */
export async function chatWithFallback(p, messages, onToken, { signal, onStatus } = {}) {
  let emitted = false;
  const track = (t) => { emitted = true; onToken?.(t); };
  try {
    const text = await chatStream(p, messages, track, { signal });
    if (!text.trim()) throw new ProviderError('A IA respondeu vazio. Tente reformular a pergunta.', { code: 'empty' });
    return { text, modelUsed: p.model, fellBackFrom: null };
  } catch (e) {
    const modelProblem = e.code === 'model_unavailable' || e.status === 404;
    if (!modelProblem || emitted || signal?.aborted) throw e;
    let models = [];
    try { models = await listModels(p); } catch { throw e; }
    const candidate = pickFlashModel(models.filter(m => m !== p.model)) || models.find(m => m !== p.model);
    if (!candidate) throw e;
    onStatus?.(`O modelo ${p.model} não está disponível na sua chave. Tentando com ${candidate}…`);
    const text = await chatStream({ ...p, model: candidate }, messages, onToken, { signal });
    if (!text.trim()) throw new ProviderError('A IA respondeu vazio. Tente reformular a pergunta.', { code: 'empty' });
    return { text, modelUsed: candidate, fellBackFrom: p.model };
  }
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
  const r = await chatWithFallback(p, [{ role: 'user', content: prompt }], t => { out += t; });
  return r.text || out;
}

/** Geração de imagem (provedores compatíveis com OpenAI com /images/generations). */
export async function generateImage(p, prompt, model) {
  if (p.type !== 'openai') {
    throw new ProviderError('Com a chave do Gemini gratuito dá para analisar imagens no chat (anexe com o botão +), mas gerar imagem precisa de um provedor compatível com OpenAI com modelo de imagem.', { code: 'image_unsupported' });
  }
  const key = keyOf(p);
  const j = await fetchJson(`${trim(p.baseUrl)}/images/generations`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${key}` },
    body: JSON.stringify({ model: model || 'gpt-image-1', prompt, n: 1, size: '1024x1024' }),
  }, 120000, p.name || 'provedor');
  const item = j.data?.[0];
  if (!item) throw new ProviderError('O provedor não retornou imagem. Tente outra descrição.', { code: 'empty' });
  return item.b64_json ? `data:image/png;base64,${item.b64_json}` : item.url;
}
