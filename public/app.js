/* RAEL.AI v0.3.2 — conversa, sites de verdade (ler/pesquisar/login), chave no aparelho (BYOK). */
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
  if ((name === 'web' || name === 'chat') && typeof refreshBrowserMirror === 'function') refreshBrowserMirror();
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
  if (!res.ok) {
    const err = new Error(body.error || `Erro ${res.status}. Tente de novo.`);
    err.code = body.code || '';
    err.retryUrl = body.retryUrl || '';
    err.sessionId = body.sessionId || '';
    err.recovered = Boolean(body.recovered);
    err.status = body.status || null;
    throw err;
  }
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
    $('#emptyHint').textContent = 'Pergunte qualquer coisa, cole um link para eu ler, ou peça “pesquise na web…”.';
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
function sourcesEl(sources) {
  const box = document.createElement('div');
  box.className = 'sources';
  const label = document.createElement('span');
  label.textContent = '🔗 Fontes acessadas:';
  box.append(label);
  for (const src of sources) {
    const a = document.createElement('a');
    a.href = src.url;
    a.target = '_blank';
    a.rel = 'noopener';
    a.textContent = src.title || src.url;
    a.title = src.url;
    box.append(a);
  }
  return box;
}
function bubbleEl(role, text, image, sources) {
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
  if (role === 'assistant') {
    span.className = 'md';
    span.innerHTML = window.RaelMarkdown ? RaelMarkdown.renderMarkdown(text || '') : escapeHtml(text || '');
  } else {
    span.textContent = text || '';
  }
  bubble.append(span);
  if (sources?.length) bubble.append(sourcesEl(sources));
  wrap.append(bubble);
  return { wrap, bubble, span };
}
function renderMessages() {
  const conv = currentConv();
  const box = $('#messages');
  box.innerHTML = '';
  for (const m of conv.messages) {
    box.append(bubbleEl(m.role, m.content, m.imageThumb, m.sources).wrap);
  }
  $('#emptyState').hidden = conv.messages.length > 0;
  if (conv.messages.length && typeof mountChatBrowserCardIfActive === 'function') mountChatBrowserCardIfActive();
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
  let sawBrowserSession = false;
  let scrollToBrowserCard = false;
  let chatSources = [];
  let sourcesBox = null;
  const renderSources = () => {
    if (!chatSources.length) return;
    if (sourcesBox) sourcesBox.remove();
    sourcesBox = sourcesEl(chatSources);
    bubble.append(sourcesBox);
    scrollDown();
  };

  const attempt = async () => {
    const res = await fetch('/api/chat', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', ...adminHeaders() },
      body: JSON.stringify({
        messages: history,
        webSessionId: sessionStorage.getItem('rael.webSession') || undefined,
        browserlessToken: store.get('browserlessToken', '') || undefined,
        browserSessionId: sessionStorage.getItem('rael.browserSession') || undefined,
        ...byokPayload(),
      }),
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
          span.className = 'md';
          span.innerHTML = window.RaelMarkdown ? RaelMarkdown.renderMarkdown(full) : escapeHtml(full);
          scrollDown();
        } else if (event === 'browser_session') {
          sawBrowserSession = true;
          setBrowserSession(data.sessionId, data.status);
          mountChatBrowserCard(bubble);
          scrollDown();
        } else if (event === 'browser_status') {
          sawBrowserSession = true;
          if (data.sessionId) setBrowserSession(data.sessionId, data.status);
          mountChatBrowserCard(bubble);
        } else if (event === 'browser_error') {
          sawBrowserSession = true;
          if (data.sessionId) setBrowserSession(data.sessionId, data.status);
          mountChatBrowserCard(bubble);
          showBrowserRetry(data.text, data.retryUrl);
          scrollDown();
        } else if (event === 'confirm') {
          const box = document.createElement('div');
          box.className = 'confirm-box';
          const label = document.createElement('p');
          label.textContent = '⚠️ ' + data.text;
          const row = document.createElement('div');
          row.className = 'btn-row';
          const yes = document.createElement('button');
          yes.className = 'btn warn';
          yes.textContent = 'Confirmar';
          const no = document.createElement('button');
          no.className = 'btn ghost';
          no.textContent = 'Não fazer';
          const answer = async (approved) => {
            yes.disabled = no.disabled = true;
            box.remove();
            await fetch('/api/chat/confirm', {
              method: 'POST', headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ confirmId: data.confirmId, approved }),
            }).catch(() => {});
          };
          yes.onclick = () => answer(true);
          no.onclick = () => answer(false);
          row.append(yes, no);
          box.append(label, row);
          bubble.append(box);
          scrollDown();
        } else if (event === 'need_user') {
          sawBrowserSession = true;
          if (data.sessionId) setBrowserSession(data.sessionId, data.status);
          mountChatBrowserCard(bubble);
          setBrowserMessage('🖐 Você está no controle. Toque na tela para clicar e digitar direto no site.');
          scrollToBrowserCard = true;
        } else if (event === 'sources') {
          chatSources = data.sources || chatSources;
          renderSources();
        } else if (event === 'status' && !full) {
          waitText = data.text;
          renderWait();
        } else if (event === 'done') {
          full = data.text || full;
          if (data.needUser) scrollToBrowserCard = true;
          if (data.browserSessionId) {
            sawBrowserSession = true;
            setBrowserSession(data.browserSessionId, data.browserStatus);
            mountChatBrowserCard(bubble);
          }
          if (data.sources?.length) { chatSources = data.sources; renderSources(); }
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
          throw Object.assign(new Error(data.text), { code: data.code, retryUrl: data.retryUrl || '', sessionId: data.browserSessionId || '', status: data.browserStatus || null });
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
      if (networkish && !full && !sawBrowserSession && !chatAbort.signal.aborted) {
        waitText = 'O servidor gratuito estava dormindo, acordando ele para você…';
        renderWait();
        await new Promise(r => setTimeout(r, 8000));
        await attempt();
      } else throw e;
    }
    if (!full.trim()) throw new Error('A IA respondeu vazio. Tente de novo.');
    span.className = 'md';
    span.innerHTML = window.RaelMarkdown ? RaelMarkdown.renderMarkdown(full) : escapeHtml(full);
    if (modelNote) {
      const meta = document.createElement('div');
      meta.className = 'meta';
      meta.textContent = modelNote;
      bubble.append(meta);
    }
    conv.messages.push({ role: 'assistant', content: full, ...(chatSources.length ? { sources: chatSources } : {}) });
    saveConvs();
  } catch (e) {
    if (e.name === 'AbortError') {
      if (full) {
        span.className = 'md';
        span.innerHTML = window.RaelMarkdown ? RaelMarkdown.renderMarkdown(full) : escapeHtml(full);
      } else span.textContent = 'Parei por aqui.';
      if (full) { conv.messages.push({ role: 'assistant', content: full }); saveConvs(); }
    } else {
      wrap.className = 'msg error';
      span.textContent = '⚠️ ' + e.message;
      const needsKey = e.code === 'no_key' || e.code === 'invalid_key';
      const browserRetry = String(e.code || '').startsWith('browser_');
      const canRetry = ['all_models_busy', 'provider_down', 'rate_limit', 'timeout', 'network'].includes(e.code);
      if (browserRetry) {
        if (e.sessionId) setBrowserSession(e.sessionId, e.status);
        mountChatBrowserCard(bubble);
        showBrowserRetry(e.message, e.retryUrl);
      }
      banner(e.message, needsKey
        ? { actionLabel: 'Abrir Chave de IA', onAction: () => showView('key') }
        : browserRetry
          ? { actionLabel: 'Tentar de novo', onAction: () => recoverBrowser(e.retryUrl) }
          : canRetry
            ? { actionLabel: 'Tentar de novo', onAction: () => { wrap.remove(); sendChat(text, { retry: true }); } }
            : {});
    }
  } finally {
    clearInterval(waitTimer);
    $('#sendBtn').hidden = false;
    $('#stopBtn').hidden = true;
    chatAbort = null;
    if (scrollToBrowserCard && chatBrowserCard) {
      chatBrowserCard.scrollIntoView({ behavior: 'smooth', block: 'start' });
    } else {
      scrollDown();
    }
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
  ['byok', 'conversations', 'currentId', 'projects', 'adminToken', 'modelCooldown', 'browserlessToken'].forEach(k => store.del(k));
  const webSid = sessionStorage.getItem('rael.webSession');
  if (webSid) { fetch('/api/web/session/end', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ sessionId: webSid }) }).catch(() => {}); sessionStorage.removeItem('rael.webSession'); }
  if (typeof stopBrowser === 'function') stopBrowser();
  else sessionStorage.removeItem('rael.browserSession');
  if ($('#browserlessToken')) $('#browserlessToken').value = '';
  refreshBrowserlessUi();
  byok = null; conversations = []; currentId = null; projects = [];
  $('#keyInput').value = '';
  refreshStatus(); renderMessages(); renderProjectLists(); renderHistory();
  toast('Tudo apagado deste aparelho.');
};


/* ---------- Acessar sites (ler, login simples, sessão temporária) ---------- */
let webHistory = [];
let webHistoryIndex = -1;
let webCurrentUrl = '';

function webStatus(text, kind = '') {
  const el = $('#webStatus');
  el.hidden = !text;
  el.className = 'result' + (kind ? ' ' + kind : '');
  el.textContent = text;
}
function refreshWebNav() {
  $('#webBack').disabled = webHistoryIndex <= 0;
  $('#webForward').disabled = webHistoryIndex >= webHistory.length - 1;
  $('#webReload').disabled = !webCurrentUrl;
}
function refreshSessionBar(host) {
  const bar = $('#webSessionBar');
  const has = Boolean(sessionStorage.getItem('rael.webSession'));
  bar.hidden = !has;
  if (has) {
    $('#webSessionText').textContent = host
      ? `🔐 Sessão ativa em ${host} (só cookies, na memória por ~30 min).`
      : '🔐 Sessão de site ativa (só cookies, na memória por ~30 min).';
  }
}

function renderWebPage(page) {
  webCurrentUrl = page.finalUrl || page.url || '';
  $('#webUrl').value = webCurrentUrl;
  refreshWebNav();
  refreshSessionBar(page.loggedHost);
  const box = $('#webPage');
  box.innerHTML = '';

  const card = document.createElement('div');
  card.className = 'card web-page';
  const title = document.createElement('h3');
  title.textContent = page.title || webCurrentUrl;
  const urlLine = document.createElement('p');
  urlLine.className = 'muted small web-url';
  const ext = document.createElement('a');
  ext.href = webCurrentUrl;
  ext.target = '_blank';
  ext.rel = 'noopener';
  ext.textContent = webCurrentUrl;
  urlLine.append(ext);
  card.append(title, urlLine);

  if (page.note) {
    const note = document.createElement('p');
    note.className = 'result ' + (page.loginOk ? 'ok' : '');
    note.textContent = (page.needsLogin || page.captcha ? '⚠️ ' : '') + page.note;
    card.append(note);
  }

  // Formulário de login detectado: o próprio Israel preenche.
  const loginForm = (page.forms || []).find(f => f.isLogin);
  if (loginForm) {
    const form = document.createElement('form');
    form.className = 'login-form';
    const head = document.createElement('h4');
    head.textContent = '🔐 Login neste site';
    const warn = document.createElement('p');
    warn.className = 'muted small';
    warn.textContent = 'Preencha aqui: sua senha vai direto para o site e nunca fica guardada. Só os cookies da sessão ficam na memória por ~30 minutos.';
    form.append(head, warn);
    const inputs = {};
    for (const field of loginForm.fields) {
      if (field.type === 'hidden') { inputs[field.name] = { value: field.value }; continue; }
      const label = document.createElement('label');
      label.className = 'field';
      label.textContent = field.type === 'password' ? 'Senha' : (field.label || field.name);
      const input = document.createElement('input');
      input.type = field.type === 'password' ? 'password'
        : field.type === 'email' ? 'email'
        : field.type === 'checkbox' ? 'checkbox' : 'text';
      input.name = field.name;
      input.placeholder = field.placeholder || '';
      input.autocomplete = field.type === 'password' ? 'current-password' : 'username';
      if (field.type === 'checkbox') input.checked = Boolean(field.checked);
      if (field.required && field.type !== 'checkbox') input.required = true;
      label.append(input);
      form.append(label);
      inputs[field.name] = input;
    }
    const submit = document.createElement('button');
    submit.className = 'btn primary big block';
    submit.textContent = loginForm.submitLabel || 'Entrar';
    form.append(submit);
    form.addEventListener('submit', async (e) => {
      e.preventDefault();
      const fields = {};
      for (const field of loginForm.fields) {
        const el = inputs[field.name];
        fields[field.name] = field.type === 'checkbox' ? (el.checked ? 'on' : '') : el.value;
      }
      submit.disabled = true;
      submit.textContent = 'Entrando…';
      webStatus('⏳ Enviando o login direto para o site…');
      try {
        const result = await api('/api/web/login', {
          method: 'POST',
          body: JSON.stringify({
            sessionId: sessionStorage.getItem('rael.webSession') || undefined,
            action: loginForm.action,
            method: loginForm.method,
            pageUrl: webCurrentUrl,
            fields,
          }),
        });
        if (result.sessionId) sessionStorage.setItem('rael.webSession', result.sessionId);
        // Apaga a senha da tela imediatamente.
        form.querySelectorAll('input[type="password"]').forEach(i => { i.value = ''; });
        pushWebHistory(result.finalUrl);
        renderWebPage(result);
        webStatus(result.loginOk ? '✅ Você entrou! As próximas páginas deste site já abrem logadas.' : '⚠️ O site voltou para a tela de login. Veja o aviso abaixo.', result.loginOk ? 'ok' : 'err');
      } catch (err) {
        webStatus('❌ ' + err.message, 'err');
      } finally {
        submit.disabled = false;
        submit.textContent = loginForm.submitLabel || 'Entrar';
      }
    });
    card.append(form);
  }

  if (page.text?.trim()) {
    const textBox = document.createElement('div');
    textBox.className = 'web-text';
    for (const paragraph of page.text.split('\n')) {
      if (!paragraph.trim()) continue;
      const pEl = document.createElement('p');
      pEl.textContent = paragraph;
      textBox.append(pEl);
    }
    card.append(textBox);
  }

  const askBtn = document.createElement('button');
  askBtn.className = 'btn primary block';
  askBtn.textContent = '⚡ Perguntar à RAEL.AI sobre esta página';
  askBtn.onclick = () => {
    showView('chat');
    input.value = 'Leia e resuma este site para mim: ' + webCurrentUrl;
    autoGrow();
    $('#composer').requestSubmit();
  };
  card.append(askBtn);
  box.append(card);

  if (page.links?.length) {
    const linksCard = document.createElement('div');
    linksCard.className = 'card';
    const h = document.createElement('h3');
    h.textContent = 'Links desta página';
    linksCard.append(h);
    const list = document.createElement('div');
    list.className = 'web-links';
    for (const link of page.links.slice(0, 40)) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'web-link';
      btn.textContent = link.text;
      btn.title = link.url;
      btn.onclick = () => openWebUrl(link.url);
      list.append(btn);
    }
    linksCard.append(list);
    box.append(linksCard);
  }
  box.scrollIntoView({ behavior: 'smooth', block: 'start' });
}

function pushWebHistory(url) {
  if (!url || webHistory[webHistoryIndex] === url) { refreshWebNav(); return; }
  webHistory = webHistory.slice(0, webHistoryIndex + 1);
  webHistory.push(url);
  webHistoryIndex = webHistory.length - 1;
  refreshWebNav();
}

async function openWebUrl(url, { push = true } = {}) {
  const target = String(url || '').trim();
  if (!target) { toast('Cole o endereço do site primeiro 🙂'); return; }
  const btn = $('#webOpenBtn');
  btn.disabled = true;
  webStatus('⏳ Abrindo o site… (se o servidor estava dormindo, pode levar até 1 minuto)');
  try {
    const page = await api('/api/web/fetch', {
      method: 'POST',
      body: JSON.stringify({
        url: target,
        sessionId: sessionStorage.getItem('rael.webSession') || undefined,
      }),
    });
    if (page.sessionId) sessionStorage.setItem('rael.webSession', page.sessionId);
    if (push) pushWebHistory(page.finalUrl);
    renderWebPage(page);
    webStatus(page.needsLogin
      ? '🔐 Este site pede login — preencha o formulário abaixo para eu ler já logado.'
      : '✅ Site aberto e lido.', page.needsLogin ? '' : 'ok');
  } catch (e) {
    webStatus('❌ ' + e.message, 'err');
  } finally {
    btn.disabled = false;
    refreshWebNav();
  }
}

$('#webForm').addEventListener('submit', (e) => {
  e.preventDefault();
  openWebUrl($('#webUrl').value);
});
$('#webBack').onclick = () => {
  if (webHistoryIndex > 0) { webHistoryIndex--; openWebUrl(webHistory[webHistoryIndex], { push: false }); }
};
$('#webForward').onclick = () => {
  if (webHistoryIndex < webHistory.length - 1) { webHistoryIndex++; openWebUrl(webHistory[webHistoryIndex], { push: false }); }
};
$('#webReload').onclick = () => { if (webCurrentUrl) openWebUrl(webCurrentUrl, { push: false }); };
$('#webEndSession').onclick = async () => {
  const sid = sessionStorage.getItem('rael.webSession');
  try {
    await api('/api/web/session/end', { method: 'POST', body: JSON.stringify({ sessionId: sid }) });
  } catch { /* sessão já expirada */ }
  sessionStorage.removeItem('rael.webSession');
  refreshSessionBar();
  webStatus('✅ Sessão do site encerrada e cookies apagados da memória.', 'ok');
  toast('Sessão do site encerrada.');
};
refreshSessionBar();
refreshWebNav();

/* ---------- Navegador real espelhado (chat + aba Sites, mesma sessão) ---------- */
let browserId = sessionStorage.getItem('rael.browserSession') || null;
let browserStatus = null;
let browserTimer = null;
let browserCountdownTimer = null;
let browserPolling = false;
let browserBusy = false;
let browserFailed = false;
let browserMessage = '';
let browserRetryUrl = '';
let browserScreenshotUrl = '';
let lastBrowserUrl = '';
let lastRecoveryCount = 0;
let manualMode = false;
let browserGestureActive = false;
let browserScreenshotBusy = false;
let browserScreenshotPending = false;
let browserActionQueue = Promise.resolve();
let remoteFocusedField = null;
let chatBrowserCard = null;
const browserCards = new Set();

function refreshBrowserlessUi() {
  const has = Boolean(store.get('browserlessToken', ''));
  $('#browserlessMissing').hidden = has;
  const st = $('#browserlessStatus');
  st.hidden = !has;
  if (has) {
    st.className = 'result ok';
    st.textContent = '✅ Token salvo neste aparelho. Peça no chat ou abra o navegador na aba Sites — a tela aparece espelhada na conversa.';
  }
}
$('#browserlessToken').value = store.get('browserlessToken', '');
$('#browserlessShow').onclick = () => {
  const field = $('#browserlessToken');
  const showing = field.type === 'text';
  field.type = showing ? 'password' : 'text';
  $('#browserlessShow').textContent = showing ? 'Mostrar' : 'Esconder';
};
$('#saveBrowserlessBtn').onclick = () => {
  const token = $('#browserlessToken').value.trim();
  if (!token) { toast('Cole o token do Browserless primeiro 🙂'); return; }
  store.set('browserlessToken', token);
  refreshBrowserlessUi();
  toast('✅ Token salvo! Peça no chat ou abra na aba Sites.');
};
refreshBrowserlessUi();

function browserToken() { return store.get('browserlessToken', ''); }
function normalizeBrowserUrl(url) {
  const value = String(url || '').trim();
  if (!value) return '';
  return /^https?:\/\//i.test(value) ? value : 'https://' + value;
}
function browserStateText() {
  if (!browserId) return 'desligado';
  if (browserBusy || browserStatus?.state === 'recovering' || browserStatus?.state === 'starting') return '⏳ ligando/reiniciando…';
  if (browserFailed || browserStatus?.state === 'failed') return '⚠️ sessão fechada';
  const secs = browserStatus?.remoteExpiresAt
    ? Math.max(0, Math.ceil((browserStatus.remoteExpiresAt - Date.now()) / 1000))
    : browserStatus?.secondsRemaining;
  const countdown = Number.isFinite(secs) ? ` · sessão gratuita ~${secs}s` : '';
  if (browserStatus?.blocker === 'captcha' || browserStatus?.captcha) {
    const warn = Number.isFinite(secs) && secs <= 30 ? ' ⚠️ vai reiniciar já já' : '';
    return '🧩 captcha na tela — você resolve, eu espero' + countdown + warn;
  }
  return (manualMode ? '🖐 você está no controle' : '🤖 IA no controle') + countdown;
}
function setBrowserMessage(text) {
  browserMessage = text || '';
  renderBrowserCards();
}
function showBrowserRetry(text, retryUrl = '') {
  browserFailed = true;
  browserRetryUrl = retryUrl || browserStatus?.retryUrl || lastBrowserUrl || '';
  if (browserRetryUrl) lastBrowserUrl = browserRetryUrl;
  browserMessage = text || 'A sessão gratuita fechou. Toque em “Tentar de novo” que eu reabro na mesma página.';
  renderBrowserCards();
}
function setBrowserSession(id, status = null) {
  if (id) {
    browserId = id;
    sessionStorage.setItem('rael.browserSession', id);
  }
  if (status) setBrowserStatus(status);
  else renderBrowserCards();
  startBrowserPolling();
}
function setBrowserStatus(status, message = '') {
  if (!status) { renderBrowserCards(); return; }
  browserStatus = status;
  browserId = status.id || browserId;
  if (browserId) sessionStorage.setItem('rael.browserSession', browserId);
  manualMode = status.mode === 'manual';
  browserFailed = status.state === 'failed';
  const url = status.url && status.url !== 'about:blank' ? status.url : status.retryUrl;
  if (url) lastBrowserUrl = url;
  if (status.notice && status.recoveryCount > lastRecoveryCount) {
    lastRecoveryCount = status.recoveryCount;
    browserMessage = '✅ ' + status.notice;
    toast(status.notice);
  } else if (message) {
    browserMessage = message;
  } else if (!browserFailed && status.notice && !browserMessage) {
    browserMessage = status.notice;
  }
  renderBrowserCards();
  startBrowserPolling();
}
function clearBrowserSession(message = '') {
  browserId = null;
  browserStatus = null;
  manualMode = false;
  browserFailed = false;
  browserRetryUrl = '';
  remoteFocusedField = null;
  sessionStorage.removeItem('rael.browserSession');
  if (message) browserMessage = message;
  renderBrowserCards();
}
async function browserApi(path, body) {
  if (!browserId) throw new Error('O navegador ainda não está aberto.');
  const token = browserToken();
  if (body === undefined) {
    return api(`/api/browser/${browserId}/${path}`, {
      headers: token ? { 'x-browserless-token': token } : {},
    });
  }
  return api(`/api/browser/${browserId}/${path}`, {
    method: 'POST',
    body: JSON.stringify({ ...body, ...(token ? { browserlessToken: token } : {}) }),
  });
}
function handleBrowserError(error, { quiet = false } = {}) {
  if (error?.status) setBrowserStatus(error.status);
  const retryUrl = error?.retryUrl || browserStatus?.retryUrl || lastBrowserUrl;
  if (['browser_session_recovery_failed', 'browser_session_closed', 'browser_session_expired', 'browser_session_missing'].includes(error?.code)) {
    showBrowserRetry(error.message, retryUrl);
    if (error.code === 'browser_session_missing' || error.code === 'browser_session_expired') {
      const keepUrl = retryUrl;
      clearBrowserSession(error.message);
      lastBrowserUrl = keepUrl;
      browserFailed = true;
      browserRetryUrl = keepUrl;
      renderBrowserCards();
    }
  } else {
    browserMessage = '❌ ' + (error?.message || 'Algo deu errado no navegador. Tente de novo.');
    renderBrowserCards();
  }
  if (!quiet) toast(error?.message || 'Algo deu errado no navegador.');
}

async function startBrowser(url = '') {
  const token = browserToken();
  const targetUrl = normalizeBrowserUrl(url || lastBrowserUrl);
  if (!token) {
    browserMessage = '⚠️ Falta o token gratuito do Browserless. Cole em Ajustes → Navegador real (conta gratuita sem cartão).';
    renderBrowserCards();
    showView('settings');
    return null;
  }
  browserBusy = true;
  browserFailed = false;
  browserMessage = '⏳ Ligando o Chrome real…';
  renderBrowserCards();
  try {
    const status = await api('/api/browser/start', {
      method: 'POST',
      body: JSON.stringify({ browserlessToken: token, ...(targetUrl ? { url: targetUrl } : {}) }),
    });
    setBrowserStatus(status, targetUrl ? '✅ Navegador aberto na página.' : '✅ Navegador real ligado! Abra um endereço ou peça algo no chat.');
    await refreshBrowserScreenshot();
    return status;
  } catch (e) {
    handleBrowserError(e);
    return null;
  } finally {
    browserBusy = false;
    renderBrowserCards();
  }
}
async function recoverBrowser(url = '') {
  const targetUrl = normalizeBrowserUrl(url || browserRetryUrl || lastBrowserUrl);
  if (!browserId) return startBrowser(targetUrl);
  browserBusy = true;
  browserMessage = '⏳ Reabrindo a sessão na mesma página…';
  renderBrowserCards();
  try {
    const status = await browserApi('recover', { url: targetUrl || undefined });
    browserFailed = false;
    browserRetryUrl = '';
    setBrowserStatus(status, '✅ Sessão reaberta na mesma página.');
    await refreshBrowserScreenshot();
    return status;
  } catch (e) {
    if (e.code === 'browser_session_missing' || e.code === 'browser_session_expired') {
      clearBrowserSession();
      return startBrowser(targetUrl);
    }
    handleBrowserError(e);
    return null;
  } finally {
    browserBusy = false;
    renderBrowserCards();
  }
}
async function stopBrowser() {
  const id = browserId;
  try {
    if (id) await browserApi('stop', {});
  } catch { /* já fechou */ }
  clearBrowserSession('Navegador encerrado. Isso economiza sua cota gratuita.');
}
async function browserMode(mode) {
  if (!browserId) { toast('Abra o navegador primeiro.'); return; }
  try {
    if (browserFailed) await recoverBrowser();
    const status = await browserApi('mode', { mode });
    if (mode !== 'manual') remoteFocusedField = null;
    setBrowserStatus(status, mode === 'manual'
      ? '🖐 Você está no controle: toque para clicar, arraste para rolar e toque num campo para digitar.'
      : '🤖 Controle devolvido pra IA. Peça algo no chat.');
    await refreshBrowserScreenshot();
  } catch (e) { handleBrowserError(e); }
}
async function browserGoto(url) {
  const targetUrl = normalizeBrowserUrl(url);
  if (!targetUrl) { toast('Digite o endereço do site.'); return; }
  lastBrowserUrl = targetUrl;
  if (!browserId) { await startBrowser(targetUrl); return; }
  browserBusy = true;
  browserMessage = '⏳ Abrindo ' + targetUrl + '…';
  renderBrowserCards();
  try {
    const status = await browserApi('goto', { url: targetUrl, manual: manualMode });
    setBrowserStatus(status, '✅ ' + (status.title || status.url || 'Página aberta.'));
    await refreshBrowserScreenshot();
  } catch (e) { handleBrowserError(e); }
  finally { browserBusy = false; renderBrowserCards(); }
}
function enqueueBrowserAction(task) {
  const run = browserActionQueue.then(task, task);
  // A fila nunca pode travar por causa de uma ação que falhou.
  browserActionQueue = run.catch(() => {});
  return run;
}
async function browserAct(action, { manual = manualMode, message = '', quiet = false, refreshDelay = 90 } = {}) {
  if (!browserId) { toast('Abra o navegador primeiro.'); return null; }
  return enqueueBrowserAction(async () => {
    try {
      const status = await browserApi('act', { manual, action });
      if (status?.actionResult?.focused) remoteFocusedField = status.actionResult.focused;
      if (quiet) {
        browserStatus = status;
        browserId = status.id || browserId;
        manualMode = status.mode === 'manual';
        browserFailed = status.state === 'failed';
        if (status.url && status.url !== 'about:blank') lastBrowserUrl = status.url;
        renderBrowserCards();
      } else {
        setBrowserStatus(status, message);
      }
      if (refreshDelay !== null) setTimeout(refreshBrowserScreenshot, refreshDelay);
      return status;
    } catch (e) {
      if (e?.code === 'no_focused_field') remoteFocusedField = { focused: false, editable: false };
      handleBrowserError(e, { quiet });
      if (refreshDelay !== null) setTimeout(refreshBrowserScreenshot, refreshDelay);
      return null;
    }
  });
}
async function browserInstruct(instruction) {
  if (!browserId) { toast('Abra o navegador primeiro.'); return; }
  if (!byok?.apiKey) { setBrowserMessage('❌ Cole sua chave de IA primeiro (tela Chave IA).'); showView('key'); return; }
  try {
    if (manualMode) setBrowserStatus(await browserApi('mode', { mode: 'ai' }));
    browserBusy = true;
    browserMessage = '⏳ A IA está trabalhando no site… acompanhe pela tela ao vivo.';
    renderBrowserCards();
    const result = await browserApi('instruct', { instruction, ...byokPayload() });
    if (result.status) setBrowserStatus(result.status);
    browserMessage = (result.needUser ? '🖐 ' : '✅ ') + result.summary;
    if (result.needUser && !manualMode) await browserMode('manual');
    renderBrowserCards();
    await refreshBrowserScreenshot();
  } catch (e) {
    if (/sensível|confirm/i.test(e.message) && confirm(e.message + '\n\nConfirmar mesmo assim?')) {
      try {
        const result = await browserApi('instruct', { instruction, confirmed: true, ...byokPayload() });
        if (result.status) setBrowserStatus(result.status);
        browserMessage = result.summary;
        renderBrowserCards();
        await refreshBrowserScreenshot();
        return;
      } catch (e2) { handleBrowserError(e2); return; }
    }
    handleBrowserError(e);
  } finally {
    browserBusy = false;
    renderBrowserCards();
  }
}

async function refreshBrowserScreenshot() {
  if (!browserId || browserGestureActive) return;
  if (browserScreenshotBusy) { browserScreenshotPending = true; return; }
  browserScreenshotBusy = true;
  try {
    const token = browserToken();
    const res = await fetch(`/api/browser/${browserId}/screenshot`, {
      headers: token ? { 'x-browserless-token': token } : {},
    });
    if (!res.ok) {
      const body = await res.json().catch(() => ({}));
      const err = new Error(body.error || 'Não consegui espelhar a tela agora. Tente de novo.');
      err.code = body.code || '';
      err.retryUrl = body.retryUrl || '';
      err.status = body.status || null;
      throw err;
    }
    const blob = await res.blob();
    const old = browserScreenshotUrl;
    browserScreenshotUrl = URL.createObjectURL(blob);
    if (old.startsWith('blob:')) URL.revokeObjectURL(old);
    renderBrowserCards();
  } catch (e) {
    handleBrowserError(e, { quiet: true });
  } finally {
    browserScreenshotBusy = false;
    if (browserScreenshotPending) {
      browserScreenshotPending = false;
      setTimeout(refreshBrowserScreenshot, 60);
    }
  }
}
let browserMirrorTick = 0;
async function refreshBrowserMirror() {
  renderBrowserCards();
  if (!browserId || browserPolling) return;
  browserPolling = true;
  try {
    browserMirrorTick += 1;
    const inCaptcha = browserStatus?.blocker === 'captcha' || browserStatus?.captcha;
    // Durante o captcha: só espelhar a tela (leve, sem observar/recarregar a
    // página nem forçar recuperação). O estado é conferido de vez em quando.
    if (!inCaptcha || browserMirrorTick % 6 === 0) {
      const status = await browserApi('status');
      setBrowserStatus(status);
    }
    await refreshBrowserScreenshot();
  } catch (e) {
    handleBrowserError(e, { quiet: true });
  } finally {
    browserPolling = false;
  }
}
function browserMirrorVisible() {
  const chatVisible = $('#view-chat')?.classList.contains('active')
    && chatBrowserCard && document.contains(chatBrowserCard);
  const sitesVisible = $('#view-web')?.classList.contains('active');
  return Boolean(chatVisible || sitesVisible);
}
function startBrowserPolling() {
  if (!browserTimer) {
    browserTimer = setInterval(() => {
      if (browserId && browserMirrorVisible() && !browserGestureActive) refreshBrowserMirror();
    }, 800);
  }
  if (!browserCountdownTimer) {
    browserCountdownTimer = setInterval(() => {
      for (const card of browserCards) {
        if (card._refs?.state) card._refs.state.textContent = browserStateText();
      }
    }, 1000);
  }
}

function makeEl(tag, className = '', text = '') {
  const el = document.createElement(tag);
  if (className) el.className = className;
  if (text) el.textContent = text;
  return el;
}
function createBrowserCard(kind = 'sites') {
  const card = makeEl('section', 'browser-live-card');
  card.dataset.browserCard = kind;
  card.setAttribute('aria-label', 'Navegador real ao vivo');

  const head = makeEl('div', 'browser-live-head');
  const title = makeEl('strong', '', '🧭 Navegador real ao vivo');
  const state = makeEl('span', 'browser-live-state', 'desligado');
  head.append(title, state);

  const urlForm = makeEl('form', 'browser-url-form');
  const back = makeEl('button', 'btn ghost browser-nav-btn', '←');
  back.type = 'button'; back.title = 'Voltar'; back.setAttribute('aria-label', 'Voltar');
  const forward = makeEl('button', 'btn ghost browser-nav-btn', '→');
  forward.type = 'button'; forward.title = 'Avançar'; forward.setAttribute('aria-label', 'Avançar');
  const reload = makeEl('button', 'btn ghost browser-nav-btn', '↻');
  reload.type = 'button'; reload.title = 'Recarregar'; reload.setAttribute('aria-label', 'Recarregar');
  const urlInput = makeEl('input', 'browser-url-input');
  urlInput.placeholder = 'https://exemplo.com';
  urlInput.inputMode = 'url';
  urlInput.autocomplete = 'off';
  urlInput.setAttribute('aria-label', 'Endereço do site');
  const openUrl = makeEl('button', 'btn', 'Abrir');
  urlForm.append(back, forward, reload, urlInput, openUrl);

  const screenStage = makeEl('div', 'browser-screen-stage');
  screenStage.hidden = true;
  const screen = makeEl('img', 'browser-screen browser-live-screen');
  screen.alt = 'Tela ao vivo do navegador real. No controle manual, toque para clicar e arraste para rolar.';
  screen.draggable = false;
  const touchMarker = makeEl('span', 'browser-touch-marker');
  touchMarker.hidden = true;
  const gestureHint = makeEl('span', 'browser-gesture-hint', '👆 toque = clicar · arraste = rolar');
  screenStage.append(screen, touchMarker, gestureHint);

  const statusText = makeEl('p', 'result browser-live-status', 'Navegador desligado.');
  const captchaHint = makeEl('p', 'browser-captcha-hint',
    '🧩 Captcha: o site desconfiou porque este navegador fica num servidor, não no seu celular. Selecione as imagens e toque em “Verificar” na tela acima. Não feche esta tela — eu congelei a automação e continuo depois que você devolver o controle.');
  captchaHint.hidden = true;
  captchaHint.setAttribute('aria-live', 'polite');

  const actions = makeEl('div', 'browser-live-actions');
  const open = makeEl('button', 'btn primary big', '▶ Abrir navegador real');
  open.type = 'button';
  const take = makeEl('button', 'btn warn big', '🖐 Assumir controle');
  take.type = 'button';
  const give = makeEl('button', 'btn primary big', '🤖 Devolver pra IA');
  give.type = 'button';
  const retry = makeEl('button', 'btn primary big', '↻ Tentar de novo');
  retry.type = 'button';
  const stop = makeEl('button', 'btn danger-ghost big', '⏹ Encerrar');
  stop.type = 'button';
  actions.append(open, take, give, retry, stop);

  const typeForm = makeEl('form', 'browser-type-form');
  const typeInput = makeEl('input', 'browser-type-input');
  typeInput.type = 'password';
  typeInput.placeholder = 'Digitar na página';
  typeInput.autocomplete = 'off';
  typeInput.setAttribute('aria-label', 'Digitar na página');
  typeInput.enterKeyHint = 'enter';
  typeInput.autocapitalize = 'off';
  typeInput.spellcheck = false;
  const showType = makeEl('button', 'btn ghost', 'Mostrar');
  showType.type = 'button';
  const backspaceBtn = makeEl('button', 'btn', '⌫ Apagar');
  backspaceBtn.type = 'button';
  backspaceBtn.setAttribute('aria-label', 'Apagar na página');
  const typeBtn = makeEl('button', 'btn', '⌨ Digitar agora');
  typeBtn.type = 'button';
  const enterBtn = makeEl('button', 'btn primary', 'Enter ⏎');
  enterBtn.type = 'button';
  const typeStatus = makeEl('p', 'browser-type-status', 'Toque num campo da página para digitar.');
  typeStatus.setAttribute('aria-live', 'polite');
  typeForm.append(typeInput, showType, backspaceBtn, typeBtn, enterBtn);

  const refreshScreen = makeEl('button', 'btn big browser-refresh-screen', '↻ Atualizar tela');
  refreshScreen.type = 'button';
  const scrollRow = makeEl('div', 'btn-row browser-scroll-row');
  const scrollUp = makeEl('button', 'btn ghost', '⬆ Rolar para cima');
  scrollUp.type = 'button';
  const scrollDownBtn = makeEl('button', 'btn ghost', '⬇ Rolar para baixo');
  scrollDownBtn.type = 'button';
  scrollRow.append(scrollUp, scrollDownBtn);

  const instructDetails = makeEl('details', 'browser-instruct');
  const instructSummary = makeEl('summary', '', 'Pedir à IA neste site');
  const instructForm = makeEl('form', 'browser-instruct-form');
  const instructInput = makeEl('input', 'browser-instruct-input');
  instructInput.placeholder = 'Ex.: procure fone bluetooth e me diga o menor preço';
  instructInput.autocomplete = 'off';
  const instructBtn = makeEl('button', 'btn primary', 'Pedir à IA');
  instructForm.append(instructInput, instructBtn);
  instructDetails.append(instructSummary, instructForm);

  const tabs = makeEl('div', 'web-links browser-tabs');
  const hint = makeEl('p', 'muted small browser-live-hint');

  card.append(head, urlForm, actions, captchaHint, screenStage, refreshScreen, statusText, typeForm, typeStatus, scrollRow, instructDetails, tabs, hint);
  card._refs = {
    state, urlForm, back, forward, reload, urlInput, screenStage, screen, touchMarker, gestureHint, statusText,
    open, take, give, retry, stop, captchaHint, refreshScreen, typeForm, typeInput, showType, backspaceBtn, typeBtn, enterBtn, typeStatus,
    scrollRow, scrollUp, scrollDownBtn, instructDetails, tabs, hint,
  };
  browserCards.add(card);

  open.onclick = () => startBrowser(urlInput.value);
  retry.onclick = () => recoverBrowser(browserRetryUrl || urlInput.value);
  take.onclick = () => browserMode('manual');
  give.onclick = () => browserMode('ai');
  stop.onclick = () => stopBrowser();
  // Atualizar tela = só novo screenshot; nunca recarrega a página (recarregar
  // no meio do captcha faz o site pedir tudo de novo e dá erro).
  refreshScreen.onclick = () => refreshBrowserScreenshot();
  urlForm.addEventListener('submit', (e) => {
    e.preventDefault();
    browserGoto(urlInput.value);
  });
  back.onclick = () => browserAct({ type: 'back' });
  forward.onclick = () => browserAct({ type: 'forward' });
  reload.onclick = () => browserAct({ type: 'reload' });
  const touch = window.RaelBrowserTouch || {};
  let gesture = null;
  let sentTypeValue = '';
  let composing = false;
  let typeSyncQueued = false;
  let suppressNextClick = false;

  const setTypeStatus = (text, isError = false) => {
    typeStatus.textContent = text;
    typeStatus.classList.toggle('err', isError);
  };
  const clearLocalType = () => {
    typeInput.value = '';
    sentTypeValue = '';
    typeInput.type = 'password';
    showType.textContent = 'Mostrar';
  };
  const requireManualForType = () => {
    if (!browserId) { toast('Abra o navegador primeiro.'); return false; }
    if (!manualMode) {
      browserMessage = '🖐 Toque em “Assumir controle” antes de digitar na página.';
      renderBrowserCards();
      take.focus();
      return false;
    }
    return true;
  };
  const focusTypeInput = () => {
    if (!requireManualForType()) return;
    typeInput.focus({ preventScroll: false });
    setTypeStatus(remoteFocusedField?.editable
      ? '⌨ Digitando na página… cada letra vai direto para o campo do site.'
      : '⌨ Toque primeiro no campo da página; depois digite aqui.');
  };

  const syncTypeToPage = async () => {
    if (typeSyncQueued) return;
    typeSyncQueued = true;
    try {
      // Reavalia até o campo local parar de mudar (digitação rápida/acento).
      for (;;) {
        const current = typeInput.value;
        if (current === sentTypeValue) break;
        if (!requireManualForType()) break;
        const diff = touch.diffText
          ? touch.diffText(sentTypeValue, current)
          : { backspaces: sentTypeValue.length, insert: current };
        let ok = true;
        for (let i = 0; i < diff.backspaces; i += 1) {
          const result = await browserAct(
            { type: 'key', key: 'Backspace', requireFocused: true },
            { manual: true, quiet: true, refreshDelay: null },
          );
          if (!result) { ok = false; break; }
        }
        if (ok && diff.insert) {
          const result = await browserAct(
            { type: 'type', text: diff.insert, requireFocused: true },
            { manual: true, quiet: true, refreshDelay: 180 },
          );
          if (!result) ok = false;
        }
        if (!ok) {
          setTypeStatus('⚠️ Toque primeiro no campo da página para digitar. Seu texto ficou guardado aqui.', true);
          break;
        }
        sentTypeValue = current;
        setTypeStatus('⌨ Digitando na página…');
      }
    } finally {
      typeSyncQueued = false;
      if (typeInput.value !== sentTypeValue && document.activeElement === typeInput && !composing) {
        // Só tenta de novo se ainda estiver digitando; sem foco, espera o toque no campo.
        setTimeout(syncTypeToPage, 120);
      }
    }
  };

  const sendRemoteKey = async (key) => {
    if (!requireManualForType()) return null;
    await syncTypeToPage();
    const result = await browserAct(
      { type: 'key', key, requireFocused: ['Enter', 'Backspace', 'Delete'].includes(key) },
      { manual: true, quiet: true, refreshDelay: 100 },
    );
    if (!result && ['Enter', 'Backspace', 'Delete'].includes(key)) {
      setTypeStatus('⚠️ Toque primeiro no campo da página para digitar.', true);
    } else if (result) {
      setTypeStatus(key === 'Enter' ? '⏎ Enter enviado para a página.' : '⌨ Digitando na página…');
    }
    return result;
  };

  const pointFromEvent = (clientX, clientY) => {
    const rect = screen.getBoundingClientRect();
    if (touch.mapPoint) {
      return touch.mapPoint({
        clientX,
        clientY,
        rect,
        natural: { width: screen.naturalWidth, height: screen.naturalHeight },
        viewport: browserStatus?.viewport || { width: 430, height: 932 },
      });
    }
    const viewport = browserStatus?.viewport || { width: 430, height: 932 };
    return {
      x: Math.round((clientX - rect.left) / rect.width * viewport.width),
      y: Math.round((clientY - rect.top) / rect.height * viewport.height),
      inside: true,
      relativeX: (clientX - rect.left) / rect.width,
      relativeY: (clientY - rect.top) / rect.height,
      scaleX: viewport.width / rect.width,
      scaleY: viewport.height / rect.height,
    };
  };
  const showTouchMarker = (point, dragging = false) => {
    if (!point) return;
    touchMarker.hidden = false;
    touchMarker.style.left = `${Math.min(100, Math.max(0, point.relativeX * 100))}%`;
    touchMarker.style.top = `${Math.min(100, Math.max(0, point.relativeY * 100))}%`;
    touchMarker.classList.toggle('dragging', dragging);
    touchMarker.classList.remove('pulse');
    // Reinicia a animação de ondinhada a cada toque.
    void touchMarker.offsetWidth;
    touchMarker.classList.add('pulse');
  };
  const hideTouchMarkerSoon = () => {
    setTimeout(() => { if (!gesture) touchMarker.hidden = true; }, 450);
  };
  const queueScroll = (dx, dy, point) => {
    if (!dx && !dy) return;
    browserAct(
      { type: 'scroll', dx, dy, x: point?.x, y: point?.y },
      { manual: true, quiet: true, refreshDelay: 140 },
    );
  };

  const gestureStart = (clientX, clientY, pointerId = 'touch') => {
    if (!browserId) return false;
    if (!manualMode) {
      browserMessage = '🖐 Toque primeiro em “Assumir controle”. Depois toque para clicar e arraste para rolar.';
      renderBrowserCards();
      take.focus();
      return false;
    }
    const point = pointFromEvent(clientX, clientY);
    if (!point?.inside) {
      browserMessage = '👆 Toque dentro da tela do site para clicar.';
      renderBrowserCards();
      return false;
    }
    gesture = {
      pointerId,
      startX: clientX,
      startY: clientY,
      lastX: clientX,
      lastY: clientY,
      startedAt: Date.now(),
      dragging: false,
      pendingDx: 0,
      pendingDy: 0,
      lastScrollAt: 0,
      point,
    };
    browserGestureActive = true;
    screenStage.classList.add('touching');
    showTouchMarker(point);
    return true;
  };
  const gestureMove = (clientX, clientY) => {
    if (!gesture) return;
    const totalDx = clientX - gesture.startX;
    const totalDy = clientY - gesture.startY;
    const kind = touch.classifyGesture
      ? touch.classifyGesture({ dx: totalDx, dy: totalDy, duration: Date.now() - gesture.startedAt })
      : (Math.hypot(totalDx, totalDy) > 12 ? 'drag' : 'tap');
    if (kind === 'drag') gesture.dragging = true;
    if (!gesture.dragging) return;

    const point = pointFromEvent(clientX, clientY) || gesture.point;
    const scaleX = point.scaleX || gesture.point.scaleX || 1;
    const scaleY = point.scaleY || gesture.point.scaleY || 1;
    const moved = touch.scrollFromDrag
      ? touch.scrollFromDrag({ dx: (clientX - gesture.lastX) * scaleX, dy: (clientY - gesture.lastY) * scaleY })
      : { dx: Math.round(-(clientX - gesture.lastX) * scaleX), dy: Math.round(-(clientY - gesture.lastY) * scaleY) };
    gesture.pendingDx += moved.dx;
    gesture.pendingDy += moved.dy;
    gesture.lastX = clientX;
    gesture.lastY = clientY;
    gesture.point = point;
    showTouchMarker(point, true);
    setTypeStatus('↕ Rolando a página…');

    const now = Date.now();
    if (now - gesture.lastScrollAt >= 110 && (Math.abs(gesture.pendingDx) >= 8 || Math.abs(gesture.pendingDy) >= 8)) {
      queueScroll(gesture.pendingDx, gesture.pendingDy, point);
      gesture.pendingDx = 0;
      gesture.pendingDy = 0;
      gesture.lastScrollAt = now;
    }
  };
  const gestureEnd = async (clientX, clientY, cancelled = false) => {
    if (!gesture) return;
    const current = gesture;
    gesture = null;
    browserGestureActive = false;
    screenStage.classList.remove('touching');
    suppressNextClick = true;
    setTimeout(() => { suppressNextClick = false; }, 500);

    const totalDx = clientX - current.startX;
    const totalDy = clientY - current.startY;
    const kind = touch.classifyGesture
      ? touch.classifyGesture({ dx: totalDx, dy: totalDy, duration: Date.now() - current.startedAt })
      : (Math.hypot(totalDx, totalDy) > 12 ? 'drag' : 'tap');
    const point = pointFromEvent(clientX, clientY) || current.point;
    showTouchMarker(point, kind === 'drag' || current.dragging);
    hideTouchMarkerSoon();

    if (cancelled) {
      setTimeout(refreshBrowserScreenshot, 80);
      return;
    }
    if (kind === 'drag' || current.dragging) {
      if (current.pendingDx || current.pendingDy) queueScroll(current.pendingDx, current.pendingDy, point);
      setTypeStatus('↕ Página rolada. Toque para clicar ou arraste de novo.');
      setTimeout(refreshBrowserScreenshot, 180);
      return;
    }
    if (!point.inside) return;
    setTypeStatus('👆 Clicando na página…');
    const result = await browserAct(
      { type: 'click', x: point.x, y: point.y },
      { manual: true, quiet: true, refreshDelay: 40 },
    );
    const focused = result?.actionResult?.focused;
    if (focused?.editable) {
      remoteFocusedField = focused;
      clearLocalType();
      setTypeStatus('⌨ Campo selecionado! Digite aqui embaixo — vai direto para a página.');
      typeBtn.classList.add('ready');
      // Tenta abrir o teclado já; se o WebView não deixar, o botão verde abre.
      setTimeout(() => typeInput.focus({ preventScroll: false }), 60);
    } else {
      remoteFocusedField = focused || { focused: false, editable: false };
      typeBtn.classList.remove('ready');
      setTypeStatus('👆 Clique enviado. Para digitar, toque num campo da página.');
    }
    renderBrowserCards();
  };

  screen.addEventListener('contextmenu', (e) => e.preventDefault());
  screen.addEventListener('dragstart', (e) => e.preventDefault());
  screen.addEventListener('load', () => {
    if (screen.naturalWidth && screen.naturalHeight) {
      screenStage.style.setProperty('--screen-ratio', String(screen.naturalWidth / screen.naturalHeight));
    }
  });
  if (window.PointerEvent) {
    screen.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      if (gestureStart(e.clientX, e.clientY, e.pointerId)) {
        e.preventDefault();
        try { screen.setPointerCapture(e.pointerId); } catch { /* WebView antigo */ }
      }
    });
    screen.addEventListener('pointermove', (e) => {
      if (!gesture || gesture.pointerId !== e.pointerId) return;
      e.preventDefault();
      gestureMove(e.clientX, e.clientY);
    });
    screen.addEventListener('pointerup', (e) => {
      if (!gesture || gesture.pointerId !== e.pointerId) return;
      e.preventDefault();
      gestureEnd(e.clientX, e.clientY);
    });
    screen.addEventListener('pointercancel', (e) => {
      if (!gesture || gesture.pointerId !== e.pointerId) return;
      gestureEnd(e.clientX, e.clientY, true);
    });
  } else {
    // Reserva para WebView sem Pointer Events.
    screen.addEventListener('touchstart', (e) => {
      const t = e.changedTouches[0];
      if (t && gestureStart(t.clientX, t.clientY, t.identifier)) e.preventDefault();
    }, { passive: false });
    screen.addEventListener('touchmove', (e) => {
      const t = [...e.changedTouches].find(item => item.identifier === gesture?.pointerId) || e.changedTouches[0];
      if (!t || !gesture) return;
      e.preventDefault();
      gestureMove(t.clientX, t.clientY);
    }, { passive: false });
    const endTouch = (e, cancelled) => {
      const t = [...e.changedTouches].find(item => item.identifier === gesture?.pointerId) || e.changedTouches[0];
      if (!t || !gesture) return;
      e.preventDefault();
      gestureEnd(t.clientX, t.clientY, cancelled);
    };
    screen.addEventListener('touchend', (e) => endTouch(e, false), { passive: false });
    screen.addEventListener('touchcancel', (e) => endTouch(e, true), { passive: false });
  }
  screen.addEventListener('click', (e) => {
    // O gesto de toque já tratou; evita clique duplicado do navegador.
    if (suppressNextClick) { e.preventDefault(); e.stopPropagation(); }
  });

  showType.onclick = () => {
    const showing = typeInput.type === 'text';
    typeInput.type = showing ? 'password' : 'text';
    showType.textContent = showing ? 'Mostrar' : 'Esconder';
    typeInput.focus();
  };
  typeBtn.onclick = focusTypeInput;
  typeInput.addEventListener('focus', () => {
    if (manualMode) {
      setTypeStatus(remoteFocusedField?.editable
        ? '⌨ Digitando na página… cada letra vai direto para o campo do site.'
        : '⌨ Toque primeiro no campo da página; depois digite aqui.');
    }
  });
  typeInput.addEventListener('compositionstart', () => { composing = true; });
  typeInput.addEventListener('compositionend', () => {
    composing = false;
    syncTypeToPage();
  });
  typeInput.addEventListener('input', () => {
    if (!composing) syncTypeToPage();
  });
  typeInput.addEventListener('keydown', async (e) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      const result = await sendRemoteKey('Enter');
      if (result) clearLocalType();
    } else if (e.key === 'Backspace' && !typeInput.value) {
      e.preventDefault();
      await sendRemoteKey('Backspace');
    } else if (['Tab', 'Escape', 'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight'].includes(e.key)) {
      e.preventDefault();
      await sendRemoteKey(e.key);
    }
  });
  typeForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const result = await sendRemoteKey('Enter');
    if (result) clearLocalType();
  });
  backspaceBtn.onclick = async () => {
    if (!requireManualForType()) return;
    if (typeInput.value) {
      typeInput.value = Array.from(typeInput.value).slice(0, -1).join('');
      await syncTypeToPage();
    } else {
      await sendRemoteKey('Backspace');
    }
    typeInput.focus();
  };
  enterBtn.onclick = async () => {
    const result = await sendRemoteKey('Enter');
    if (result) clearLocalType();
  };
  scrollUp.onclick = () => {
    if (!manualMode) { browserMessage = '🖐 Toque em “Assumir controle” para rolar a página.'; renderBrowserCards(); return; }
    browserAct({ type: 'scroll', dy: -650 }, { manual: true, quiet: true, refreshDelay: 120 });
  };
  scrollDownBtn.onclick = () => {
    if (!manualMode) { browserMessage = '🖐 Toque em “Assumir controle” para rolar a página.'; renderBrowserCards(); return; }
    browserAct({ type: 'scroll', dy: 650 }, { manual: true, quiet: true, refreshDelay: 120 });
  };
  instructForm.addEventListener('submit', (e) => {
    e.preventDefault();
    const instruction = instructInput.value.trim();
    if (instruction) browserInstruct(instruction);
  });

  renderBrowserCard(card);
  return card;
}
function renderBrowserCard(card) {
  const r = card._refs;
  if (!r) return;
  const active = Boolean(browserId);
  r.state.textContent = browserStateText();
  if (document.activeElement !== r.urlInput) {
    r.urlInput.value = browserStatus?.url && browserStatus.url !== 'about:blank'
      ? browserStatus.url
      : (lastBrowserUrl || r.urlInput.value || '');
  }
  r.screenStage.hidden = !active || !browserScreenshotUrl;
  r.screen.hidden = !active || !browserScreenshotUrl;
  if (browserScreenshotUrl && r.screen.src !== browserScreenshotUrl) r.screen.src = browserScreenshotUrl;
  r.screen.classList.toggle('manual', manualMode);
  r.screenStage.classList.toggle('manual', manualMode);
  r.gestureHint.hidden = !active || !manualMode;
  r.statusText.textContent = browserMessage || (active
    ? (manualMode
      ? '🖐 Você está no controle: toque para clicar, arraste para rolar e toque num campo para digitar.'
      : '🤖 A IA está no controle. Você pode assumir quando quiser.')
    : 'Navegador desligado. Abra um endereço ou peça algo no chat.');
  r.statusText.className = 'result browser-live-status' + (browserFailed ? ' err' : '');
  r.open.hidden = active;
  r.take.hidden = !active || manualMode;
  r.give.hidden = !active || !manualMode;
  r.retry.hidden = !browserFailed;
  r.stop.hidden = !active;
  for (const btn of [r.open, r.take, r.give, r.retry, r.stop]) btn.disabled = browserBusy;
  const inCaptcha = Boolean(active && (browserStatus?.blocker === 'captcha' || browserStatus?.captcha));
  r.captchaHint.hidden = !inCaptcha;
  r.refreshScreen.hidden = !active;
  r.typeForm.hidden = !active;
  r.typeStatus.hidden = !active;
  r.typeBtn.classList.toggle('ready', Boolean(active && manualMode && remoteFocusedField?.editable));
  r.scrollRow.hidden = !active;
  r.instructDetails.hidden = !active;
  r.back.disabled = r.forward.disabled = r.reload.disabled = !active || browserBusy;
  r.hint.textContent = active
    ? ((browserStatus?.blocker === 'captcha' || browserStatus?.captcha)
      ? 'Selecione as imagens e toque em “Verificar”; não feche esta tela. Se a imagem não mudar, toque em “↻ Atualizar tela” (isso não recarrega a página). Quando passar, toque em “Devolver pra IA”.'
      : manualMode
      ? 'Toque curto clica, arrastar rola a página. Ao tocar num campo, digite no campo abaixo: cada letra vai direto para o site e fica oculta por padrão — bom para senha. Nunca mande senha no chat.'
        : 'A tela atualiza sozinha. Para fazer login ou resolver captcha, toque em “Assumir controle”.')
    : 'Com o token gratuito do Browserless salvo em Ajustes, o Chrome real abre aqui e na conversa, na mesma sessão.';
  r.tabs.innerHTML = '';
  for (const tab of browserStatus?.tabs || []) {
    const btn = makeEl('button', 'web-link', (tab.active ? '● ' : '') + (tab.url || 'nova aba'));
    btn.type = 'button';
    btn.onclick = () => browserAct({ type: 'tab-switch', index: tab.index });
    r.tabs.append(btn);
  }
}
function renderBrowserCards() {
  for (const card of browserCards) renderBrowserCard(card);
}
function mountChatBrowserCard(parent) {
  if (!chatBrowserCard) chatBrowserCard = createBrowserCard('chat');
  if (parent && chatBrowserCard.parentElement !== parent) parent.append(chatBrowserCard);
  renderBrowserCards();
  startBrowserPolling();
  refreshBrowserMirror();
  return chatBrowserCard;
}
function mountChatBrowserCardIfActive() {
  if (!browserId) return;
  const lastAssistant = [...$('#messages').querySelectorAll('.msg.assistant .bubble')].at(-1);
  if (lastAssistant) mountChatBrowserCard(lastAssistant);
}

// A aba Sites mostra exatamente a mesma sessão/cartão do chat.
$('#sitesBrowserCard').append(createBrowserCard('sites'));
if (browserId) startBrowserPolling();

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
