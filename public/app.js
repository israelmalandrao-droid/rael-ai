/* RAEL.AI v0.2.2 — conversa em primeiro lugar, chave no aparelho (BYOK). */
const $ = (s) => document.querySelector(s);
const $$ = (s) => [...document.querySelectorAll(s)];

/* ---------- Armazenamento local (neste aparelho) ---------- */
const store = {
  get(key, fallback) {
    try { const v = localStorage.getItem('rael.' + key); return v ? JSON.parse(v) : fallback; }
    catch { return fallback; }
  },
  set(key, value) { try { localStorage.setItem('rael.' + key, JSON.stringify(value)); } catch { /* cheio */ } },
  del(key) { localStorage.removeItem('rael.' + key); },
};

let byok = store.get('byok', null);           // { presetId, name, type, baseUrl, model, apiKey }
let conversations = store.get('conversations', []);
let currentId = store.get('currentId', null);
let projects = store.get('projects', []);     // [{ id, kind, title, createdAt }]
let presets = [];
let selectedPreset = null;
let attachment = null;                        // { name, image?, text? }
let chatAbort = null;

/* ---------- Tema ---------- */
function applyTheme(theme) {
  document.documentElement.dataset.theme = theme;
  store.set('theme', theme);
  $('#themeBtn').textContent = theme === 'dark' ? '☀️ Claro' : '🌙 Escuro';
}
applyTheme(store.get('theme', matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light'));
$('#themeBtn').onclick = () =>
  applyTheme(document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark');

/* ---------- Avisos ---------- */
let toastTimer;
function toast(text) {
  const el = $('#toast');
  el.textContent = text;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 3500);
}
function banner(text, { info = false, actionLabel = '', onAction = null } = {}) {
  const el = $('#banner');
  el.className = 'banner' + (info ? ' info' : '');
  el.innerHTML = '';
  const span = document.createElement('span');
  span.textContent = text;
  el.append(span);
  if (actionLabel && onAction) {
    const b = document.createElement('button');
    b.className = 'banner-action';
    b.textContent = actionLabel;
    b.onclick = () => { hideBanner(); onAction(); };
    el.append(b);
  }
  const close = document.createElement('button');
  close.textContent = '✕';
  close.setAttribute('aria-label', 'Fechar aviso');
  close.onclick = hideBanner;
  el.append(close);
  el.hidden = false;
}
function hideBanner() { $('#banner').hidden = true; }

/* ---------- Navegação ---------- */
function showView(name) {
  $$('.view').forEach(v => v.classList.toggle('active', v.id === 'view-' + name));
  $$('.tabbar button').forEach(b => b.classList.toggle('active', b.dataset.view === name));
  if (name === 'chat') setTimeout(() => $('#chatInput').focus(), 50);
}
$$('.tabbar button').forEach(b => b.onclick = () => showView(b.dataset.view));
$$('[data-goto]').forEach(b => b.onclick = () => showView(b.dataset.goto));

/* ---------- API ---------- */
function adminHeaders() {
  const token = store.get('adminToken', '');
  return token ? { Authorization: 'Bearer ' + token } : {};
}
async function api(path, opts = {}) {
  let res;
  try {
    res = await fetch(path, {
      ...opts,
      headers: { 'Content-Type': 'application/json', ...adminHeaders(), ...(opts.headers || {}) },
    });
  } catch {
    throw new Error('Sem conexão com o servidor. Confira sua internet e tente de novo.');
  }
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(body.error || `Erro ${res.status}. Tente de novo.`);
  return body;
}
/* Modelos lotados recentemente: ficam de fora por 10 min (cooldown). */
function activeCooldowns() {
  const map = store.get('modelCooldown', {});
  const now = Date.now();
  const active = Object.entries(map).filter(([, until]) => until > now);
  if (active.length !== Object.keys(map).length) {
    store.set('modelCooldown', Object.fromEntries(active));
  }
  return active.map(([model]) => model);
}
function markCooldowns(models) {
  if (!models?.length) return;
  const map = store.get('modelCooldown', {});
  for (const m of models) map[m] = Date.now() + 10 * 60 * 1000;
  store.set('modelCooldown', map);
}
const byokPayload = () => (byok?.apiKey
  ? { byok: { ...byok, cooldownModels: activeCooldowns() } }
  : {});

/* ---------- Status ---------- */
function refreshStatus() {
  const line = $('#statusLine');
  if (byok?.apiKey) {
    line.textContent = `● ${byok.name} · ${byok.model}`;
    line.className = 'ok';
    $('#emptyKeyBtn').hidden = true;
    $('#emptyHint').textContent = 'Pergunte qualquer coisa, peça um texto, uma ideia ou ajuda com um site.';
  } else {
    line.textContent = '○ falta colar sua chave de IA';
    line.className = 'err';
    $('#emptyKeyBtn').hidden = false;
    $('#emptyHint').textContent = 'Para eu conversar de verdade, cole sua chave gratuita do Gemini. Leva 1 minuto e não pede cartão.';
  }
  renderKeyStatus();
}
async function checkHealth() {
  try {
    const h = await api('/api/health');
    $('#healthLine').textContent = `no ar · v${h.version}`;
  } catch {
    $('#healthLine').textContent = 'acordando… tente de novo em 1 minuto';
  }
}

/* ---------- Conversas (locais) ---------- */
function currentConv() {
  let c = conversations.find(x => x.id === currentId);
  if (!c) {
    c = { id: 'c' + Date.now(), title: 'Nova conversa', messages: [], createdAt: Date.now() };
    conversations.unshift(c);
    currentId = c.id;
    saveConvs();
  }
  return c;
}
function saveConvs() {
  conversations = conversations.slice(0, 60);
  store.set('conversations', conversations);
  store.set('currentId', currentId);
  renderHistory();
}
function newChat() {
  const c = { id: 'c' + Date.now(), title: 'Nova conversa', messages: [], createdAt: Date.now() };
  conversations.unshift(c);
  currentId = c.id;
  saveConvs();
  renderMessages();
  showView('chat');
}
$('#newChatBtn').onclick = newChat;
$('#historyNew').onclick = () => { closeHistory(); newChat(); };

function renderHistory() {
  const list = $('#historyList');
  list.innerHTML = '';
  const withMsgs = conversations.filter(c => c.messages.length);
  if (!withMsgs.length) {
    list.innerHTML = '<p class="muted small">Nenhuma conversa ainda.</p>';
    return;
  }
  for (const c of withMsgs) {
    const item = document.createElement('div');
    item.className = 'history-item' + (c.id === currentId ? ' active' : '');
    const label = document.createElement('span');
    label.textContent = c.title;
    const del = document.createElement('button');
    del.className = 'del';
    del.textContent = '🗑';
    del.setAttribute('aria-label', 'Apagar conversa');
    del.onclick = (e) => {
      e.stopPropagation();
      conversations = conversations.filter(x => x.id !== c.id);
      if (currentId === c.id) currentId = conversations[0]?.id || null;
      saveConvs();
      renderMessages();
    };
    item.append(label, del);
    item.onclick = () => { currentId = c.id; saveConvs(); renderMessages(); closeHistory(); showView('chat'); };
    list.append(item);
  }
}
function openHistory() { renderHistory(); $('#historyPanel').hidden = false; $('#scrim').hidden = false; }
function closeHistory() { $('#historyPanel').hidden = true; $('#scrim').hidden = true; }
$('#historyBtn').onclick = openHistory;
$('#historyClose').onclick = closeHistory;
$('#scrim').onclick = closeHistory;

/* ---------- Mensagens ---------- */
function scrollDown() {
  const box = $('#messages');
  box.scrollTop = box.scrollHeight;
}
function bubbleEl(role, text, image) {
  const wrap = document.createElement('div');
  wrap.className = 'msg ' + role;
  if (role === 'assistant' || role === 'error') {
    const av = document.createElement('div');
    av.className = 'avatar';
    av.textContent = '⚡';
    wrap.append(av);
  }
  const bubble = document.createElement('div');
  bubble.className = 'bubble';
  if (image) {
    const img = document.createElement('img');
    img.src = image;
    img.alt = 'Imagem enviada';
    bubble.append(img);
  }
  const span = document.createElement('span');
  span.textContent = text || '';
  bubble.append(span);
  wrap.append(bubble);
  return { wrap, bubble, span };
}
function renderMessages() {
  const conv = currentConv();
  const box = $('#messages');
  box.innerHTML = '';
  for (const m of conv.messages) {
    box.append(bubbleEl(m.role, m.content, m.imageThumb).wrap);
  }
  $('#emptyState').hidden = conv.messages.length > 0;
  scrollDown();
}

/* ---------- Enviar mensagem ---------- */
const input = $('#chatInput');
function autoGrow() {
  input.style.height = 'auto';
  input.style.height = Math.min(input.scrollHeight, 140) + 'px';
}
input.addEventListener('input', autoGrow);
input.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    $('#composer').requestSubmit();
  }
});
$$('.chip').forEach(chip => chip.onclick = () => {
  input.value = chip.dataset.suggest;
  autoGrow();
  $('#composer').requestSubmit();
});
$('#emptyKeyBtn').onclick = () => showView('key');

$('#fileInput').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  if (file.type.startsWith('image/')) {
    const dataUrl = await new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(r.result);
      r.onerror = reject;
      r.readAsDataURL(file);
    });
    attachment = { name: file.name, image: dataUrl };
  } else {
    attachment = { name: file.name, text: (await file.text()).slice(0, 20000) };
  }
  const prev = $('#attachPreview');
  prev.innerHTML = '';
  if (attachment.image) {
    const img = document.createElement('img');
    img.src = attachment.image;
    prev.append(img);
  }
  const label = document.createElement('span');
  label.textContent = '📎 ' + attachment.name;
  const remove = document.createElement('button');
  remove.textContent = '✕';
  remove.onclick = clearAttachment;
  prev.append(label, remove);
  prev.hidden = false;
  input.focus();
});
function clearAttachment() {
  attachment = null;
  $('#attachPreview').hidden = true;
}

$('#stopBtn').onclick = () => chatAbort?.abort();

async function sendChat(text, { retry = false } = {}) {
  if (!byok?.apiKey) {
    banner('Falta sua chave de IA para eu responder. Cole a chave gratuita do Gemini — leva 1 minuto.', {
      actionLabel: 'Colar chave',
      onAction: () => showView('key'),
    });
    showView('key');
    return;
  }
  hideBanner();
  const conv = currentConv();
  const userText = attachment?.text ? `${text}\n\n[Arquivo ${attachment.name}]\n${attachment.text}` : text;
  let sentImage;
  if (!retry) {
    const userMsg = { role: 'user', content: text, imageThumb: attachment?.image || undefined };
    conv.messages.push(userMsg);
    if (conv.title === 'Nova conversa') conv.title = text.slice(0, 48) || 'Conversa com imagem';
    saveConvs();
    $('#emptyState').hidden = true;
    $('#messages').append(bubbleEl('user', text, attachment?.image).wrap);
    sentImage = attachment?.image;
    clearAttachment();
  }
  scrollDown();

  const history = conv.messages.slice(-20).map(m => ({ role: m.role, content: m.content }));
  history[history.length - 1] = { role: 'user', content: userText, ...(sentImage ? { image: sentImage } : {}) };

  const { wrap, bubble, span } = bubbleEl('assistant', '');
  let full = '';
  let waitText = 'Pensando…';
  const waitStarted = Date.now();
  const renderWait = () => {
    if (full) return;
    const secs = Math.floor((Date.now() - waitStarted) / 1000);
    span.innerHTML = '<span class="typing"><i></i><i></i><i></i></span> '
      + escapeHtml(waitText) + (secs >= 2 ? ` <span class="muted">${secs}s</span>` : '');
  };
  renderWait();
  const waitTimer = setInterval(renderWait, 1000);
  $('#messages').append(wrap);
  scrollDown();

  $('#sendBtn').hidden = true;
  $('#stopBtn').hidden = false;
  chatAbort = new AbortController();
  let modelNote = '';

  const attempt = async () => {
    const res = await fetch('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...adminHeaders() },
      body: JSON.stringify({ messages: history, ...byokPayload() }),
      signal: chatAbort.signal,
    });
    if (!res.ok || !res.body) {
      const body = await res.json().catch(() => ({}));
      throw new Error(body.error || `O servidor respondeu ${res.status}.`);
    }
    const reader = res.body.getReader();
    const decoder = new TextDecoder();
    let buf = '';
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      buf += decoder.decode(value, { stream: true });
      const parts = buf.split('\n\n');
      buf = parts.pop();
      for (const part of parts) {
        const event = /event: (\w+)/.exec(part)?.[1];
        const dataLine = part.split('\n').find(l => l.startsWith('data:'));
        if (!dataLine) continue;
        const data = JSON.parse(dataLine.slice(5).trim());
        if (event === 'token') {
          full += data.text;
          span.textContent = full;
          scrollDown();
        } else if (event === 'status' && !full) {
          waitText = data.text;
          renderWait();
        } else if (event === 'done') {
          full = data.text || full;
          markCooldowns(data.failedModels);
          if (data.fellBackFrom) {
            modelNote = data.fallbackReason === 'unavailable'
              ? `Usei o modelo ${data.modelUsed} (o ${data.fellBackFrom} não estava disponível na sua chave).`
              : `O modelo ${data.fellBackFrom} estava lotado, então quem respondeu foi o ${data.modelUsed}. Já deixei ele salvo como seu modelo.`;
          }
          // O modelo que respondeu (rápido) fica salvo para a próxima mensagem.
          if (byok && data.modelUsed && byok.model !== data.modelUsed) {
            byok.model = data.modelUsed;
            store.set('byok', byok);
            refreshStatus();
            syncKeyForm();
          }
        } else if (event === 'error') {
          markCooldowns(data.failedModels);
          throw Object.assign(new Error(data.text), { code: data.code });
        }
      }
    }
  };

  try {
    try {
      await attempt();
    } catch (e) {
      // Servidor gratuito acordando (cold start): espera e tenta 1 vez.
      const networkish = e.name === 'TypeError' || /fetch|network|servidor respondeu 5/i.test(e.message);
      if (networkish && !full && !chatAbort.signal.aborted) {
        waitText = 'O servidor gratuito estava dormindo, acordando ele para você…';
        renderWait();
        await new Promise(r => setTimeout(r, 8000));
        await attempt();
      } else throw e;
    }
    if (!full.trim()) throw new Error('A IA respondeu vazio. Tente de novo.');
    span.textContent = full;
    if (modelNote) {
      const meta = document.createElement('div');
      meta.className = 'meta';
      meta.textContent = modelNote;
      bubble.append(meta);
    }
    conv.messages.push({ role: 'assistant', content: full });
    saveConvs();
  } catch (e) {
    if (e.name === 'AbortError') {
      span.textContent = full || 'Parei por aqui.';
      if (full) { conv.messages.push({ role: 'assistant', content: full }); saveConvs(); }
    } else {
      wrap.className = 'msg error';
      span.textContent = '⚠️ ' + e.message;
      const needsKey = e.code === 'no_key' || e.code === 'invalid_key';
      const canRetry = ['all_models_busy', 'provider_down', 'rate_limit', 'timeout', 'network'].includes(e.code);
      banner(e.message, needsKey
        ? { actionLabel: 'Abrir Chave de IA', onAction: () => showView('key') }
        : canRetry
          ? { actionLabel: 'Tentar de novo', onAction: () => { wrap.remove(); sendChat(text, { retry: true }); } }
          : {});
    }
  } finally {
    clearInterval(waitTimer);
    $('#sendBtn').hidden = false;
    $('#stopBtn').hidden = true;
    chatAbort = null;
    scrollDown();
  }
}
function escapeHtml(s) {
  return String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}

$('#composer').addEventListener('submit', (e) => {
  e.preventDefault();
  const text = input.value.trim();
  if (!text && !attachment) return;
  if (chatAbort) return;
  input.value = '';
  autoGrow();
  sendChat(text || 'Descreva esta imagem.');
});

/* ---------- Tela Chave de IA ---------- */
function renderKeyStatus() {
  const card = $('#keyStatus');
  if (byok?.apiKey) {
    card.hidden = false;
    card.className = 'card status-card';
    card.innerHTML = `<strong>✅ Chave salva neste aparelho</strong><br><span class="muted">${escapeHtml(byok.name)} · modelo ${escapeHtml(byok.model)}. Pode ir conversar!</span>`;
    $('#removeKeyBtn').hidden = false;
  } else {
    card.hidden = true;
    $('#removeKeyBtn').hidden = true;
  }
}
function selectPreset(preset) {
  selectedPreset = preset;
  $$('.preset').forEach(el => el.classList.toggle('active', el.dataset.id === preset.id));
  $('#presetHint').textContent = preset.hint || '';
  const docs = $('#presetDocs');
  if (preset.docs) { docs.href = preset.docs; docs.textContent = `Pegar minha chave ${preset.badge === 'Grátis' ? 'gratuita ' : ''}no ${preset.name} ↗`; $('#presetDocsWrap').hidden = false; }
  else $('#presetDocsWrap').hidden = true;
  $('#baseUrlInput').value = preset.baseUrl || '';
  const select = $('#modelSelect');
  select.innerHTML = '';
  for (const m of preset.models || []) {
    const opt = document.createElement('option');
    opt.value = m;
    opt.textContent = m + (m === preset.defaultModel ? ' (recomendado)' : '');
    select.append(opt);
  }
  const other = document.createElement('option');
  other.value = '__custom';
  other.textContent = 'Outro modelo (digitar)…';
  select.append(other);
  select.value = preset.defaultModel && (preset.models || []).includes(preset.defaultModel) ? preset.defaultModel : '__custom';
  $('#customModel').value = preset.defaultModel || '';
  toggleCustomModel();
}
function toggleCustomModel() {
  $('#customModelWrap').hidden = $('#modelSelect').value !== '__custom';
}
$('#modelSelect').addEventListener('change', toggleCustomModel);

function syncKeyForm() {
  if (!presets.length) return;
  const preset = presets.find(p => p.id === byok?.presetId) || presets[0];
  selectPreset(preset);
  if (byok?.apiKey) {
    $('#keyInput').value = byok.apiKey;
    $('#baseUrlInput').value = byok.baseUrl || preset.baseUrl;
    const select = $('#modelSelect');
    if ([...select.options].some(o => o.value === byok.model)) select.value = byok.model;
    else { select.value = '__custom'; $('#customModel').value = byok.model; }
    toggleCustomModel();
  }
}

$('#keyShow').onclick = () => {
  const field = $('#keyInput');
  const showing = field.type === 'text';
  field.type = showing ? 'password' : 'text';
  $('#keyShow').textContent = showing ? 'Mostrar' : 'Esconder';
};

$('#saveKeyBtn').onclick = async () => {
  const key = $('#keyInput').value.trim();
  const result = $('#keyResult');
  result.hidden = false;
  if (!key) {
    result.className = 'result err';
    result.textContent = '❌ Cole a chave primeiro. Se ainda não tem, toque em “Pegar minha chave gratuita” aqui em cima.';
    return;
  }
  const model = $('#modelSelect').value === '__custom'
    ? $('#customModel').value.trim()
    : $('#modelSelect').value;
  const candidate = {
    presetId: selectedPreset.id,
    name: selectedPreset.name,
    type: selectedPreset.type,
    baseUrl: $('#baseUrlInput').value.trim() || selectedPreset.baseUrl,
    model,
    apiKey: key,
  };
  const btn = $('#saveKeyBtn');
  btn.disabled = true;
  btn.textContent = 'Testando sua chave…';
  result.className = 'result';
  result.textContent = '⏳ Falando com o ' + candidate.name + ' para conferir a chave… (se o servidor estava dormindo, pode levar até 1 minuto)';
  try {
    let test;
    try {
      test = await api('/api/byok/test', { method: 'POST', body: JSON.stringify({ byok: candidate }) });
    } catch (e) {
      if (/sem conexão|servidor/i.test(e.message)) {
        result.textContent = '⏳ O servidor gratuito estava dormindo. Acordando e testando de novo…';
        await new Promise(r => setTimeout(r, 8000));
        test = await api('/api/byok/test', { method: 'POST', body: JSON.stringify({ byok: candidate }) });
      } else throw e;
    }
    if (test.suggestedModel && test.suggestedModel !== candidate.model) {
      candidate.model = test.suggestedModel;
    }
    byok = candidate;
    store.set('byok', byok);
    refreshStatus();
    syncKeyForm();
    result.className = 'result ok';
    result.textContent = '✅ ' + (test.note || 'Chave válida e salva neste aparelho!');
    toast('✅ Chave salva! Já pode conversar.');
    setTimeout(() => showView('chat'), 900);
  } catch (e) {
    result.className = 'result err';
    result.textContent = '❌ Não funcionou: ' + e.message;
  } finally {
    btn.disabled = false;
    btn.textContent = 'Salvar e testar';
  }
};

$('#removeKeyBtn').onclick = () => {
  byok = null;
  store.del('byok');
  store.del('modelCooldown');
  $('#keyInput').value = '';
  $('#keyResult').hidden = true;
  refreshStatus();
  toast('Chave apagada deste aparelho.');
};

/* ---------- Projetos (sites e Android) ---------- */
function saveProjects() { store.set('projects', projects.slice(0, 60)); renderProjectLists(); }
function projectItem(p, { editor = false } = {}) {
  const item = document.createElement('div');
  item.className = 'project-item';
  const date = new Date(p.createdAt).toLocaleString('pt-BR');
  item.innerHTML = `<strong>${escapeHtml(p.title)}</strong><span class="muted">${date}${p.aiNote ? ' · ' + escapeHtml(p.aiNote) : ''}</span>`;
  const actions = document.createElement('div');
  actions.className = 'project-actions';
  if (p.kind === 'site') {
    const previewBtn = document.createElement('button');
    previewBtn.className = 'btn primary';
    previewBtn.textContent = '👀 Ver site';
    previewBtn.onclick = () => {
      let frame = item.querySelector('iframe');
      if (frame) { frame.remove(); return; }
      frame = document.createElement('iframe');
      frame.className = 'preview-frame';
      frame.sandbox = 'allow-scripts';
      frame.src = `/preview/${p.id}/index.html`;
      item.append(frame);
    };
    actions.append(previewBtn);
  }
  const download = document.createElement('a');
  download.className = 'btn';
  download.href = `/api/projects/${p.id}/download`;
  download.textContent = '⬇ Baixar .zip';
  actions.append(download);
  if (editor) {
    const editBtn = document.createElement('button');
    editBtn.className = 'btn';
    editBtn.textContent = '✏️ Editar arquivos';
    editBtn.onclick = () => openEditor(item, p);
    actions.append(editBtn);
  }
  item.append(actions);
  return item;
}
async function openEditor(item, p) {
  let box = item.querySelector('.editor-box');
  if (box) { box.remove(); return; }
  box = document.createElement('div');
  box.className = 'editor-box';
  box.innerHTML = '<p class="muted small">Carregando arquivos…</p>';
  item.append(box);
  try {
    const files = await api(`/api/projects/${p.id}/files`);
    box.innerHTML = '';
    const select = document.createElement('select');
    select.className = 'btn';
    for (const f of files) {
      const opt = document.createElement('option');
      opt.value = f; opt.textContent = f;
      select.append(opt);
    }
    const area = document.createElement('textarea');
    area.className = 'editor-area';
    area.spellcheck = false;
    const save = document.createElement('button');
    save.className = 'btn primary';
    save.textContent = 'Salvar arquivo';
    const load = async () => {
      const r = await api(`/api/projects/${p.id}/files?file=${encodeURIComponent(select.value)}`);
      area.value = r.content;
    };
    select.onchange = load;
    save.onclick = async () => {
      save.disabled = true;
      try {
        await api(`/api/projects/${p.id}/files`, { method: 'PUT', body: JSON.stringify({ file: select.value, content: area.value }) });
        toast('✅ Arquivo salvo (versão anterior guardada).');
      } catch (e) { toast('❌ ' + e.message); }
      save.disabled = false;
    };
    box.append(select, area, save);
    await load();
  } catch (e) {
    box.innerHTML = `<p class="result err">❌ ${escapeHtml(e.message)}</p>`;
  }
}
function renderProjectLists() {
  const sites = projects.filter(p => p.kind === 'site');
  const apps = projects.filter(p => p.kind === 'android');
  $('#siteList').innerHTML = sites.length ? '' : '<p class="muted">Nenhum site ainda. Descreva um aqui em cima!</p>';
  sites.forEach(p => $('#siteList').append(projectItem(p, { editor: true })));
  $('#androidList').innerHTML = apps.length ? '' : '<p class="muted">Nenhum aplicativo ainda. Descreva um aqui em cima!</p>';
  apps.forEach(p => $('#androidList').append(projectItem(p)));
}

async function generateProject(kind, description, useAi, msgEl, btn, resultEl) {
  msgEl.hidden = false;
  msgEl.className = 'result';
  msgEl.textContent = useAi && byok?.apiKey
    ? '⏳ A IA está criando… pode levar um minutinho.'
    : '⏳ Criando os arquivos…';
  btn.disabled = true;
  try {
    const p = await api('/api/projects/generate', {
      method: 'POST',
      body: JSON.stringify({ kind, description, useAi, ...byokPayload() }),
    });
    projects.unshift({ id: p.id, kind: p.kind, title: p.title, createdAt: p.createdAt, aiNote: p.aiNote });
    saveProjects();
    resultEl.innerHTML = '';
    resultEl.append(projectItem(p, { editor: kind === 'site' }));
    msgEl.className = 'result ok';
    msgEl.textContent = '✅ Pronto! ' + (p.aiNote || '');
    if (kind === 'site') resultEl.querySelector('.btn.primary')?.click();
  } catch (e) {
    msgEl.className = 'result err';
    msgEl.textContent = '❌ ' + e.message;
  } finally {
    btn.disabled = false;
  }
}
$('#siteForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const description = $('#siteDesc').value.trim();
  if (!description) { toast('Descreva o site primeiro 🙂'); return; }
  const useAi = $('#siteUseAi').checked;
  if (useAi && !byok?.apiKey) {
    banner('Para a IA desenhar o site, cole sua chave gratuita primeiro. Sem chave, eu uso o modelo pronto.', {
      info: true, actionLabel: 'Colar chave', onAction: () => showView('key'),
    });
  }
  generateProject('site', description, useAi, $('#siteMsg'), $('#siteBtn'), $('#siteResult'));
});
$('#androidForm').addEventListener('submit', (e) => {
  e.preventDefault();
  const description = $('#androidDesc').value.trim();
  if (!description) { toast('Descreva o aplicativo primeiro 🙂'); return; }
  generateProject('android', description, false, $('#androidMsg'), $('#androidBtn'), $('#androidResult'));
});

/* ---------- Imagens ---------- */
$('#imageForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const prompt = $('#imgPrompt').value.trim();
  const msg = $('#imgMsg');
  msg.hidden = false;
  if (!prompt) { msg.className = 'result err'; msg.textContent = 'Descreva a imagem primeiro 🙂'; return; }
  if (!byok?.apiKey) {
    msg.className = 'result err';
    msg.textContent = '❌ Cole sua chave na tela “Chave de IA” primeiro.';
    return;
  }
  const btn = $('#imgBtn');
  btn.disabled = true;
  msg.className = 'result';
  msg.textContent = '⏳ Gerando…';
  try {
    const r = await api('/api/images/generate', {
      method: 'POST',
      body: JSON.stringify({ prompt, model: $('#imgModel').value.trim(), ...byokPayload() }),
    });
    $('#imgOut').innerHTML = `<img src="${r.image}" alt="Imagem gerada">`;
    msg.className = 'result ok';
    msg.textContent = '✅ Imagem gerada!';
  } catch (err) {
    msg.className = 'result err';
    msg.textContent = '❌ ' + err.message;
  } finally {
    btn.disabled = false;
  }
});

/* ---------- Ajustes ---------- */
$('#adminToken').value = store.get('adminToken', '');
$('#saveTokenBtn').onclick = () => {
  store.set('adminToken', $('#adminToken').value.trim());
  toast('✅ Token salvo neste aparelho.');
};
$('#wipeBtn').onclick = () => {
  if (!confirm('Apagar chave, conversas e projetos salvos neste aparelho?')) return;
  ['byok', 'conversations', 'currentId', 'projects', 'adminToken', 'modelCooldown'].forEach(k => store.del(k));
  byok = null; conversations = []; currentId = null; projects = [];
  $('#keyInput').value = '';
  refreshStatus(); renderMessages(); renderProjectLists(); renderHistory();
  toast('Tudo apagado deste aparelho.');
};

/* ---------- Navegador da IA (avançado) ---------- */
let browserId = null;
let browserTimer = null;
let manualMode = false;
function bStatus(text, isErr = false) {
  const el = $('#bStatus');
  el.textContent = text;
  el.className = 'result' + (isErr ? ' err' : '');
}
async function browserCall(path, body) {
  return api(`/api/browser/${browserId}/${path}`, body ? { method: 'POST', body: JSON.stringify(body) } : {});
}
async function refreshScreen() {
  if (!browserId) return;
  try {
    const res = await fetch(`/api/browser/${browserId}/screenshot`, { headers: adminHeaders() });
    if (!res.ok) return;
    const blob = await res.blob();
    const img = $('#bScreen');
    img.src = URL.createObjectURL(blob);
    img.hidden = false;
  } catch { /* sessão pode ter caído */ }
}
$('#bStart').onclick = async () => {
  bStatus('⏳ Iniciando o navegador no servidor…');
  try {
    const s = await api('/api/browser/start', { method: 'POST', body: '{}' });
    browserId = s.id;
    bStatus('✅ Navegador ligado. Abra um endereço ou peça algo à IA.');
    clearInterval(browserTimer);
    browserTimer = setInterval(refreshScreen, 1500);
    refreshScreen();
  } catch (e) {
    bStatus('❌ ' + e.message + ' No plano gratuito o navegador pode não ligar por falta de memória.', true);
  }
};
$('#bStop').onclick = async () => {
  if (!browserId) return;
  try { await browserCall('stop', {}); } catch { /* já caiu */ }
  browserId = null;
  clearInterval(browserTimer);
  $('#bScreen').hidden = true;
  bStatus('Sessão encerrada.');
};
$('#bPause').onclick = async () => {
  if (!browserId) return toast('Inicie o navegador primeiro.');
  try { await browserCall('pause', { paused: true }); bStatus('⏸ IA pausada.'); } catch (e) { bStatus('❌ ' + e.message, true); }
};
$('#bTake').onclick = async () => {
  if (!browserId) return toast('Inicie o navegador primeiro.');
  try {
    await browserCall('mode', { mode: 'manual' });
    manualMode = true;
    $('#bTake').hidden = true;
    $('#bGive').hidden = false;
    bStatus('🖐 Você está no controle. Toque na tela para clicar; use o campo abaixo para digitar.');
  } catch (e) { bStatus('❌ ' + e.message, true); }
};
$('#bGive').onclick = async () => {
  if (!browserId) return;
  try {
    await browserCall('mode', { mode: 'ai' });
    manualMode = false;
    $('#bTake').hidden = false;
    $('#bGive').hidden = true;
    bStatus('🤖 Controle devolvido à IA.');
  } catch (e) { bStatus('❌ ' + e.message, true); }
};
$('#bGotoForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!browserId) return toast('Inicie o navegador primeiro.');
  const url = $('#bUrl').value.trim();
  if (!url) return;
  bStatus('⏳ Abrindo ' + url + '…');
  try {
    const st = await browserCall('goto', { url: /^https?:\/\//.test(url) ? url : 'https://' + url, manual: manualMode });
    bStatus('✅ ' + (st.title || st.url || 'Página aberta.'));
    refreshScreen();
  } catch (err) { bStatus('❌ ' + err.message, true); }
});
$('#bInstructForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  if (!browserId) return toast('Inicie o navegador primeiro.');
  const instruction = $('#bInstruction').value.trim();
  if (!instruction) return;
  bStatus('⏳ A IA está navegando e lendo a página…');
  try {
    const r = await browserCall('instruct', { instruction, ...byokPayload() });
    bStatus(r.summary);
    refreshScreen();
  } catch (err) {
    if (/sensível/.test(err.message) && confirm(err.message + '\n\nConfirmar mesmo assim?')) {
      try {
        const r = await browserCall('instruct', { instruction, confirmed: true, ...byokPayload() });
        bStatus(r.summary);
        refreshScreen();
        return;
      } catch (e2) { bStatus('❌ ' + e2.message, true); return; }
    }
    bStatus('❌ ' + err.message, true);
  }
});
$('#bScreen').addEventListener('click', async (e) => {
  if (!browserId || !manualMode) return;
  const rect = e.target.getBoundingClientRect();
  const x = Math.round((e.clientX - rect.left) / rect.width * 1280);
  const y = Math.round((e.clientY - rect.top) / rect.height * 800);
  try {
    await browserCall('act', { manual: true, action: { type: 'click', x, y } });
    setTimeout(refreshScreen, 600);
  } catch (err) { bStatus('❌ ' + err.message, true); }
});
$('#bTypeBtn').onclick = async () => {
  if (!browserId) return toast('Inicie o navegador primeiro.');
  const text = $('#bType').value;
  if (!text) return;
  try {
    await browserCall('act', { manual: true, action: { type: 'type', text } });
    $('#bType').value = '';
    setTimeout(refreshScreen, 600);
  } catch (e) { bStatus('❌ ' + e.message, true); }
};
$('#bEnter').onclick = async () => {
  if (!browserId) return;
  try {
    await browserCall('act', { manual: true, action: { type: 'key', key: 'Enter' } });
    setTimeout(refreshScreen, 800);
  } catch (e) { bStatus('❌ ' + e.message, true); }
};

/* ---------- Início ---------- */
async function init() {
  renderMessages();
  renderHistory();
  renderProjectLists();
  refreshStatus();
  checkHealth();
  try {
    presets = await api('/api/presets');
  } catch {
    presets = [{
      id: 'gemini', name: 'Google Gemini', badge: 'Grátis', type: 'gemini',
      baseUrl: 'https://generativelanguage.googleapis.com/v1beta',
      defaultModel: 'gemini-3.5-flash-lite',
      models: ['gemini-3.5-flash-lite', 'gemini-3.1-flash-lite', 'gemini-2.5-flash-lite', 'gemini-3.6-flash', 'gemini-3.8-flash', 'gemini-4-hydrogen'],
      docs: 'https://aistudio.google.com/apikey',
      hint: 'Chave gratuita no Google AI Studio, sem cartão.',
    }];
  }
  const grid = $('#presetGrid');
  grid.innerHTML = '';
  for (const p of presets) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'preset';
    btn.dataset.id = p.id;
    btn.innerHTML = `${p.badge ? `<span class="badge">${escapeHtml(p.badge)}</span>` : ''}<strong>${escapeHtml(p.name)}</strong><small>${escapeHtml(p.hint || '')}</small>`;
    btn.onclick = () => selectPreset(p);
    grid.append(btn);
  }
  syncKeyForm();
  if (!byok?.apiKey) {
    banner('Oi! Para eu conversar de verdade, cole sua chave gratuita do Gemini. É rapidinho e não pede cartão.', {
      info: true, actionLabel: 'Colar chave', onAction: () => showView('key'),
    });
  }
}
init();
