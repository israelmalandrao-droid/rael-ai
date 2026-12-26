import { randomBytes } from 'node:crypto';

/**
 * Navegador real da RAEL.AI:
 *  - REMOTO (principal): Chrome de verdade no Browserless, conectado via
 *    Playwright `chromium.connectOverCDP('wss://production-sfo.browserless.io?token=…')`.
 *  - LOCAL (avançado): Chromium no próprio servidor, só com token de admin.
 *
 * Sessões gratuitas do Browserless são curtas (~2 min) e fecham sozinhas.
 * Por isso a sessão lógica guarda, SOMENTE na memória deste processo:
 * URL atual, cookies/storageState e o necessário para reconectar. Nada disso
 * vai para disco, log ou resposta da API. Se a página/contexto fechar, a
 * RAEL.AI abre outra sessão, restaura os cookies, volta para a URL e avisa
 * em pt-BR — nunca mostra o erro técnico cru do Playwright.
 */
let playwright = null;
let playwrightForTests = null;
async function load() {
  if (playwrightForTests) return playwrightForTests;
  if (playwright) return playwright;
  try { playwright = await import('playwright-core'); return playwright; }
  catch { /* tenta o pacote completo */ }
  try { playwright = await import('playwright'); return playwright; }
  catch {
    throw new BrowserError(
      'O navegador real não está disponível neste servidor agora. O modo leitor da aba Sites continua funcionando.',
      { code: 'browser_unavailable' },
    );
  }
}
/** Só para testes: injeta um Playwright fake (sem token real, sem rede). */
export function setPlaywrightForTests(fake) { playwrightForTests = fake; }

export const BROWSERLESS_DEFAULT_ENDPOINT = 'wss://production-sfo.browserless.io';
export const VIEWPORT = { width: 430, height: 932 }; // celular: tela legível e tocável no espelhamento
const SESSION_TTL_MS = 30 * 60 * 1000;
const REMOTE_SESSION_MS = 110 * 1000;
const RECOVERED_NOTICE = 'A sessão gratuita reiniciou, já voltei pra página.';
const CAPTCHA_RECOVERED_NOTICE = 'A sessão gratuita expirou durante a verificação e eu já voltei pra mesma página, com seus cookies restaurados. O site pode pedir o captcha de novo — se pedir, resolva na tela espelhada sem fechar esta tela.';
export const CAPTCHA_EXPLANATION = 'O site desconfiou e pediu captcha porque este navegador fica num servidor, não no seu celular. Eu não consigo nem devo contornar: você resolve na tela espelhada aqui na conversa e eu continuo depois. Não dá para prometer que ele nunca vai pedir.';
export const BROWSER_LOCALE = 'pt-BR';
export const BROWSER_TIMEZONE = 'America/Sao_Paulo';

const sessions = new Map();
const BLOCKED = /^(file|javascript|data|chrome|about|view-source):/i;

export class BrowserError extends Error {
  constructor(message, { code = 'browser_error', retryUrl = '', sessionId = '', recovered = false, status = null } = {}) {
    super(message);
    this.name = 'BrowserError';
    this.code = code;
    this.retryUrl = retryUrl;
    this.sessionId = sessionId;
    this.recovered = recovered;
    this.status = status;
  }
}

export function assertSafeUrl(url) {
  let u;
  try { u = new URL(url); } catch { throw new BrowserError('Esse endereço não parece válido. Confira e tente de novo.', { code: 'bad_url' }); }
  if (BLOCKED.test(url) || !['http:', 'https:'].includes(u.protocol)) {
    throw new BrowserError('Por segurança, só abro endereços http(s).', { code: 'bad_url' });
  }
  return u.href;
}

/** A sessão física fechou (limite do plano gratuito, queda de conexão etc.)? */
export function isClosedError(error) {
  const text = String(error?.message || error || '');
  return /target (page|context|browser).*closed|page.*closed|context.*closed|browser.*closed|session.*closed|connection.*closed|websocket.*closed|target closed|browser has been closed|page has been closed|context has been closed|protocol error.*closed|cdp.*closed|transport.*closed/i.test(text);
}

/**
 * Traduz qualquer erro do navegador para pt-BR simples. O detalhe técnico
 * fica só no log do servidor (sem token, sem senha, sem URL completa).
 */
export function friendlyBrowserError(error, session = null) {
  if (error instanceof BrowserError) return error;
  const raw = String(error?.message || error || '');
  const retryUrl = session?.lastUrl || '';
  const sessionId = session?.id || '';
  if (isClosedError(error)) {
    return new BrowserError(
      'A sessão gratuita do navegador fechou. Toque em “Tentar de novo” que eu reabro na mesma página.',
      { code: 'browser_session_closed', retryUrl, sessionId },
    );
  }
  if (/timeout|timed out|exceeded/i.test(raw)) {
    return new BrowserError(
      'O site demorou demais para responder. Confira sua internet ou toque em “Tentar de novo”.',
      { code: 'browser_timeout', retryUrl, sessionId },
    );
  }
  if (/net::|err_|dns|name_not_resolved|connection_refused|connection_reset|ssl|certificate/i.test(raw)) {
    return new BrowserError(
      'Não consegui abrir esse site agora. Confira o endereço e sua internet, depois tente de novo.',
      { code: 'browser_navigation_failed', retryUrl, sessionId },
    );
  }
  if (/401|403|unauthorized|forbidden|invalid token|token.*invalid/i.test(raw)) {
    return new BrowserError(
      'O Browserless recusou seu token. Confira se copiou o token inteiro da conta gratuita e tente de novo.',
      { code: 'browserless_token_invalid', retryUrl, sessionId },
    );
  }
  if (/quota|limit|too many|429|concurrent/i.test(raw)) {
    return new BrowserError(
      'A cota gratuita do navegador pode ter acabado ou já existe uma sessão aberta. Espere um pouco e tente de novo.',
      { code: 'browser_quota', retryUrl, sessionId },
    );
  }
  return new BrowserError(
    'Algo deu errado no navegador real. Toque em “Tentar de novo” — se continuar, encerre a sessão e abra de novo.',
    { code: 'browser_error', retryUrl, sessionId },
  );
}

function logServer(event, session, error = null) {
  const host = (() => {
    try { return session?.lastUrl ? new URL(session.lastUrl).hostname : ''; } catch { return ''; }
  })();
  const detail = error ? String(error?.message || error).slice(0, 240) : '';
  console.warn(`[RAEL navegador] ${event}${host ? ` host=${host}` : ''}${detail ? ` detalhe=${detail}` : ''}`);
}

function get(id) {
  const s = sessions.get(id);
  if (!s) {
    throw new BrowserError(
      'A sessão do navegador não está mais aberta. Toque em “Abrir navegador real” para começar de novo.',
      { code: 'browser_session_missing', sessionId: id },
    );
  }
  if (Date.now() > s.expiresAt) {
    const retryUrl = s.lastUrl || '';
    sessions.delete(id);
    s.browser?.close?.().catch(() => {});
    throw new BrowserError(
      'A sessão do navegador expirou por segurança. Toque em “Tentar de novo” que eu reabro na mesma página.',
      { code: 'browser_session_expired', retryUrl, sessionId: id },
    );
  }
  return s;
}

export function sessionInfo(id) {
  const s = sessions.get(id);
  if (!s || Date.now() > s.expiresAt) return null;
  return { remote: s.remote, needsAdmin: s.needsAdmin, state: s.state, url: s.lastUrl || '', blocker: s.blocker || null, mode: s.mode };
}

function log(s, action, detail = '') {
  // Nunca registra texto digitado (pode ser senha no modo manual).
  const safe = /digitar|type|preencher|fill/i.test(action) ? '' : String(detail).slice(0, 300);
  s.history.push({ at: new Date().toISOString(), action, detail: safe });
  if (s.history.length > 200) s.history.shift();
}

function guard(s, manual) {
  // Captcha detectado: agente congelado. Só o toque manual do Israel anda;
  // nenhuma observação/clique da automação mexe na página durante a resolução.
  if (s.blocker === 'captcha' && !manual) {
    throw new BrowserError('A verificação anti-robô está na tela e a automação está congelada. Resolva o captcha na tela espelhada e depois toque em “Devolver pra IA”.', { code: 'captcha_manual', sessionId: s.id, retryUrl: s.lastUrl });
  }
  if (s.paused && !manual) throw new BrowserError('A automação está pausada. Retome ou assuma o controle no cartão do navegador.', { code: 'browser_paused', sessionId: s.id, retryUrl: s.lastUrl });
  if (s.mode === 'manual' && !manual) throw new BrowserError('Você está no controle manual. Toque em “Devolver pra IA” para eu continuar.', { code: 'manual_mode', sessionId: s.id, retryUrl: s.lastUrl });
  if (s.mode === 'ai' && manual) throw new BrowserError('Toque em “Assumir controle” no cartão do navegador antes de clicar ou digitar na página.', { code: 'ai_mode', sessionId: s.id, retryUrl: s.lastUrl });
}

function browserlessEndpoint(token, endpoint) {
  const base = String(endpoint || process.env.RAEL_BROWSERLESS_ENDPOINT || BROWSERLESS_DEFAULT_ENDPOINT).trim();
  let url;
  try { url = new URL(base); } catch { throw new BrowserError('O endereço do navegador remoto está inválido.', { code: 'browser_endpoint_invalid' }); }
  const testOverride = process.env.NODE_ENV !== 'production' && process.env.RAEL_BROWSERLESS_ENDPOINT;
  if (url.protocol !== 'wss:' && !(testOverride && url.protocol === 'ws:')) {
    throw new BrowserError('Por segurança, o navegador remoto só conecta por conexão protegida.', { code: 'browser_endpoint_invalid' });
  }
  if (!testOverride && !/(^|\.)browserless\.io$/i.test(url.hostname)) {
    throw new BrowserError('Por segurança, o navegador remoto só conecta no Browserless.', { code: 'browser_endpoint_invalid' });
  }
  url.searchParams.set('token', token);
  if (!url.searchParams.has('timeout')) url.searchParams.set('timeout', String(REMOTE_SESSION_MS));
  return url.toString();
}

async function launchLocal(pw) {
  try {
    return await pw.chromium.launch({ headless: true, args: ['--no-sandbox'] });
  } catch (e) {
    const fs = await import('node:fs');
    const os = await import('node:os');
    const path = await import('node:path');
    let exe = process.env.RAEL_CHROME_PATH;
    if (!exe) {
      const cache = path.join(os.homedir(), '.cache/ms-playwright');
      const dirs = fs.existsSync(cache) ? fs.readdirSync(cache).filter(d => d.startsWith('chromium-')) : [];
      for (const d of dirs) {
        const candidate = path.join(cache, d, 'chrome-linux64/chrome');
        if (fs.existsSync(candidate)) { exe = candidate; break; }
      }
    }
    if (!exe) throw e;
    return pw.chromium.launch({ headless: true, executablePath: exe, args: ['--no-sandbox'] });
  }
}

async function connectBrowser(s) {
  const pw = await load();
  if (s.remote) {
    const token = s.reconnect?.token || '';
    if (!token) {
      throw new BrowserError(
        'Falta o token gratuito do Browserless para reabrir o navegador. Cole o token em Ajustes → Navegador real.',
        { code: 'browserless_token_required', sessionId: s.id, retryUrl: s.lastUrl },
      );
    }
    try {
      return await pw.chromium.connectOverCDP(browserlessEndpoint(token, s.reconnect.endpoint));
    } catch (e) {
      const safe = new Error(String(e?.message || e).replaceAll(token, '•••'));
      logServer('falha ao conectar no Browserless', s, safe);
      throw friendlyBrowserError(safe, s);
    }
  }
  try {
    return await launchLocal(pw);
  } catch (e) {
    logServer('falha ao abrir Chromium local', s, e);
    throw friendlyBrowserError(e, s);
  }
}

async function applyStorageState(context, state) {
  if (!state) return;
  const cookies = Array.isArray(state.cookies) ? state.cookies : [];
  if (cookies.length && typeof context.addCookies === 'function') {
    await context.addCookies(cookies).catch(() => {});
  }
  const origins = Array.isArray(state.origins) ? state.origins : [];
  if (origins.length && typeof context.addInitScript === 'function') {
    // Restaura localStorage somente na origem certa. O conteúdo fica apenas
    // na memória da sessão e nunca é registrado em log.
    await context.addInitScript((savedOrigins) => {
      try {
        const saved = savedOrigins.find((o) => o.origin === window.location.origin);
        for (const item of saved?.localStorage || []) window.localStorage.setItem(item.name, item.value);
      } catch { /* origem sem permissão de storage */ }
    }, origins).catch(() => {});
  }
}

async function prepareContext(browser, storageState = null) {
  let context = browser.contexts?.()[0];
  if (!context) {
    const proxy = process.env.RAEL_BROWSER_PROXY || process.env.HTTPS_PROXY || process.env.https_proxy;
    context = await browser.newContext({
      viewport: VIEWPORT,
      // Localização legítima e coerente: sessão brasileira, como o Israel.
      locale: BROWSER_LOCALE,
      timezoneId: BROWSER_TIMEZONE,
      ...(storageState ? { storageState } : {}),
      ...(proxy ? { proxy: { server: proxy, bypass: '127.0.0.1,localhost' } } : {}),
    });
  } else if (storageState) {
    await applyStorageState(context, storageState);
  }
  let page = context.pages?.()[0];
  if (!page) page = await context.newPage();
  await page.setViewportSize?.(VIEWPORT).catch(() => {});
  // Contexto padrão do Browserless já vem criado: ajusta idioma/fuso pela
  // API oficial do Chromium (CDP), sem mascarar IP nem enganar detecção.
  try { await context.setExtraHTTPHeaders?.({ 'Accept-Language': 'pt-BR,pt;q=0.9' }); } catch { /* segue sem */ }
  try {
    if (typeof context.newCDPSession === 'function') {
      const cdp = await context.newCDPSession(page);
      await cdp.send('Emulation.setTimezoneOverride', { timezoneId: BROWSER_TIMEZONE }).catch(() => {});
      await cdp.send('Emulation.setLocaleOverride', { locale: BROWSER_LOCALE }).catch(() => {});
      await cdp.detach?.().catch(() => {});
    }
  } catch { /* API não permitiu; sessão continua utilizável */ }
  return { context, page };
}

function safePageUrl(s) {
  try { return s.page?.url?.() || s.lastUrl || ''; } catch { return s.lastUrl || ''; }
}

function rememberPage(s) {
  const url = safePageUrl(s);
  if (url && url !== 'about:blank') s.lastUrl = url;
  s.lastActivityAt = Date.now();
}

/** Guarda URL + cookies/storageState só em memória, para recuperar a sessão. */
async function snapshot(s, { force = false } = {}) {
  rememberPage(s);
  if (!force && Date.now() - (s.lastSnapshotAt || 0) < 8000) return;
  try {
    if (typeof s.context?.storageState === 'function') {
      const state = await Promise.race([
        s.context.storageState(),
        new Promise((_, reject) => setTimeout(() => reject(new Error('snapshot timeout')), 2500)),
      ]);
      if (state && (Array.isArray(state.cookies) || Array.isArray(state.origins))) {
        s.storageState = state;
      }
    } else if (typeof s.context?.cookies === 'function') {
      const cookies = await s.context.cookies();
      s.storageState = { cookies: Array.isArray(cookies) ? cookies : [], origins: s.storageState?.origins || [] };
    }
    s.lastSnapshotAt = Date.now();
  } catch {
    // Se já fechou, vale o último snapshot guardado.
  }
}

function clampNumber(value, min, max, fallback = 0) {
  const n = Number(value);
  if (!Number.isFinite(n)) return fallback;
  return Math.min(max, Math.max(min, n));
}

function actualViewport(s) {
  try {
    const size = s.page?.viewportSize?.();
    if (size?.width > 0 && size?.height > 0) {
      return { width: Math.round(size.width), height: Math.round(size.height) };
    }
  } catch { /* usa o viewport padrão */ }
  return VIEWPORT;
}

/** Campo editável focado na página real (para digitação manual segura). */
async function focusedField(s) {
  try {
    const info = await s.page.evaluate((marker) => {
      if (!marker?.raelFocused) return null;
      const el = document.activeElement;
      if (!el || el === document.body || el === document.documentElement) {
        return { focused: false, editable: false, password: false, tag: '', type: '' };
      }
      const tag = String(el.tagName || '').toLowerCase();
      const type = String(el.getAttribute?.('type') || tag).toLowerCase();
      const editable = el.isContentEditable
        || tag === 'textarea'
        || tag === 'select'
        || (tag === 'input' && !['button', 'submit', 'reset', 'checkbox', 'radio', 'file', 'image', 'range', 'color'].includes(type));
      return {
        focused: true,
        editable: Boolean(editable),
        password: type === 'password',
        tag,
        type,
      };
    }, { raelFocused: true });
    if (!info || typeof info !== 'object') return { focused: false, editable: false, password: false, tag: '', type: '' };
    return {
      focused: Boolean(info.focused),
      editable: Boolean(info.editable),
      password: Boolean(info.password),
      tag: String(info.tag || ''),
      type: String(info.type || ''),
    };
  } catch (e) {
    if (isClosedError(e)) throw e;
    return { focused: false, editable: false, password: false, tag: '', type: '', unknown: true };
  }
}

function publicStatus(s) {
  const now = Date.now();
  const remoteExpiresAt = s.remote ? s.connectedAt + REMOTE_SESSION_MS : null;
  let tabs = [];
  try {
    tabs = s.context.pages().map((p, i) => {
      let url = '';
      try { url = p.url(); } catch { /* página fechada */ }
      return { index: i, url, active: p === s.page };
    });
  } catch {
    tabs = s.lastUrl ? [{ index: 0, url: s.lastUrl, active: true }] : [];
  }
  return {
    id: s.id,
    mode: s.mode,
    paused: s.paused,
    remote: s.remote,
    state: s.state,
    url: safePageUrl(s) || s.lastUrl || '',
    title: s._title || '',
    tabs,
    history: s.history.slice(-50),
    viewport: actualViewport(s),
    notice: s.notice || '',
    noticeAt: s.noticeAt || null,
    blocker: s.blocker || null,
    captcha: s.blocker === 'captcha',
    agentFrozen: s.blocker === 'captcha',
    captchaSince: s.captchaSince || null,
    recoveryCount: s.recoveryCount || 0,
    connectedAt: s.connectedAt,
    remoteExpiresAt,
    secondsRemaining: remoteExpiresAt ? Math.max(0, Math.ceil((remoteExpiresAt - now) / 1000)) : null,
    expiresAt: s.expiresAt,
    retryUrl: s.lastUrl || '',
  };
}

export function status(id) {
  return publicStatus(get(id));
}

/**
 * Recupera uma sessão cuja página/contexto/browser fechou: reconecta,
 * restaura cookies/storageState, volta para a última URL e mantém o mesmo
 * id/modo, para o cartão do chat e a aba Sites continuarem na mesma sessão.
 */
export async function recoverSession(id, { browserlessToken = '', url = '', reason = 'closed' } = {}) {
  const s = get(id);
  if (browserlessToken) {
    s.remote = true;
    s.needsAdmin = false;
    s.reconnect = { ...(s.reconnect || {}), token: String(browserlessToken).trim() };
  }
  if (url) s.lastUrl = assertSafeUrl(url);
  if (s.recovering) return s.recovering;

  s.recovering = (async () => {
    await snapshot(s, { force: true }).catch(() => {});
    const oldBrowser = s.browser;
    s.state = 'recovering';
    try {
      const browser = await connectBrowser(s);
      const { context, page } = await prepareContext(browser, s.storageState);
      s.browser = browser;
      s.context = context;
      s.page = page;
      s.connectedAt = Date.now();
      if (s.lastUrl) {
        await page.goto(s.lastUrl, { waitUntil: 'domcontentloaded', timeout: 45000 });
        s._title = await page.title().catch(() => s._title || '');
      }
      s.state = 'active';
      s.recoveryCount = (s.recoveryCount || 0) + 1;
      if (s.blocker === 'captcha') {
        // Expirou no meio da verificação: volta para a mesma página com
        // cookies restaurados e continua no controle manual do Israel.
        s.mode = 'manual';
        s.notice = CAPTCHA_RECOVERED_NOTICE;
      } else {
        s.notice = RECOVERED_NOTICE;
      }
      s.noticeAt = Date.now();
      rememberPage(s);
      await snapshot(s, { force: true });
      log(s, 'sessão recuperada', reason);
      logServer('sessão recuperada', s);
      oldBrowser?.close?.().catch(() => {});
      return publicStatus(s);
    } catch (e) {
      s.state = 'failed';
      const friendly = e instanceof BrowserError && e.code === 'browserless_token_required'
        ? e
        : new BrowserError(
          'A sessão gratuita fechou e não consegui reabrir agora. Toque em “Tentar de novo” que eu volto para a mesma página.',
          { code: 'browser_session_recovery_failed', retryUrl: s.lastUrl || '', sessionId: s.id, status: publicStatus(s) },
        );
      s.notice = friendly.message;
      s.noticeAt = Date.now();
      logServer('recuperação da sessão falhou', s, e);
      throw friendly;
    } finally {
      s.recovering = null;
    }
  })();
  return s.recovering;
}

async function ensureAliveSession(s, { browserlessToken = '' } = {}) {
  if (browserlessToken && s.remote) {
    s.reconnect = { ...(s.reconnect || {}), token: String(browserlessToken).trim() };
  }
  let closed = s.state === 'failed';
  try {
    if (typeof s.page?.isClosed === 'function' && s.page.isClosed()) closed = true;
    if (typeof s.browser?.isConnected === 'function' && !s.browser.isConnected()) closed = true;
  } catch { closed = true; }
  if (closed) return recoverSession(s.id, { browserlessToken });
  return publicStatus(s);
}

export async function ensureAlive(id, opts = {}) {
  return ensureAliveSession(get(id), opts);
}

/**
 * Executa uma operação; se a sessão tiver fechado, recupera e (quando é
 * seguro repetir) tenta uma vez. Cliques/digitação não são repetidos para
 * não duplicar envio/compra: nesse caso recupera e avisa para tocar de novo.
 */
async function withRecovery(s, operation, { retry = true, actionLabel = 'ação' } = {}) {
  try {
    const result = await operation();
    rememberPage(s);
    return result;
  } catch (e) {
    if (!isClosedError(e)) {
      logServer(`erro em ${actionLabel}`, s, e);
      throw friendlyBrowserError(e, s);
    }
    logServer(`sessão fechou durante ${actionLabel}; recuperando`, s, e);
    const recoveredStatus = await recoverSession(s.id);
    if (!retry) {
      throw new BrowserError(
        `${RECOVERED_NOTICE} Não repeti o último toque/digitação para não duplicar nada — pode tocar de novo.`,
        {
          code: 'browser_session_recovered',
          retryUrl: s.lastUrl || '',
          sessionId: s.id,
          recovered: true,
          status: recoveredStatus,
        },
      );
    }
    try {
      const result = await operation();
      rememberPage(s);
      return result;
    } catch (retryError) {
      logServer(`erro após recuperar em ${actionLabel}`, s, retryError);
      throw friendlyBrowserError(retryError, s);
    }
  }
}

/**
 * Inicia sessão. Com `browserlessToken`: Chrome real remoto. O token fica
 * somente na memória enquanto a sessão lógica estiver ativa, para permitir
 * reconexão automática; nunca vai para disco/log/resposta. Sem token:
 * Chromium local (o servidor só permite com RAEL_ADMIN_TOKEN).
 */
export async function startSession({ browserlessToken = '', endpoint = '', url = '' } = {}) {
  const token = String(browserlessToken || '').trim();
  const now = Date.now();
  const s = {
    id: randomBytes(18).toString('base64url'),
    browser: null,
    context: null,
    page: null,
    remote: Boolean(token),
    needsAdmin: !token,
    mode: 'ai',
    paused: false,
    history: [],
    createdAt: now,
    connectedAt: now,
    expiresAt: now + SESSION_TTL_MS,
    lastActivityAt: now,
    lastSnapshotAt: 0,
    lastUrl: url ? assertSafeUrl(url) : '',
    storageState: null,
    state: 'starting',
    notice: '',
    noticeAt: null,
    blocker: null,
    captchaSince: null,
    recoveryCount: 0,
    recovering: null,
    reconnect: token ? { token, endpoint: String(endpoint || '') } : null,
    _title: '',
  };
  try {
    s.browser = await connectBrowser(s);
    const prepared = await prepareContext(s.browser);
    s.context = prepared.context;
    s.page = prepared.page;
    s.connectedAt = Date.now();
    s.state = 'active';
    sessions.set(s.id, s);
    log(s, s.remote ? 'navegador real ligado (Browserless)' : 'sessão local iniciada');
    if (s.lastUrl) await goto(s.id, s.lastUrl);
    await snapshot(s, { force: true });
    return publicStatus(s);
  } catch (e) {
    sessions.delete(s.id);
    s.browser?.close?.().catch(() => {});
    throw friendlyBrowserError(e, s);
  }
}

export async function goto(id, url, manual = false) {
  const s = get(id);
  guard(s, manual);
  const safe = assertSafeUrl(url);
  s.lastUrl = safe;
  await withRecovery(s, async () => {
    await s.page.goto(safe, { waitUntil: 'domcontentloaded', timeout: 45000 });
    s._title = await s.page.title().catch(() => '');
  }, { retry: true, actionLabel: 'abrir página' });
  log(s, manual ? 'manual: navegar' : 'navegar', safe);
  await snapshot(s, { force: true });
  return publicStatus(s);
}

export async function screenshot(id, { browserlessToken = '' } = {}) {
  const s = get(id);
  if (browserlessToken && s.remote) s.reconnect = { ...(s.reconnect || {}), token: String(browserlessToken).trim() };
  const detailed = s.mode === 'manual' || s.blocker === 'captcha';
  const shot = await withRecovery(
    s,
    // No manual/captcha a tela precisa estar nítida para selecionar imagens.
    () => s.page.screenshot({ type: 'jpeg', quality: detailed ? 88 : 65 }),
    { retry: true, actionLabel: 'espelhar tela' },
  );
  // Durante o captcha nada de snapshot/observação extra: só espelhar a tela,
  // para não perturbar a mesma sessão que o Israel está resolvendo.
  if (s.blocker !== 'captcha') await snapshot(s);
  return shot;
}

export async function pageText(id) {
  const s = get(id);
  return withRecovery(s, async () => {
    const text = await s.page.evaluate(() => document.body?.innerText?.slice(0, 8000) || '');
    return { url: safePageUrl(s), title: await s.page.title().catch(() => ''), text };
  }, { retry: true, actionLabel: 'ler página' });
}

/**
 * Observação para o agente: texto visível + elementos clicáveis/preenchíveis
 * numerados + detecção real de login/captcha/2FA no DOM/URL. Campos de
 * senha são marcados e o agente nunca os preenche.
 */
export async function observe(id) {
  const s = get(id);
  const data = await withRecovery(s, () => s.page.evaluate(() => {
    const visible = (el) => {
      const r = el.getBoundingClientRect();
      const style = getComputedStyle(el);
      return r.width > 0 && r.height > 0 && style.visibility !== 'hidden' && style.display !== 'none';
    };
    const labelOf = (el) => (
      el.getAttribute('aria-label') || el.getAttribute('placeholder') || el.getAttribute('title')
      || (el.id && document.querySelector(`label[for="${el.id}"]`)?.innerText)
      || el.innerText || el.value || el.name || ''
    ).replace(/\s+/g, ' ').trim().slice(0, 120);
    const els = [...document.querySelectorAll('a, button, input, select, textarea, [role="button"], [onclick]')]
      .filter(visible).slice(0, 60);
    const elements = els.map((el, index) => {
      el.setAttribute('data-rael-index', String(index));
      const type = (el.getAttribute('type') || el.tagName).toLowerCase();
      return {
        index,
        tag: el.tagName.toLowerCase(),
        type,
        text: labelOf(el),
        href: el.href || '',
        password: type === 'password',
      };
    });
    const bodyText = document.body?.innerText || '';
    const url = window.location.href;
    const hasPasswordField = elements.some(e => e.password);
    const loginUrl = /\/(login|signin|sign-in|entrar|accounts\/login|auth)(\/|\?|#|$)/i.test(url)
      || /accounts\.google\.com/i.test(url);
    const hasUserField = elements.some(e => ['email', 'text', 'tel'].includes(e.type)
      && /e-?mail|usu[aá]rio|username|login|telefone|phone/i.test(e.text));
    const hasLoginButton = elements.some(e => /^(entrar|login|sign in|log in|acessar)$/i.test(e.text.trim()));
    const loginText = /faça login|fazer login|entre na sua conta|sign in to|log in to/i.test(bodyText);
    const captcha = /captcha|verify you are human|verifique que você é humano|are you a robot/i.test(bodyText)
      || Boolean(document.querySelector('iframe[src*="captcha"], iframe[src*="recaptcha"], iframe[src*="hcaptcha"], .g-recaptcha, .h-captcha'));
    const verification = Boolean(document.querySelector('input[autocomplete="one-time-code"], input[name*="otp" i], input[id*="otp" i]'))
      || /código de verificação|verification code|two-factor|autenticação em duas etapas|2fa/i.test(bodyText);
    return {
      title: document.title || '',
      text: bodyText.slice(0, 7000),
      elements,
      hasPasswordField,
      loginDetected: hasPasswordField || (loginUrl && (hasUserField || hasLoginButton || loginText)),
      captcha,
      verification,
    };
  }), { retry: true, actionLabel: 'observar página' });
  s._title = data.title || s._title;
  rememberPage(s);
  const blocker = detectBlockers(data);
  if (blocker === 'captcha') {
    if (s.blocker !== 'captcha') s.captchaSince = Date.now();
    s.blocker = 'captcha';
    s.mode = 'manual'; // congela o agente; quem resolve é o Israel
  } else if (blocker) {
    s.blocker = blocker;
  } else {
    s.blocker = null;
    s.captchaSince = null;
  }
  await snapshot(s, { force: true });
  return { url: safePageUrl(s), ...data, status: publicStatus(s) };
}

/** Só considera login/captcha/2FA quando foi detectado na página real. */
export function detectBlockers(observation) {
  if (!observation) return null;
  if (observation.captcha) return 'captcha';
  if (observation.verification) return 'verification';
  if (observation.loginDetected || observation.hasPasswordField) return 'login';
  return null;
}

const RETRYABLE_ACTIONS = new Set(['move', 'scroll', 'back', 'forward', 'reload', 'tab-switch']);
const ALLOWED_KEYS = new Set([
  'Enter', 'Backspace', 'Delete', 'Tab', 'Escape', 'Space',
  'ArrowUp', 'ArrowDown', 'ArrowLeft', 'ArrowRight',
  'Home', 'End', 'PageUp', 'PageDown',
]);

export async function act(id, action, manual = false) {
  const s = get(id);
  guard(s, manual);
  const type = String(action?.type || '');
  let actionResult = null;
  const viewport = actualViewport(s);
  const point = () => ({
    x: Math.round(clampNumber(action?.x, 0, Math.max(0, viewport.width - 1), 0)),
    y: Math.round(clampNumber(action?.y, 0, Math.max(0, viewport.height - 1), 0)),
  });
  const requireFocused = async () => {
    if (!action?.requireFocused) return null;
    const info = await focusedField(s);
    if (!info.editable) {
      throw new BrowserError('Toque primeiro no campo da página para digitar.', {
        code: 'no_focused_field', sessionId: s.id, retryUrl: s.lastUrl,
      });
    }
    return info;
  };

  const run = async () => {
    const p = s.page;
    switch (type) {
      case 'click': {
        if (action.index !== undefined && action.index !== null) {
          await p.locator(`[data-rael-index="${Number(action.index)}"]`).first().click({ timeout: 10000 });
        } else if (action.selector) {
          await p.click(action.selector, { timeout: 10000 });
        } else {
          const { x, y } = point();
          // Toque de celular vira clique real no ponto exato da página remota.
          if (typeof p.touchscreen?.tap === 'function' && manual) {
            await p.touchscreen.tap(x, y).catch(async () => {
              await p.mouse.click(x, y, { button: 'left' });
            });
          } else {
            await p.mouse.click(x, y, { button: action.button || 'left' });
          }
          actionResult = { clicked: { x, y } };
        }
        await p.waitForTimeout?.(90).catch(() => {});
        actionResult = { ...(actionResult || {}), focused: await focusedField(s).catch(() => null) };
        break;
      }
      case 'move': {
        const { x, y } = point();
        await p.mouse.move(x, y);
        break;
      }
      case 'fill': {
        const isPassword = await p.evaluate((idx) => {
          const el = document.querySelector(`[data-rael-index="${idx}"]`);
          return el?.getAttribute('type') === 'password';
        }, Number(action.index)).catch(() => false);
        if (isPassword && !manual) {
          throw new BrowserError('Campo de senha: só o Israel preenche, no controle manual do cartão do navegador.', {
            code: 'password_manual_only', sessionId: s.id, retryUrl: s.lastUrl,
          });
        }
        await p.locator(`[data-rael-index="${Number(action.index)}"]`).first().fill(String(action.text ?? ''), { timeout: 10000 });
        actionResult = { focused: await focusedField(s).catch(() => null) };
        break;
      }
      case 'type': {
        const text = String(action.text ?? '').slice(0, 2000);
        if (action.selector) {
          await p.fill(action.selector, text);
        } else {
          await requireFocused();
          if (text) {
            // insertText preserva acentos e é rápido; type é o reserva.
            if (typeof p.keyboard.insertText === 'function') await p.keyboard.insertText(text);
            else await p.keyboard.type(text);
          }
        }
        actionResult = { focused: await focusedField(s).catch(() => null) };
        break;
      }
      case 'key': {
        const key = String(action.key || '');
        if (!ALLOWED_KEYS.has(key)) {
          throw new BrowserError('Essa tecla não está liberada no navegador espelhado.', {
            code: 'key_not_allowed', sessionId: s.id, retryUrl: s.lastUrl,
          });
        }
        if (['Backspace', 'Delete', 'Enter'].includes(key)) await requireFocused();
        await p.keyboard.press(key);
        actionResult = { focused: await focusedField(s).catch(() => null) };
        break;
      }
      case 'scroll': {
        const dx = Math.round(clampNumber(action.dx, -3000, 3000, 0));
        const dy = Math.round(clampNumber(action.dy, -3000, 3000, 600));
        if (Number.isFinite(Number(action.x)) && Number.isFinite(Number(action.y))) {
          const { x, y } = point();
          await p.mouse.move(x, y).catch(() => {});
        }
        await p.mouse.wheel(dx, dy);
        actionResult = { scrolled: { dx, dy } };
        break;
      }
      case 'back': await p.goBack({ waitUntil: 'domcontentloaded' }).catch(() => {}); break;
      case 'forward': await p.goForward({ waitUntil: 'domcontentloaded' }).catch(() => {}); break;
      case 'reload': await p.reload({ waitUntil: 'domcontentloaded' }); break;
      case 'tab-new': s.page = await s.context.newPage(); break;
      case 'tab-switch': {
        const pages = s.context.pages();
        if (!pages[action.index]) throw new BrowserError('Essa aba não existe mais.', { code: 'tab_missing', sessionId: s.id, retryUrl: s.lastUrl });
        s.page = pages[action.index];
        await s.page.bringToFront();
        break;
      }
      case 'tab-close': {
        const pages = s.context.pages();
        if (pages.length <= 1) throw new BrowserError('Não feche a única aba; encerre a sessão.', { code: 'tab_missing', sessionId: s.id, retryUrl: s.lastUrl });
        await (pages[action.index] || s.page).close();
        s.page = s.context.pages()[0];
        break;
      }
      default:
        throw new BrowserError('Não reconheci essa ação no navegador.', { code: 'unknown_action', sessionId: s.id, retryUrl: s.lastUrl });
    }
  };

  await withRecovery(s, run, {
    retry: RETRYABLE_ACTIONS.has(type),
    actionLabel: `ação ${type || 'desconhecida'}`,
  });

  // Acabamento rápido: toque/digitação/rolagem não podem esperar 350 ms nem
  // gravar snapshot a cada tecla, senão o controle manual parece travado.
  const fastManual = manual && ['click', 'type', 'key', 'scroll', 'move'].includes(type);
  try {
    if (!fastManual) await s.page.waitForTimeout(250);
    else if (type === 'click') await s.page.waitForTimeout(60);
    s._title = await s.page.title().catch(() => s._title || '');
  } catch (e) {
    if (isClosedError(e)) await recoverSession(s.id).catch(() => {});
  }
  rememberPage(s);
  log(s, `${manual ? 'manual' : 'ia'}: ${type}`, action?.url || action?.key || '');
  await snapshot(s, { force: !fastManual });
  return { ...publicStatus(s), ...(actionResult ? { actionResult } : {}) };
}

export function setMode(id, mode) {
  const s = get(id);
  s.mode = mode === 'manual' ? 'manual' : 'ai';
  if (s.mode === 'ai') {
    s.paused = false;
    // Devolver pra IA = Israel terminou (ex.: resolveu o captcha).
    s.blocker = null;
    s.captchaSince = null;
  }
  log(s, s.mode === 'manual' ? 'controle assumido pelo usuário' : 'controle devolvido à IA');
  return publicStatus(s);
}

export function setPaused(id, paused) {
  const s = get(id);
  s.paused = Boolean(paused);
  log(s, s.paused ? 'automação pausada' : 'automação retomada');
  return publicStatus(s);
}

export async function stopSession(id) {
  const s = sessions.get(id);
  sessions.delete(id);
  if (s) {
    s.storageState = null;
    s.reconnect = null;
    await s.browser?.close?.().catch(() => {});
  }
  return { ok: true };
}

export const browserAvailable = async () => { try { await load(); return true; } catch { return false; } };
