import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';

process.env.RAEL_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'rael-test-'));
process.env.RAEL_MASTER_KEY = 'chave-de-teste-nao-usar-em-producao';
process.env.RAEL_ADMIN_TOKEN = 'token-admin-de-teste';
process.env.RAEL_ALLOW_LOCAL_PROVIDER = '1'; // permite provedor fake local nos testes
process.env.RAEL_FALLBACK_DELAY_MS = '0'; // sem espera entre tentativas nos testes

const { createServer } = await import('../src/server.mjs');
const { encryptSecret, decryptSecret } = await import('../src/store.mjs');
const { generateSite, generateAndroid } = await import('../src/generators.mjs');
const { makeZip } = await import('../src/zip.mjs');
const { assertSafeUrl } = await import('../src/browser.mjs');
const { pickFlashModel, friendlyError, fallbackChain } = await import('../src/providers.mjs');

const server = createServer();
await new Promise(r => server.listen(0, r));
const base = `http://127.0.0.1:${server.address().port}`;
const api = async (p, opts = {}) => {
  const res = await fetch(base + p, {
    ...opts,
    headers: { 'Content-Type': 'application/json', Authorization: 'Bearer token-admin-de-teste', ...(opts.headers || {}) },
  });
  return { status: res.status, body: await res.json().catch(() => null), res };
};
/** Chamada SEM token de admin — como o celular do usuário no modo BYOK. */
const apiPublic = async (p, opts = {}) => {
  const res = await fetch(base + p, { ...opts, headers: { 'Content-Type': 'application/json' } });
  return { status: res.status, body: await res.json().catch(() => null), res };
};
test.after(() => server.close());

/* ---------- Provedores fake locais (sem chave real) ---------- */
// Modelos que o fake deve recusar: Map modelo -> status HTTP (503, 429…)
const geminiBusy = new Map();
function fakeGemini() {
  const srv = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const json = (status, obj) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };
    if (url.searchParams.get('key') !== 'chave-fake-gemini') {
      return json(400, { error: { message: 'API key not valid. Please pass a valid API key.' } });
    }
    if (url.pathname === '/v1beta/models') {
      return json(200, { models: [
        { name: 'models/gemini-3.8-flash', supportedGenerationMethods: ['generateContent'] },
        { name: 'models/gemini-3.6-flash', supportedGenerationMethods: ['generateContent'] },
        { name: 'models/gemini-3.5-flash-lite', supportedGenerationMethods: ['generateContent'] },
        { name: 'models/gemini-3.1-flash-lite', supportedGenerationMethods: ['generateContent'] },
        { name: 'models/gemini-2.5-flash-lite', supportedGenerationMethods: ['generateContent'] },
        { name: 'models/gemini-embedding-1', supportedGenerationMethods: ['embedContent'] },
      ] });
    }
    const m = url.pathname.match(/^\/v1beta\/models\/(.+):streamGenerateContent$/);
    if (m) {
      const model = decodeURIComponent(m[1]);
      if (model === 'gemini-2.0-flash') {
        return json(404, { error: { message: `models/${model} is not found for API version v1beta` } });
      }
      if (geminiBusy.has(model)) {
        const status = geminiBusy.get(model);
        return json(status, { error: { message: status === 429 ? 'Resource has been exhausted (quota).' : 'The model is overloaded. Please try again later.' } });
      }
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.write(`data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: 'Olá, Israel! ' }] } }] })}\n\n`);
      res.write(`data: ${JSON.stringify({ candidates: [{ content: { parts: [{ text: `Respondendo com ${model}.` }] } }] })}\n\n`);
      return res.end();
    }
    return json(404, { error: { message: 'not found' } });
  });
  return srv;
}
function fakeOpenAi() {
  const srv = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://localhost');
    const json = (status, obj) => { res.writeHead(status, { 'Content-Type': 'application/json' }); res.end(JSON.stringify(obj)); };
    if (req.headers.authorization !== 'Bearer chave-fake-openai') {
      return json(401, { error: { message: 'Incorrect API key provided' } });
    }
    if (url.pathname === '/v1/models') return json(200, { data: [{ id: 'modelo-fake-1' }] });
    if (url.pathname === '/v1/chat/completions') {
      res.writeHead(200, { 'Content-Type': 'text/event-stream' });
      res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: 'Resposta fake compatível.' } }] })}\n\n`);
      res.write('data: [DONE]\n\n');
      return res.end();
    }
    return json(404, { error: { message: 'not found' } });
  });
  return srv;
}
const geminiSrv = fakeGemini();
const openAiSrv = fakeOpenAi();
await new Promise(r => geminiSrv.listen(0, r));
await new Promise(r => openAiSrv.listen(0, r));
test.after(() => { geminiSrv.close(); openAiSrv.close(); });

const byokGemini = (model = 'gemini-3.8-flash', apiKey = 'chave-fake-gemini') => ({
  presetId: 'gemini', name: 'Google Gemini', type: 'gemini',
  baseUrl: `http://127.0.0.1:${geminiSrv.address().port}/v1beta`, model, apiKey,
});
const byokOpenAi = () => ({
  presetId: 'custom', name: 'Fake', type: 'openai',
  baseUrl: `http://127.0.0.1:${openAiSrv.address().port}/v1`, model: 'modelo-fake-1', apiKey: 'chave-fake-openai',
});

async function chatPublic(payload) {
  const res = await fetch(base + '/api/chat', {
    method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(payload),
  });
  return { status: res.status, text: await res.text() };
}

/* ---------- Testes ---------- */

test('health responde v0.2.1 com BYOK', async () => {
  const { status, body } = await apiPublic('/api/health');
  assert.equal(status, 200);
  assert.equal(body.ok, true);
  assert.equal(body.version, '0.2.1');
  assert.equal(body.byok, true);
});

test('criptografia AES-GCM ida e volta', () => {
  const enc = encryptSecret('sk-segredo-123');
  assert.ok(!enc.includes('sk-segredo'));
  assert.equal(decryptSecret(enc), 'sk-segredo-123');
});

test('área avançada exige token; BYOK não', async () => {
  const semToken = await apiPublic('/api/providers');
  assert.equal(semToken.status, 401);
  assert.match(semToken.body.error, /Chave de IA/);
});

test('CRUD de provedor do servidor sem vazar a chave', async () => {
  const created = await api('/api/providers', { method: 'POST', body: JSON.stringify({
    name: 'Teste', type: 'openai', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini', apiKey: 'sk-nao-vazar', isDefault: true }) });
  assert.equal(created.status, 201);
  assert.equal(created.body.hasKey, true);
  assert.ok(!JSON.stringify(created.body).includes('sk-nao-vazar'));
  assert.ok(!('encryptedKey' in created.body));
  const del = await api('/api/providers/' + created.body.id, { method: 'DELETE' });
  assert.equal(del.status, 200);
  assert.equal((await api('/api/providers')).body.length, 0);
});

test('chat sem chave mostra erro visível e acionável (não simula IA)', async () => {
  const { text } = await chatPublic({ messages: [{ role: 'user', content: 'oi' }] });
  assert.match(text, /event: error/);
  assert.match(text, /Falta a chave de IA/);
  assert.match(text, /Chave de IA/);
});

test('teste BYOK Gemini sem token valida a chave e o modelo', async () => {
  const { status, body } = await apiPublic('/api/byok/test', {
    method: 'POST', body: JSON.stringify({ byok: byokGemini() }),
  });
  assert.equal(status, 200);
  assert.equal(body.ok, true);
  assert.equal(body.modelAvailable, true);
  assert.ok(body.models.includes('gemini-3.8-flash'));
});

test('teste BYOK com modelo antigo sugere Flash disponível', async () => {
  const { status, body } = await apiPublic('/api/byok/test', {
    method: 'POST', body: JSON.stringify({ byok: byokGemini('gemini-2.0-flash') }),
  });
  assert.equal(status, 200);
  assert.equal(body.modelAvailable, false);
  assert.equal(body.suggestedModel, 'gemini-3.8-flash');
  assert.match(body.note, /troquei para gemini-3\.8-flash/);
});

test('teste BYOK com chave inválida dá erro compreensível', async () => {
  const { status, body } = await apiPublic('/api/byok/test', {
    method: 'POST', body: JSON.stringify({ byok: byokGemini('gemini-3.8-flash', 'chave-errada') }),
  });
  assert.equal(status, 400);
  assert.match(body.error, /não foi aceita/);
});

test('chat BYOK Gemini sem token conversa de verdade (streaming)', async () => {
  const { text } = await chatPublic({
    messages: [{ role: 'user', content: 'oi' }],
    byok: byokGemini(),
  });
  assert.match(text, /Olá, Israel!/);
  assert.match(text, /event: done/);
  assert.match(text, /gemini-3\.8-flash/);
});

test('chat BYOK com modelo antigo troca sozinho para Flash e avisa', async () => {
  const { text } = await chatPublic({
    messages: [{ role: 'user', content: 'oi' }],
    byok: byokGemini('gemini-2.0-flash'),
  });
  assert.match(text, /não está disponível na sua chave\. Tentando com gemini-3\.8-flash/);
  assert.match(text, /Olá, Israel!/);
  assert.match(text, /"fellBackFrom":"gemini-2\.0-flash"/);
  assert.match(text, /"modelUsed":"gemini-3\.8-flash"/);
});

test('fallbackChain monta a cadeia Gemini sem repetir o escolhido', () => {
  assert.deepEqual(
    fallbackChain({ type: 'gemini', model: 'gemini-3.8-flash' }),
    ['gemini-3.8-flash', 'gemini-3.6-flash', 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-2.5-flash-lite'],
  );
  assert.equal(fallbackChain({ type: 'gemini', model: 'gemini-3.5-flash-lite' })[0], 'gemini-3.5-flash-lite');
  assert.ok(!fallbackChain({ type: 'gemini', model: 'gemini-3.5-flash-lite' }).slice(1).includes('gemini-3.5-flash-lite'));
});

test('chat: modelo 503 sobrecarregado cai para o próximo e avisa', async () => {
  geminiBusy.set('gemini-3.8-flash', 503);
  try {
    const { text } = await chatPublic({
      messages: [{ role: 'user', content: 'Oi' }],
      byok: byokGemini('gemini-3.8-flash'),
    });
    assert.match(text, /sobrecarregado agora\. Tentando com gemini-3\.6-flash/);
    assert.match(text, /Olá, Israel!/);
    assert.match(text, /Respondendo com gemini-3\.6-flash\./);
    assert.match(text, /"fellBackFrom":"gemini-3\.8-flash"/);
    assert.match(text, /"modelUsed":"gemini-3\.6-flash"/);
    assert.match(text, /"fallbackReason":"busy"/);
    assert.doesNotMatch(text, /event: error/);
  } finally { geminiBusy.clear(); }
});

test('chat: 429 (limite gratuito) também cai para o próximo modelo', async () => {
  geminiBusy.set('gemini-3.8-flash', 429);
  geminiBusy.set('gemini-3.6-flash', 503);
  try {
    const { text } = await chatPublic({
      messages: [{ role: 'user', content: 'Oi' }],
      byok: byokGemini('gemini-3.8-flash'),
    });
    assert.match(text, /Respondendo com gemini-3\.5-flash-lite\./);
    assert.match(text, /"modelUsed":"gemini-3\.5-flash-lite"/);
    assert.doesNotMatch(text, /event: error/);
  } finally { geminiBusy.clear(); }
});

test('chat: todos os modelos 503 gera erro amigável com tentar de novo', async () => {
  for (const m of ['gemini-3.8-flash', 'gemini-3.6-flash', 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-2.5-flash-lite']) {
    geminiBusy.set(m, 503);
  }
  try {
    const { text } = await chatPublic({
      messages: [{ role: 'user', content: 'Oi' }],
      byok: byokGemini('gemini-3.8-flash'),
    });
    assert.match(text, /event: error/);
    assert.match(text, /sobrecarregados neste momento — tentei 5 modelos/);
    assert.match(text, /Tentar de novo/);
    assert.match(text, /"code":"all_models_busy"/);
  } finally { geminiBusy.clear(); }
});

test('teste de chave: modelo 503 troca sozinho e devolve o que respondeu', async () => {
  geminiBusy.set('gemini-3.8-flash', 503);
  try {
    const { status, body } = await apiPublic('/api/byok/test', {
      method: 'POST', body: JSON.stringify({ byok: byokGemini('gemini-3.8-flash') }),
    });
    assert.equal(status, 200);
    assert.equal(body.ok, true);
    assert.equal(body.suggestedModel, 'gemini-3.6-flash');
    assert.match(body.note, /sobrecarregado.*troquei para gemini-3\.6-flash/);
  } finally { geminiBusy.clear(); }
});

test('teste de chave: todos ocupados salva mesmo assim e avisa', async () => {
  for (const m of ['gemini-3.8-flash', 'gemini-3.6-flash', 'gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-2.5-flash-lite']) {
    geminiBusy.set(m, 503);
  }
  try {
    const { status, body } = await apiPublic('/api/byok/test', {
      method: 'POST', body: JSON.stringify({ byok: byokGemini('gemini-3.8-flash') }),
    });
    assert.equal(status, 200);
    assert.equal(body.ok, true);
    assert.equal(body.busy, true);
    assert.match(body.note, /Chave válida e salva/);
  } finally { geminiBusy.clear(); }
});

test('chat BYOK compatível OpenAI sem token', async () => {
  const { text } = await chatPublic({
    messages: [{ role: 'user', content: 'oi' }],
    byok: byokOpenAi(),
  });
  assert.match(text, /Resposta fake compatível\./);
  assert.match(text, /event: done/);
});

test('chave BYOK nunca é gravada no servidor', async () => {
  await chatPublic({ messages: [{ role: 'user', content: 'oi' }], byok: byokGemini() });
  const dbFile = path.join(process.env.RAEL_DATA_DIR, 'db.json');
  const content = fs.existsSync(dbFile) ? fs.readFileSync(dbFile, 'utf8') : '';
  assert.ok(!content.includes('chave-fake-gemini'), 'chave BYOK vazou para o banco do servidor');
});

test('pickFlashModel e erros amigáveis', () => {
  assert.equal(pickFlashModel(['models/gemini-2.5-flash-lite', 'models/gemini-3.8-flash']), 'gemini-3.8-flash');
  assert.equal(pickFlashModel(['outro-modelo']), null);
  assert.match(friendlyError(429, 'quota exceeded', 'Google Gemini').message, /Limite do plano gratuito/);
  assert.match(friendlyError(401, 'invalid api key', 'Google Gemini').message, /não foi aceita/);
});

test('geração de site sem token cria arquivos reais e preview', async () => {
  const gen = generateSite('loja de acessórios para celular com catálogo e WhatsApp');
  assert.ok(gen.files['index.html'].includes('Catálogo'));
  const { status, body } = await apiPublic('/api/projects/generate', {
    method: 'POST',
    body: JSON.stringify({ kind: 'site', description: 'loja de acessórios para celular com catálogo e WhatsApp' }),
  });
  assert.equal(status, 201);
  assert.ok(body.files.includes('index.html'));
  const preview = await fetch(`${base}/preview/${body.id}/index.html`);
  assert.equal(preview.status, 200);
  assert.match(await preview.text(), /Catálogo/);
  const download = await fetch(`${base}/api/projects/${body.id}/download`);
  assert.equal(download.status, 200);
  assert.equal(Buffer.from(await download.arrayBuffer()).subarray(0, 2).toString(), 'PK');
});

test('geração Android sem token cria projeto Kotlin + workflow de APK', async () => {
  const gen = generateAndroid('app chamado Lista Fácil para tarefas');
  assert.ok(Object.keys(gen.files).some(f => f.endsWith('MainActivity.kt')));
  assert.match(gen.files['.github/workflows/android.yml'], /assembleDebug/);
  const { status, body } = await apiPublic('/api/projects/generate', {
    method: 'POST',
    body: JSON.stringify({ kind: 'android', description: 'app chamado Lista Fácil para tarefas' }),
  });
  assert.equal(status, 201);
  const zip = await fetch(`${base}/api/projects/${body.id}/download`);
  const buf = Buffer.from(await zip.arrayBuffer());
  assert.equal(buf.subarray(0, 2).toString(), 'PK');
});

test('imagem com Gemini avisa a limitação em vez de simular', async () => {
  const { status, body } = await apiPublic('/api/images/generate', {
    method: 'POST',
    body: JSON.stringify({ prompt: 'um gato', byok: byokGemini() }),
  });
  assert.equal(status, 400);
  assert.match(body.error, /analisar imagens no chat/);
});

test('zip válido e URLs perigosas bloqueadas', () => {
  const z = makeZip([{ name: 'a.txt', data: 'olá' }]);
  assert.equal(z.subarray(0, 2).toString(), 'PK');
  assert.throws(() => assertSafeUrl('file:///etc/passwd'));
  assert.throws(() => assertSafeUrl('javascript:alert(1)'));
  assert.equal(assertSafeUrl('https://example.com'), 'https://example.com/');
});

test('interface servida sem cache', async () => {
  const res = await fetch(base + '/');
  assert.equal(res.status, 200);
  assert.match(res.headers.get('cache-control') || '', /no-cache/);
  const html = await res.text();
  assert.match(html, /Chave de IA/);
  assert.match(html, /placeholder=\"Mensagem…\"/);
});
