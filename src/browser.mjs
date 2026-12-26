import { randomBytes } from 'node:crypto';

/**
 * Navegador real da RAEL.AI (v0.3):
 *  - REMOTO (principal): Chrome de verdade no Browserless, conectado via
 *    Playwright `chromium.connectOverCDP('wss://production-sfo.browserless.io?token=…')`
 *    (formato da documentação oficial do Browserless). O token é do Israel,
 *    fica só no aparelho dele e chega ao servidor só para abrir a sessão —
 *    nunca é gravado nem aparece em log/resposta.
 *  - LOCAL (avançado): Chromium no próprio servidor, só com token de admin.
 * Sem Playwright instalado, toda chamada falha com instrução clara.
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
    throw new Error('Playwright não instalado neste servidor. Rode: npm install playwright-core. Para o navegador real gratuito, cole seu token do Browserless em Ajustes.');
  }
}
/** Só para testes: injeta um Playwright fake (sem token real, sem rede). */
export function setPlaywrightForTests(fake) { playwrightForTests = fake; }

export const BROWSERLESS_DEFAULT_ENDPOINT = 'wss://production-sfo.browserless.io';
export const VIEWPORT = { width: 1280, height: 800 };

const sessions = new Map();
const BLOCKED = /^(file|javascript|data|chrome|about|view-source):/i;

export function assertSafeUrl(url) {
  let u;
  try { u = new URL(url); } catch { throw new Error('URL inválida.'); }
  if (BLOCKED.test(url) || !['http:', 'https:'].includes(u.protocol)) throw new Error('Esquema de URL bloqueado por segurança. Use http(s).');
  return u.href;
}

function get(id) {
  const s = sessions.get(id);
  if (!s) throw new Error('Sessão de navegador não encontrada ou já encerrada. Inicie o navegador de novo na aba Sites.');
  if (Date.now() - s.createdAt > 15 * 60 * 1000) {
    sessions.delete(id);
    s.browser.close().catch(() => {});
    throw new Error('A sessão do navegador expirou (sessões gratuitas são curtas). Inicie de novo na aba Sites.');
  }
  return s;
}
export function sessionInfo(id) {
  const s = sessions.get(id);
  return s ? { remote: s.remote, needsAdmin: s.needsAdmin } : null;
}
function log(s, action, detail = '') {
  // Nunca registra texto digitado (pode ser senha no modo manual).
  const safe = /digitar|type|preencher|fill/i.test(action) ? '' : String(detail).slice(0, 300);
  s.history.push({ at: new Date().toISOString(), action, detail: safe });
  if (s.history.length > 200) s.history.shift();
}
function guard(s, manual) {
  if (s.paused && !manual) throw new Error('Automação pausada. Retome ou assuma o controle manual.');
  if (s.mode === 'manual' && !manual) throw new Error('Modo manual ativo: a IA não executa ações até você devolver o controle.');
  if (s.mode === 'ai' && manual) throw new Error('Assuma o controle antes de enviar comandos manuais.');
}

function browserlessEndpoint(token, endpoint) {
  const base = String(endpoint || process.env.RAEL_BROWSERLESS_ENDPOINT || BROWSERLESS_DEFAULT_ENDPOINT).trim();
  let url;
  try { url = new URL(base); } catch { throw new Error('Endpoint do navegador remoto inválido.'); }
  const testOverride = process.env.NODE_ENV !== 'production' && process.env.RAEL_BROWSERLESS_ENDPOINT;
  if (url.protocol !== 'wss:' && !(testOverride && url.protocol === 'ws:')) {
    throw new Error('O endpoint do navegador remoto precisa ser wss:// (seguro).');
  }
  if (!testOverride && !/(^|\.)browserless\.io$/i.test(url.hostname)) {
    throw new Error('Por segurança, o navegador remoto só conecta no Browserless (browserless.io).');
  }
  url.searchParams.set('token', token);
  if (!url.searchParams.has('timeout')) url.searchParams.set('timeout', '110000');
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

/**
 * Inicia sessão. Com `browserlessToken`: Chrome real remoto (sem token de
 * admin; o token do Browserless não é guardado). Sem token: Chromium local
 * (o servidor só permite com RAEL_ADMIN_TOKEN).
 */
export async function startSession({ browserlessToken = '', endpoint = '' } = {}) {
  const pw = await load();
  const token = String(browserlessToken || '').trim();
  let browser;
  let remote = false;
  if (token) {
    remote = true;
    try {
      browser = await pw.chromium.connectOverCDP(browserlessEndpoint(token, endpoint));
    } catch (e) {
      const msg = String(e.message || e).replaceAll(token, '•••');
      throw new Error(
        /401|403|unauthorized|forbidden|token/i.test(msg)
          ? 'O Browserless recusou seu token. Confira se copiou o token inteiro da conta gratuita e tente de novo.'
          : `Não consegui ligar o navegador real no Browserless (${msg.slice(0, 200)}). A cota gratuita pode ter acabado ou a sessão anterior ainda está aberta — espere um pouco e tente de novo.`,
      );
    }
  } else {
    browser = await launchLocal(pw);
  }
  // No Browserless o navegador já abre com um contexto padrão.
  let context = browser.contexts?.()[0];
  if (!context) {
    const proxy = process.env.RAEL_BROWSER_PROXY || process.env.HTTPS_PROXY || process.env.https_proxy;
    context = await browser.newContext({
      viewport: VIEWPORT, locale: 'pt-BR',
      ...(proxy ? { proxy: { server: proxy, bypass: '127.0.0.1,localhost' } } : {}),
    });
  }
  let page = context.pages?.()[0];
  if (!page) page = await context.newPage();
  await page.setViewportSize?.(VIEWPORT).catch(() => {});
  const id = randomBytes(18).toString('base64url');
  const s = {
    id, browser, context, page, remote, needsAdmin: !remote,
    mode: 'ai', paused: false, history: [], createdAt: Date.now(), _title: '',
  };
  sessions.set(id, s);
  log(s, remote ? 'navegador real ligado (Browserless)' : 'sessão local iniciada');
  return status(id);
}

export function status(id) {
  const s = get(id);
  return {
    id, mode: s.mode, paused: s.paused, remote: s.remote,
    url: s.page.url(), title: s._title || '',
    tabs: s.context.pages().map((p, i) => ({ index: i, url: p.url(), active: p === s.page })),
    history: s.history.slice(-50),
    viewport: VIEWPORT,
  };
}

export async function goto(id, url, manual = false) {
  const s = get(id); guard(s, manual);
  const safe = assertSafeUrl(url);
  await s.page.goto(safe, { waitUntil: 'domcontentloaded', timeout: 45000 });
  s._title = await s.page.title().catch(() => '');
  log(s, manual ? 'manual: navegar' : 'navegar', safe);
  return status(id);
}

export async function screenshot(id) {
  const s = get(id);
  return s.page.screenshot({ type: 'jpeg', quality: 65 });
}

export async function pageText(id) {
  const s = get(id);
  const text = await s.page.evaluate(() => document.body?.innerText?.slice(0, 8000) || '');
  return { url: s.page.url(), title: await s.page.title().catch(() => ''), text };
}

/**
 * Observação para o agente: texto visível + elementos clicáveis/preenchíveis
 * numerados. Campos de senha são marcados e o agente nunca os preenche.
 */
export async function observe(id) {
  const s = get(id);
  const data = await s.page.evaluate(() => {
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
    return {
      title: document.title || '',
      text: (document.body?.innerText || '').slice(0, 7000),
      elements,
      hasPasswordField: elements.some(e => e.password),
      captcha: /captcha|verify you are human|verifique que você é humano|are you a robot/i.test(document.body?.innerText || '')
        || Boolean(document.querySelector('iframe[src*="captcha"], iframe[src*="recaptcha"], iframe[src*="hcaptcha"], .g-recaptcha, .h-captcha')),
    };
  });
  s._title = data.title || s._title;
  return { url: s.page.url(), ...data };
}

export function detectBlockers(observation) {
  if (observation.captcha) return 'captcha';
  if (observation.hasPasswordField) return 'login';
  return null;
}

export async function act(id, action, manual = false) {
  const s = get(id); guard(s, manual);
  const p = s.page;
  switch (action.type) {
    case 'click':
      if (action.index !== undefined && action.index !== null) {
        await p.locator(`[data-rael-index="${Number(action.index)}"]`).first().click({ timeout: 10000 });
      } else if (action.selector) await p.click(action.selector, { timeout: 10000 });
      else await p.mouse.click(action.x, action.y, { button: action.button || 'left' });
      break;
    case 'move': await p.mouse.move(action.x, action.y); break;
    case 'fill': {
      // O agente nunca preenche senha; login é sempre manual, pelo Israel.
      const isPassword = await p.evaluate((idx) => {
        const el = document.querySelector(`[data-rael-index="${idx}"]`);
        return el?.getAttribute('type') === 'password';
      }, Number(action.index)).catch(() => false);
      if (isPassword && !manual) throw new Error('Campo de senha: só o Israel preenche, no controle manual.');
      await p.locator(`[data-rael-index="${Number(action.index)}"]`).first().fill(String(action.text ?? ''), { timeout: 10000 });
      break;
    }
    case 'type':
      if (action.selector) await p.fill(action.selector, action.text ?? '');
      else await p.keyboard.type(action.text ?? '');
      break;
    case 'key': await p.keyboard.press(action.key); break;
    case 'scroll': await p.mouse.wheel(0, action.dy ?? 600); break;
    case 'back': await p.goBack({ waitUntil: 'domcontentloaded' }).catch(() => {}); break;
    case 'forward': await p.goForward({ waitUntil: 'domcontentloaded' }).catch(() => {}); break;
    case 'reload': await p.reload({ waitUntil: 'domcontentloaded' }); break;
    case 'tab-new': s.page = await s.context.newPage(); break;
    case 'tab-switch': {
      const pages = s.context.pages();
      if (!pages[action.index]) throw new Error('Aba inexistente.');
      s.page = pages[action.index]; await s.page.bringToFront(); break;
    }
    case 'tab-close': {
      const pages = s.context.pages();
      if (pages.length <= 1) throw new Error('Não feche a única aba; encerre a sessão.');
      await (pages[action.index] || s.page).close();
      s.page = s.context.pages()[0]; break;
    }
    default: throw new Error(`Ação desconhecida: ${action.type}`);
  }
  await p.waitForTimeout(350).catch(() => {});
  s._title = await p.title().catch(() => '');
  log(s, `${manual ? 'manual' : 'ia'}: ${action.type}`, action.url || action.key || '');
  return status(id);
}

export function setMode(id, mode) {
  const s = get(id);
  s.mode = mode; s.paused = mode === 'manual' ? s.paused : false;
  log(s, mode === 'manual' ? 'controle assumido pelo usuário' : 'controle devolvido à IA');
  return status(id);
}
export function setPaused(id, paused) {
  const s = get(id); s.paused = paused;
  log(s, paused ? 'automação pausada' : 'automação retomada');
  return status(id);
}
export async function stopSession(id) {
  const s = get(id);
  sessions.delete(id);
  await s.browser.close().catch(() => {});
  return { ok: true };
}
export const browserAvailable = async () => { try { await load(); return true; } catch { return false; } };
