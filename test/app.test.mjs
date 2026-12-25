import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.RAEL_DATA_DIR = fs.mkdtempSync(path.join(os.tmpdir(), 'rael-test-'));
process.env.RAEL_MASTER_KEY = 'chave-de-teste-nao-usar-em-producao';

const { createServer } = await import('../src/server.mjs');
const { encryptSecret, decryptSecret } = await import('../src/store.mjs');
const { generateSite, generateAndroid } = await import('../src/generators.mjs');
const { makeZip } = await import('../src/zip.mjs');
const { assertSafeUrl } = await import('../src/browser.mjs');

const server = createServer();
await new Promise(r => server.listen(0, r));
const base = `http://127.0.0.1:${server.address().port}`;
const api = async (p, opts = {}) => {
  const res = await fetch(base + p, { ...opts, headers: { 'Content-Type': 'application/json' } });
  return { status: res.status, body: await res.json().catch(() => null), res };
};
test.after(() => server.close());

test('health responde', async () => {
  const { status, body } = await api('/api/health');
  assert.equal(status, 200); assert.equal(body.ok, true);
});

test('criptografia AES-GCM ida e volta', () => {
  const enc = encryptSecret('sk-segredo-123');
  assert.ok(!enc.includes('sk-segredo'));
  assert.equal(decryptSecret(enc), 'sk-segredo-123');
});

test('CRUD de provedor sem vazar a chave', async () => {
  const created = await api('/api/providers', { method: 'POST', body: JSON.stringify({
    name: 'Teste', type: 'openai', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o-mini', apiKey: 'sk-nao-vazar', isDefault: true }) });
  assert.equal(created.status, 201);
  assert.equal(created.body.hasKey, true);
  assert.ok(!JSON.stringify(created.body).includes('sk-nao-vazar'));
  assert.ok(!('encryptedKey' in created.body));
  const list = await api('/api/providers');
  assert.ok(!JSON.stringify(list.body).includes('sk-nao-vazar'));
  const del = await api('/api/providers/' + created.body.id, { method: 'DELETE' });
  assert.equal(del.status, 200);
  assert.equal((await api('/api/providers')).body.length, 0);
});

test('chat sem provedor é honesto (não simula IA)', async () => {
  const res = await fetch(base + '/api/chat', { method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ messages: [{ role: 'user', content: 'oi' }] }) });
  const text = await res.text();
  assert.match(text, /Nenhum provedor de IA configurado/);
});

test('geração de site cria arquivos reais', async () => {
  const gen = generateSite('loja de acessórios para celular com catálogo e WhatsApp');
  assert.ok(gen.files['index.html'].includes('Catálogo'));
  assert.ok(gen.files['styles.css'].length > 100);
  const { status, body } = await api('/api/projects/generate', { method: 'POST',
    body: JSON.stringify({ kind: 'site', description: 'loja de acessórios para celular com catálogo e WhatsApp' }) });
  assert.equal(status, 201);
  assert.ok(body.files.includes('index.html'));
  const preview = await fetch(`${base}/preview/${body.id}/index.html`);
  assert.equal(preview.status, 200);
  assert.match(await preview.text(), /Catálogo/);
});

test('geração Android cria projeto Kotlin + workflow de APK', async () => {
  const gen = generateAndroid('app chamado Lista Fácil para tarefas');
  assert.ok(Object.keys(gen.files).some(f => f.endsWith('MainActivity.kt')));
  assert.match(gen.files['.github/workflows/android.yml'], /assembleDebug/);
  const { status, body } = await api('/api/projects/generate', { method: 'POST',
    body: JSON.stringify({ kind: 'android', description: 'app chamado Lista Fácil para tarefas' }) });
  assert.equal(status, 201);
  const zip = await fetch(`${base}/api/projects/${body.id}/download`);
  const buf = Buffer.from(await zip.arrayBuffer());
  assert.equal(buf.subarray(0, 2).toString(), 'PK');
});

test('zip válido e URLs perigosas bloqueadas', () => {
  const z = makeZip([{ name: 'a.txt', data: 'olá' }]);
  assert.equal(z.subarray(0, 2).toString(), 'PK');
  assert.throws(() => assertSafeUrl('file:///etc/passwd'));
  assert.throws(() => assertSafeUrl('javascript:alert(1)'));
  assert.equal(assertSafeUrl('https://example.com'), 'https://example.com/');
});
