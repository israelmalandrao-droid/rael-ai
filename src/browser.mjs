/**
 * Navegador remoto real via Playwright (opcional).
 * Sem Playwright instalado, toda chamada falha com instrução clara — nada é simulado.
 */
let playwright = null, loadError = null;
async function load() {
  if (playwright) return playwright;
  try { playwright = await import('playwright'); return playwright; }
  catch (e) {
    loadError = e;
    throw new Error('Playwright não instalado neste servidor. Rode: npm run browser:install (instala o pacote e o Chromium). Em hospedagem serverless (Vercel/Cloudflare) navegador persistente não roda — use uma VM/container (Dockerfile incluso) ou serviço de navegador remoto.');
  }
}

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
  if (!s) throw new Error('Sessão de navegador não encontrada ou já encerrada.');
  return s;
}
function log(s, action, detail = '') {
  s.history.push({ at: new Date().toISOString(), action, detail: String(detail).slice(0, 300) });
  if (s.history.length > 200) s.history.shift();
}
function guard(s, manual) {
  if (s.paused && !manual) throw new Error('Automação pausada. Retome ou assuma o controle manual.');
  if (s.mode === 'manual' && !manual) throw new Error('Modo manual ativo: a IA não executa ações até você devolver o controle.');
  if (s.mode === 'ai' && manual) throw new Error('Assuma o controle antes de enviar comandos manuais.');
}

export async function startSession() {
  const pw = await load();
  let browser;
  try {
    browser = await pw.chromium.launch({ headless: true, args: ['--no-sandbox'] });
  } catch (e) {
    // Fallback: usa o Chromium completo já instalado (ex.: RAEL_CHROME_PATH ou cache do Playwright)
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
    browser = await pw.chromium.launch({ headless: true, executablePath: exe, args: ['--no-sandbox'] });
  }
  const proxy = process.env.RAEL_BROWSER_PROXY || process.env.HTTPS_PROXY || process.env.https_proxy;
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, locale: 'pt-BR', ...(proxy ? { proxy: { server: proxy, bypass: '127.0.0.1,localhost' } } : {}) });
  const page = await context.newPage();
  const id = Math.random().toString(36).slice(2, 10);
  const s = { id, browser, context, page, mode: 'ai', paused: false, history: [], createdAt: Date.now() };
  sessions.set(id, s);
  log(s, 'sessão iniciada');
  return status(id);
}

export function status(id) {
  const s = get(id);
  return {
    id, mode: s.mode, paused: s.paused,
    url: s.page.url(), title: s._title || '',
    tabs: s.context.pages().map((p, i) => ({ index: i, url: p.url(), active: p === s.page })),
    history: s.history.slice(-50),
    viewport: { width: 1280, height: 800 },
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
  return s.page.screenshot({ type: 'png' });
}

export async function pageText(id) {
  const s = get(id);
  const text = await s.page.evaluate(() => document.body?.innerText?.slice(0, 8000) || '');
  return { url: s.page.url(), title: await s.page.title().catch(() => ''), text };
}

export async function act(id, action, manual = false) {
  const s = get(id); guard(s, manual);
  const p = s.page;
  switch (action.type) {
    case 'click':
      if (action.selector) await p.click(action.selector, { timeout: 10000 });
      else await p.mouse.click(action.x, action.y, { button: action.button || 'left' });
      break;
    case 'move': await p.mouse.move(action.x, action.y); break;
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
  await p.waitForTimeout(250).catch(() => {});
  s._title = await s.page.title().catch(() => '');
  log(s, `${manual ? 'manual' : 'ia'}: ${action.type}`, action.selector || action.text || action.key || '');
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
