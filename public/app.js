const $ = (s) => document.querySelector(s);
const token = () => localStorage.getItem('rael-token') || '';
async function api(path, opts = {}) {
  const res = await fetch(path, { ...opts, headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token()}`, ...(opts.headers || {}) } });
  if (opts.raw) { if (!res.ok) throw new Error((await res.json().catch(() => ({}))).error || res.status); return res; }
  const j = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(j.error || `HTTP ${res.status}`);
  return j;
}
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));

// Tema + abas
if (localStorage.getItem('rael-theme') === 'dark') document.body.classList.add('dark');
$('#themeBtn').onclick = () => { document.body.classList.toggle('dark'); localStorage.setItem('rael-theme', document.body.classList.contains('dark') ? 'dark' : 'light'); };
document.querySelectorAll('#tabs button').forEach(b => b.onclick = () => {
  document.querySelectorAll('#tabs button').forEach(x => x.classList.toggle('active', x === b));
  document.querySelectorAll('.tab').forEach(t => t.classList.toggle('active', t.id === 'tab-' + b.dataset.tab));
});

// ---------- Chat ----------
let conversationId = null, history = [], attachment = null, chatCtrl = null;
function addMsg(role, text, image) {
  const d = document.createElement('div');
  d.className = 'msg ' + role; d.textContent = text;
  if (image) { const img = document.createElement('img'); img.src = image; d.appendChild(img); }
  $('#messages').appendChild(d); $('#messages').scrollTop = 1e9;
  return d;
}
async function loadConversations() {
  const list = await api('/api/conversations').catch(() => []);
  $('#convList').innerHTML = list.map(c => `<button data-id="${c.id}">${esc(c.title)}</button>`).join('');
  document.querySelectorAll('#convList button').forEach(b => b.onclick = async () => {
    const c = await api('/api/conversations/' + b.dataset.id);
    conversationId = c.id; history = c.messages; $('#messages').innerHTML = '';
    c.messages.forEach(m => addMsg(m.role, m.content));
  });
}
$('#newChat').onclick = async () => {
  const c = await api('/api/conversations', { method: 'POST' });
  conversationId = c.id; history = []; $('#messages').innerHTML = '';
  addMsg('assistant', 'Nova conversa. O que vamos fazer?'); loadConversations();
};
$('#fileInput').onchange = (e) => {
  const f = e.target.files[0]; if (!f) return;
  const reader = new FileReader();
  reader.onload = () => {
    if (f.type.startsWith('image/')) attachment = { image: reader.result };
    else attachment = { text: `\n\n[Arquivo ${f.name}]\n${String(reader.result).slice(0, 8000)}` };
    $('#attachPreview').innerHTML = f.type.startsWith('image/')
      ? `<img src="${reader.result}" style="max-width:140px;border-radius:10px"> ${esc(f.name)}`
      : `📄 ${esc(f.name)} anexado`;
  };
  f.type.startsWith('image/') ? reader.readAsDataURL(f) : reader.readAsText(f);
};
$('#stopChat').onclick = () => chatCtrl?.abort();
$('#chatForm').onsubmit = async (e) => {
  e.preventDefault();
  const text = $('#chatInput').value.trim();
  if (!text && !attachment) return;
  if (!conversationId) await $('#newChat').onclick();
  const userMsg = { role: 'user', content: text + (attachment?.text || ''), image: attachment?.image };
  addMsg('user', text || '(imagem)', attachment?.image);
  history.push(userMsg); $('#chatInput').value = ''; attachment = null; $('#attachPreview').innerHTML = '';
  const bubble = addMsg('assistant', '…');
  $('#chatStatus').textContent = 'A IA está trabalhando… você pode parar com ⏹.';
  $('#stopChat').hidden = false; chatCtrl = new AbortController();
  try {
    const res = await fetch('/api/chat', { method: 'POST', signal: chatCtrl.signal,
      headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token()}` },
      body: JSON.stringify({ conversationId, messages: history }) });
    const reader = res.body.getReader(); const dec = new TextDecoder();
    let buf = '', full = '', event = '';
    for (;;) {
      const { done, value } = await reader.read(); if (done) break;
      buf += dec.decode(value, { stream: true });
      const lines = buf.split('\n'); buf = lines.pop();
      for (const line of lines) {
        if (line.startsWith('event:')) event = line.slice(6).trim();
        if (line.startsWith('data:')) {
          const data = JSON.parse(line.slice(5));
          if (event === 'token') { full += data.text; bubble.textContent = full; }
          if (event === 'status') $('#chatStatus').textContent = data.text;
          if (event === 'error') throw new Error(data.text);
        }
      }
    }
    history.push({ role: 'assistant', content: full });
    $('#chatStatus').textContent = 'Pronto.';
  } catch (err) {
    bubble.textContent = err.name === 'AbortError' ? '⏹ Requisição interrompida por você.' : '⚠️ ' + err.message;
    $('#chatStatus').textContent = 'Algo precisa de atenção — veja a mensagem acima.';
  } finally { $('#stopChat').hidden = true; loadConversations(); }
};

// ---------- Provedores ----------
let presets = [];
async function loadProviders() {
  presets = await api('/api/presets');
  $('#pPreset').innerHTML = presets.map(p => `<option value="${p.id}">${esc(p.name)}</option>`).join('');
  const list = await api('/api/providers').catch(e => { $('#providerMsg').textContent = e.message; return []; });
  $('#providerList').innerHTML = list.map(p => `
    <div class="provider"><strong>${esc(p.name)}</strong> ${p.isDefault ? '<span class="badge">padrão</span>' : ''}
    ${p.enabled ? '' : '<span class="badge" style="background:#64748b">desativado</span>'}
    <div class="muted">${esc(p.type)} · ${esc(p.baseUrl)} · modelo ${esc(p.model)} · chave: ${p.hasKey ? 'cadastrada 🔒' : 'NÃO cadastrada'}
    ${p.lastTest ? `· último teste: ${p.lastTest.ok ? '✅ ok' : '❌ ' + esc(p.lastTest.error || '')}` : ''}</div>
    <div class="row wrap">
      <button onclick="testProvider('${p.id}')">Testar conexão</button>
      <button onclick="editProvider('${p.id}')">Editar</button>
      <button onclick="toggleProvider('${p.id}',${!p.enabled})">${p.enabled ? 'Desativar' : 'Ativar'}</button>
      <button onclick="makeDefault('${p.id}')">Tornar padrão</button>
      <button class="danger" onclick="deleteProvider('${p.id}')">Remover (apaga a chave)</button>
    </div></div>`).join('') || '<p class="muted">Nenhum provedor ainda. Cadastre o primeiro acima.</p>';
  window._providers = list;
}
$('#pPreset').onchange = () => {
  const p = presets.find(x => x.id === $('#pPreset').value); if (!p) return;
  $('#pName').value = p.name; $('#pType').value = p.type; $('#pBaseUrl').value = p.baseUrl; $('#pModel').value = p.defaultModel;
};
$('#providerForm').onsubmit = async (e) => {
  e.preventDefault();
  const body = { name: $('#pName').value, type: $('#pType').value, baseUrl: $('#pBaseUrl').value, model: $('#pModel').value,
    apiKey: $('#pKey').value || undefined, isDefault: $('#pDefault').checked, enabled: $('#pEnabled').checked };
  try {
    const id = $('#pId').value;
    await api(id ? '/api/providers/' + id : '/api/providers', { method: id ? 'PUT' : 'POST', body: JSON.stringify(body) });
    $('#providerMsg').textContent = '✅ Provedor salvo. Agora clique em “Testar conexão”.';
    $('#pKey').value = ''; $('#pId').value = ''; loadProviders();
  } catch (err) { $('#providerMsg').textContent = '⚠️ ' + err.message; }
};
$('#pCancel').onclick = () => { $('#providerForm').reset(); $('#pId').value = ''; $('#pEnabled').checked = true; };
window.testProvider = async (id) => { $('#providerMsg').textContent = 'Testando…'; try { const r = await api(`/api/providers/${id}/test`, { method: 'POST' }); $('#providerMsg').textContent = `✅ Conexão ok. Modelos: ${(r.models || []).slice(0, 8).join(', ')}`; } catch (e) { $('#providerMsg').textContent = '❌ ' + e.message; } loadProviders(); };
window.editProvider = (id) => { const p = window._providers.find(x => x.id === id); $('#pId').value = p.id; $('#pName').value = p.name; $('#pType').value = p.type; $('#pBaseUrl').value = p.baseUrl; $('#pModel').value = p.model; $('#pDefault').checked = p.isDefault; $('#pEnabled').checked = p.enabled; $('#pKey').placeholder = p.hasKey ? 'Chave já cadastrada — preencha só para trocar' : 'Cole a chave'; window.scrollTo(0, 0); };
window.toggleProvider = async (id, enabled) => { await api('/api/providers/' + id, { method: 'PUT', body: JSON.stringify({ enabled }) }); loadProviders(); };
window.makeDefault = async (id) => { await api('/api/providers/' + id, { method: 'PUT', body: JSON.stringify({ isDefault: true }) }); loadProviders(); };
window.deleteProvider = async (id) => { if (confirm('Remover provedor e apagar a chave definitivamente?')) { await api('/api/providers/' + id, { method: 'DELETE' }); loadProviders(); } };

// ---------- Navegador ----------
let sessionId = null, manual = false, screenTimer = null;
function bStatus(st) {
  if (!st) return;
  $('#bStatus').textContent = `${st.mode === 'manual' ? '🖐 Você está no controle' : '🤖 IA no controle'}${st.paused ? ' · pausada' : ''} · ${st.title || ''} · ${st.url}`;
  $('#bTabs').innerHTML = st.tabs.map(t => `<button onclick="switchTab(${t.index})">${t.active ? '●' : '○'} ${esc(t.url.slice(0, 42))}</button>`).join(' ');
  $('#bHistory').innerHTML = st.history.slice().reverse().map(h => `<li>${esc(h.at.slice(11, 19))} — ${esc(h.action)} ${esc(h.detail)}</li>`).join('');
  $('#bTake').hidden = st.mode === 'manual'; $('#bGive').hidden = st.mode !== 'manual';
  manual = st.mode === 'manual';
}
async function refreshScreen() {
  if (!sessionId) return;
  try {
    const res = await api(`/api/browser/${sessionId}/screenshot`, { raw: true });
    const blob = await res.blob();
    const old = $('#bScreen').src; $('#bScreen').src = URL.createObjectURL(blob);
    if (old.startsWith('blob:')) URL.revokeObjectURL(old);
  } catch { /* sessão encerrada */ }
}
async function bCall(path, body) {
  try { const st = await api(`/api/browser/${sessionId}/${path}`, { method: 'POST', body: JSON.stringify(body || {}) }); bStatus(st.status || st); refreshScreen(); return st; }
  catch (e) { $('#bStatus').textContent = '⚠️ ' + e.message; throw e; }
}
$('#bStart').onclick = async () => {
  try {
    const st = await api('/api/browser/start', { method: 'POST' });
    sessionId = st.id; bStatus(st);
    clearInterval(screenTimer); screenTimer = setInterval(refreshScreen, 1200); refreshScreen();
  } catch (e) { $('#bStatus').textContent = '⚠️ ' + e.message; }
};
$('#bGo').onclick = () => sessionId && bCall('goto', { url: $('#bUrl').value, manual });
$('#bBack').onclick = () => sessionId && bCall('act', { action: { type: 'back' }, manual });
$('#bReload').onclick = () => sessionId && bCall('act', { action: { type: 'reload' }, manual });
$('#bPause').onclick = async () => { const st = await api(`/api/browser/${sessionId}/status`); bCall('pause', { paused: !st.paused }); };
$('#bTake').onclick = () => sessionId && bCall('mode', { mode: 'manual' });
$('#bGive').onclick = () => sessionId && bCall('mode', { mode: 'ai' });
$('#bStop').onclick = async () => { if (sessionId) await bCall('stop'); sessionId = null; clearInterval(screenTimer); $('#bStatus').textContent = 'Sessão encerrada.'; };
$('#bNewTab').onclick = () => sessionId && bCall('act', { action: { type: 'tab-new' }, manual });
window.switchTab = (i) => bCall('act', { action: { type: 'tab-switch', index: i }, manual });
$('#bTypeBtn').onclick = () => sessionId && bCall('act', { action: { type: 'type', text: $('#bType').value }, manual: true });
$('#bEnter').onclick = () => sessionId && bCall('act', { action: { type: 'key', key: 'Enter' }, manual: true });
$('#bScreen').onclick = (e) => {
  if (!sessionId || !manual) { if (sessionId) $('#bStatus').textContent = 'Clique em “Assumir controle” para clicar na página.'; return; }
  const r = e.target.getBoundingClientRect();
  const x = Math.round((e.clientX - r.left) / r.width * 1280), y = Math.round((e.clientY - r.top) / r.height * 800);
  bCall('act', { action: { type: 'click', x, y }, manual: true });
};
$('#bScreen').onwheel = (e) => { if (sessionId && manual) { e.preventDefault(); bCall('act', { action: { type: 'scroll', dy: e.deltaY }, manual: true }); } };
$('#bInstruct').onsubmit = async (e) => {
  e.preventDefault(); if (!sessionId) { $('#bStatus').textContent = 'Inicie a sessão primeiro.'; return; }
  $('#bStatus').textContent = '🤖 Executando instrução…';
  try {
    const r = await api(`/api/browser/${sessionId}/instruct`, { method: 'POST', body: JSON.stringify({ instruction: $('#bInstruction').value }) });
    bStatus(r.status); refreshScreen(); addMsg('assistant', '🌐 ' + r.summary);
    $('#bStatus').textContent = '✅ ' + r.summary.slice(0, 400);
  } catch (err) {
    if (/sensível/.test(err.message) && confirm(err.message + '\n\nConfirmar mesmo assim?')) {
      const r = await api(`/api/browser/${sessionId}/instruct`, { method: 'POST', body: JSON.stringify({ instruction: $('#bInstruction').value, confirmed: true }) });
      bStatus(r.status); $('#bStatus').textContent = '✅ ' + r.summary.slice(0, 400);
    } else $('#bStatus').textContent = '⚠️ ' + err.message;
  }
};

// ---------- Sites / Android ----------
let currentProject = null;
async function loadProjects() {
  const list = await api('/api/projects').catch(() => []);
  const render = (kind, el) => {
    $(el).innerHTML = list.filter(p => p.kind === kind).map(p => `
      <div class="project"><strong>${esc(p.title)}</strong> <span class="muted">${esc(p.description || '')}</span>
      <div class="muted">${esc(p.aiNote || '')} · ${new Date(p.createdAt).toLocaleString('pt-BR')}</div>
      <div class="row wrap">
        ${kind === 'site' ? `<button onclick="openEditor('${p.id}')">Abrir editor + preview</button>` : ''}
        <a class="btn" href="/api/projects/${p.id}/download">⬇ Baixar .zip</a>
        <button class="danger" onclick="deleteProject('${p.id}')">Excluir</button>
      </div></div>`).join('') || '<p class="muted">Nenhum projeto ainda.</p>';
  };
  render('site', '#siteProjects'); render('android', '#androidProjects');
}
window.deleteProject = async (id) => { if (confirm('Excluir projeto?')) { await api('/api/projects/' + id, { method: 'DELETE' }); loadProjects(); } };
$('#siteForm').onsubmit = async (e) => {
  e.preventDefault(); $('#siteMsg').textContent = 'Gerando arquivos reais…';
  try {
    const p = await api('/api/projects/generate', { method: 'POST', body: JSON.stringify({ kind: 'site', description: $('#siteDesc').value, useAi: $('#siteUseAi').checked }) });
    $('#siteMsg').textContent = `✅ Site "${p.title}" gerado: ${p.files.join(', ')}`; loadProjects(); openEditor(p.id);
  } catch (err) { $('#siteMsg').textContent = '⚠️ ' + err.message; }
};
$('#androidForm').onsubmit = async (e) => {
  e.preventDefault(); $('#androidMsg').textContent = 'Gerando projeto Kotlin…';
  try {
    const p = await api('/api/projects/generate', { method: 'POST', body: JSON.stringify({ kind: 'android', description: $('#androidDesc').value }) });
    $('#androidMsg').textContent = `✅ Projeto "${p.title}" gerado (${p.files.length} arquivos). Baixe o .zip, suba no GitHub e rode o workflow para compilar o APK.`; loadProjects();
  } catch (err) { $('#androidMsg').textContent = '⚠️ ' + err.message; }
};
window.openEditor = async (id) => {
  currentProject = await api('/api/projects/' + id);
  $('#siteEditor').hidden = false;
  $('#editorTitle').textContent = 'Editando: ' + currentProject.title;
  $('#editorFile').innerHTML = currentProject.files.map(f => `<option>${esc(f)}</option>`).join('');
  $('#editorDownload').href = `/api/projects/${id}/download`;
  const versions = await api(`/api/projects/${id}/versions`);
  $('#editorVersions').textContent = versions.length ? `Versões salvas: ${versions.length}` : '';
  await loadEditorFile();
};
async function loadEditorFile() {
  const f = $('#editorFile').value;
  const r = await api(`/api/projects/${currentProject.id}/files?file=${encodeURIComponent(f)}`);
  $('#editorCode').value = r.content;
  $('#editorPreview').src = `/preview/${currentProject.id}/index.html?t=${Date.now()}`;
}
$('#editorFile').onchange = loadEditorFile;
$('#editorSave').onclick = async () => {
  await api(`/api/projects/${currentProject.id}/files`, { method: 'PUT', body: JSON.stringify({ file: $('#editorFile').value, content: $('#editorCode').value }) });
  loadEditorFile();
};

// ---------- Imagens / Config ----------
$('#imgGen').onclick = async () => {
  $('#imgMsg').textContent = 'Gerando…';
  try {
    const r = await api('/api/images/generate', { method: 'POST', body: JSON.stringify({ prompt: $('#imgPrompt').value, model: $('#imgModel').value }) });
    $('#imgOut').innerHTML = `<img src="${r.image}"><div class="row"><a class="btn" href="${r.image}" download="rael-imagem.png">⬇ Baixar</a></div>`;
    $('#imgMsg').textContent = '✅ Imagem gerada pelo provedor configurado.';
  } catch (e) { $('#imgMsg').textContent = '⚠️ ' + e.message; }
};
$('#adminToken').value = token();
$('#saveToken').onclick = () => { localStorage.setItem('rael-token', $('#adminToken').value); loadAll(); };
async function loadHealth() { $('#health').textContent = JSON.stringify(await api('/api/health').catch(e => ({ erro: e.message })), null, 2); }
$('#refreshHealth').onclick = loadHealth;

function loadAll() { loadConversations(); loadProviders(); loadProjects(); loadHealth(); }
loadAll();
addMsg('assistant', 'Olá! Sou a RAEL.AI. Configure um provedor em “Modelos e provedores” para conversar com uma IA real, ou gere um site/app Android nas abas ao lado.');
