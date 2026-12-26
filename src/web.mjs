import http from 'node:http';
import https from 'node:https';
import dns from 'node:dns/promises';
import net from 'node:net';
import zlib from 'node:zlib';
import { randomBytes } from 'node:crypto';

/**
 * Acesso real a sites da RAEL.AI (v0.3) — sem navegador pesado:
 *  - leitura de páginas públicas (fetch + extração de texto/links/formulários);
 *  - pesquisa na web por vários buscadores públicos sem chave, em cadeia
 *    (se um recusa o IP do servidor gratuito, tenta o próximo);
 *  - login em sites simples por formulário, com cookies de sessão só em
 *    memória temporária (senha nunca é gravada, nem em disco nem em log).
 *
 * Segurança: anti-SSRF rigoroso — só HTTP/HTTPS público; localhost, IPs
 * privados/link-local e metadados de nuvem são bloqueados, inclusive em
 * redirecionamentos. O IP validado é fixado na conexão (anti DNS-rebinding).
 * Exceção de teste: `allowLocal` (só loopback) via flag interna que o
 * servidor só aceita fora de produção.
 */

export class WebError extends Error {
  constructor(message, { code = 'web_error', status = 0 } = {}) {
    super(message);
    this.code = code;
    this.status = status;
  }
}

export const WEB_USER_AGENT = 'RAEL.AI/0.3 (+https://rael-ai.onrender.com; leitor de páginas a pedido do usuário)';
const MAX_BYTES = 2 * 1024 * 1024;
const TIMEOUT_MS = 12000;

/* ---------------- Anti-SSRF ---------------- */

function isPrivateIp(ip) {
  if (net.isIPv4(ip)) {
    const [a, b] = ip.split('.').map(Number);
    return a === 0 || a === 10 || a === 127
      || (a === 169 && b === 254)                    // link-local / metadados
      || (a === 172 && b >= 16 && b <= 31)
      || (a === 192 && b === 168)
      || (a === 192 && b === 0)
      || (a === 198 && (b === 18 || b === 19))       // benchmarking
      || a >= 224;                                   // multicast/reservado
  }
  if (net.isIPv6(ip)) {
    const low = ip.toLowerCase();
    if (low === '::1' || low === '::') return true;
    if (low.startsWith('fe8') || low.startsWith('fe9') || low.startsWith('fea') || low.startsWith('feb')) return true; // fe80::/10
    if (low.startsWith('fc') || low.startsWith('fd')) return true; // unique local
    if (low.startsWith('ff')) return true;                          // multicast
    const mapped = low.match(/::ffff:(\d+\.\d+\.\d+\.\d+)$/);
    if (mapped) return isPrivateIp(mapped[1]);
    return false;
  }
  return true; // não é IP válido: trata como perigoso
}

const isLoopback = (host, ip) =>
  host === 'localhost' || host.endsWith('.localhost')
  || ip === '127.0.0.1' || ip === '::1' || /^127\./.test(ip || '');

/**
 * Valida a URL e resolve o host. Retorna { url, ip, family } com o IP que
 * será fixado na conexão. Lança WebError se for endereço interno/perigoso.
 */
export async function assertPublicUrl(rawUrl, { allowLocal = false } = {}) {
  let url;
  try { url = new URL(String(rawUrl || '').trim()); } catch {
    throw new WebError('Esse endereço não parece válido. Confira a URL e tente de novo.', { code: 'bad_url' });
  }
  if (!['http:', 'https:'].includes(url.protocol)) {
    throw new WebError('Por segurança, só abro endereços http:// ou https://.', { code: 'bad_url' });
  }
  if (url.username || url.password) {
    throw new WebError('Não abro endereços com usuário/senha embutidos na URL. Use o formulário de login da aba Sites.', { code: 'bad_url' });
  }
  const host = url.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (host === 'metadata.google.internal' || host.endsWith('.local') || host.endsWith('.internal')) {
    throw new WebError('Esse endereço é interno e foi bloqueado por segurança.', { code: 'ssrf_blocked' });
  }
  let addresses;
  if (net.isIP(host)) {
    addresses = [{ address: host, family: net.isIPv6(host) ? 6 : 4 }];
  } else {
    try {
      addresses = await dns.lookup(host, { all: true, verbatim: true });
    } catch {
      throw new WebError(`Não consegui encontrar o site ${host}. Confira o endereço e tente de novo.`, { code: 'dns' });
    }
    if (!addresses.length) throw new WebError(`Não consegui encontrar o site ${host}.`, { code: 'dns' });
  }
  for (const { address } of addresses) {
    if (allowLocal && isLoopback(host, address)) continue;
    if (isPrivateIp(address)) {
      throw new WebError('Esse endereço aponta para a rede interna e foi bloqueado por segurança.', { code: 'ssrf_blocked' });
    }
  }
  const chosen = addresses[0];
  return { url, ip: chosen.address, family: chosen.family };
}

/* ---------------- Sessões de site (cookies só em memória) ---------------- */

const sessions = new Map(); // id -> { cookies: Map, createdAt, expiresAt, host }
const SESSION_TTL_MS = 30 * 60 * 1000;

export function createWebSession() {
  if (sessions.size > 500) { // limpa expiradas / teto simples
    const now = Date.now();
    for (const [id, s] of sessions) if (s.expiresAt < now) sessions.delete(id);
    if (sessions.size > 500) sessions.clear();
  }
  const id = randomBytes(24).toString('base64url');
  sessions.set(id, { cookies: new Map(), createdAt: Date.now(), expiresAt: Date.now() + SESSION_TTL_MS, host: '' });
  return id;
}

export function getWebSession(id) {
  if (!id || typeof id !== 'string') return null;
  const s = sessions.get(id);
  if (!s) return null;
  if (s.expiresAt < Date.now()) { sessions.delete(id); return null; }
  s.expiresAt = Date.now() + SESSION_TTL_MS; // renova com o uso
  return s;
}

export function endWebSession(id) {
  return sessions.delete(id);
}

function storeCookies(session, setCookieHeaders, requestUrl) {
  if (!session || !setCookieHeaders?.length) return;
  for (const raw of setCookieHeaders) {
    const [pair, ...attrs] = String(raw).split(';');
    const eq = pair.indexOf('=');
    if (eq < 1) continue;
    const name = pair.slice(0, eq).trim();
    const value = pair.slice(eq + 1).trim();
    const cookie = { name, value, domain: requestUrl.hostname.toLowerCase(), path: '/', secure: false, expires: 0 };
    for (const attr of attrs) {
      const [k, v] = attr.split('=').map(x => x?.trim());
      const key = (k || '').toLowerCase();
      if (key === 'domain' && v) cookie.domain = v.replace(/^\./, '').toLowerCase();
      else if (key === 'path' && v) cookie.path = v;
      else if (key === 'secure') cookie.secure = true;
      else if (key === 'max-age') cookie.expires = Date.now() + Number(v || 0) * 1000;
      else if (key === 'expires' && v) cookie.expires = Date.parse(v) || 0;
    }
    const id = `${cookie.domain}|${cookie.path}|${name}`;
    if (!value || (cookie.expires && cookie.expires < Date.now())) session.cookies.delete(id);
    else session.cookies.set(id, cookie);
  }
}

function cookieHeader(session, url) {
  if (!session?.cookies.size) return '';
  const host = url.hostname.toLowerCase();
  const now = Date.now();
  const pairs = [];
  for (const [id, c] of session.cookies) {
    if (c.expires && c.expires < now) { session.cookies.delete(id); continue; }
    const domainOk = host === c.domain || host.endsWith('.' + c.domain);
    const pathOk = url.pathname.startsWith(c.path);
    const secureOk = !c.secure || url.protocol === 'https:';
    if (domainOk && pathOk && secureOk) pairs.push(`${c.name}=${c.value}`);
  }
  return pairs.join('; ');
}

/* ---------------- Busca de página (com redirects validados) ---------------- */

function decodeBody(buffer, contentType) {
  let charset = /charset=([\w-]+)/i.exec(contentType || '')?.[1]?.toLowerCase();
  if (!charset) {
    const head = buffer.subarray(0, 2048).toString('latin1');
    charset = /<meta[^>]+charset=["']?([\w-]+)/i.exec(head)?.[1]?.toLowerCase();
  }
  for (const label of [charset, 'utf-8', 'windows-1252']) {
    if (!label) continue;
    try { return new TextDecoder(label).decode(buffer); } catch { /* próximo */ }
  }
  return buffer.toString('utf8');
}

function requestOnce({ url, ip, family }, { method, body, headers, session, timeoutMs }) {
  return new Promise((resolve, reject) => {
    const lib = url.protocol === 'https:' ? https : http;
    const finalHeaders = {
      'User-Agent': WEB_USER_AGENT,
      Accept: 'text/html,application/xhtml+xml,text/plain;q=0.9,*/*;q=0.5',
      'Accept-Language': 'pt-BR,pt;q=0.9,en;q=0.7',
      'Accept-Encoding': 'gzip, deflate, br',
      ...headers,
    };
    const cookies = cookieHeader(session, url);
    if (cookies) finalHeaders.Cookie = cookies;
    if (body) finalHeaders['Content-Length'] = Buffer.byteLength(body);
    const req = lib.request({
      protocol: url.protocol,
      hostname: url.hostname,
      port: url.port || undefined,
      path: url.pathname + url.search,
      method,
      headers: finalHeaders,
      servername: url.hostname,
      // Fixa o IP já validado: o DNS não é consultado de novo (anti-rebinding).
      lookup: (hostname, opts, cb) => {
        if (opts?.all) cb(null, [{ address: ip, family }]);
        else cb(null, ip, family);
      },
      timeout: timeoutMs,
    }, (res) => {
      const chunks = [];
      let size = 0;
      let stream = res;
      const enc = String(res.headers['content-encoding'] || '').toLowerCase();
      if (enc.includes('gzip')) stream = res.pipe(zlib.createGunzip());
      else if (enc.includes('deflate')) stream = res.pipe(zlib.createInflate());
      else if (enc.includes('br')) stream = res.pipe(zlib.createBrotliDecompress());
      stream.on('data', (chunk) => {
        size += chunk.length;
        if (size > MAX_BYTES) {
          req.destroy();
          reject(new WebError('Essa página é grande demais para eu ler aqui (limite de 2 MB).', { code: 'too_big' }));
          return;
        }
        chunks.push(chunk);
      });
      stream.on('end', () => resolve({
        status: res.statusCode,
        headers: res.headers,
        body: Buffer.concat(chunks),
      }));
      stream.on('error', () => reject(new WebError('A página veio quebrada no meio do caminho. Tente de novo.', { code: 'network' })));
    });
    req.on('timeout', () => req.destroy(new Error('timeout')));
    req.on('error', (e) => {
      if (e instanceof WebError) return reject(e);
      reject(new WebError(
        e.message === 'timeout'
          ? 'O site demorou demais para responder. Tente de novo em instantes.'
          : `Não consegui abrir o site (${e.code || e.message}). Ele pode estar fora do ar ou bloqueando o acesso.`,
        { code: 'network' },
      ));
    });
    if (body) req.write(body);
    req.end();
  });
}

/**
 * Busca uma página seguindo redirects (cada um revalidado contra SSRF).
 * Retorna { status, finalUrl, contentType, html/texto bruto decodificado }.
 */
export async function fetchPage(rawUrl, {
  session = null, method = 'GET', body = null, headers = {},
  allowLocal = false, timeoutMs = TIMEOUT_MS, maxRedirects = 5,
} = {}) {
  let current = rawUrl;
  let currentMethod = method;
  let currentBody = body;
  let currentHeaders = { ...headers };
  for (let hop = 0; hop <= maxRedirects; hop++) {
    const target = await assertPublicUrl(current, { allowLocal });
    const res = await requestOnce(target, {
      method: currentMethod, body: currentBody, headers: currentHeaders, session, timeoutMs,
    });
    storeCookies(session, res.headers['set-cookie'], target.url);
    if (session) session.host = target.url.hostname;
    const location = res.headers.location;
    if ([301, 302, 303, 307, 308].includes(res.status) && location) {
      if (hop === maxRedirects) {
        throw new WebError('O site redirecionou vezes demais. Tente abrir o endereço final direto.', { code: 'redirects' });
      }
      current = new URL(location, target.url).toString();
      if (res.status === 303 || ((res.status === 301 || res.status === 302) && currentMethod === 'POST')) {
        currentMethod = 'GET';
        currentBody = null;
        delete currentHeaders['Content-Type'];
      }
      currentHeaders = { ...currentHeaders, Referer: target.url.toString() };
      continue;
    }
    const contentType = String(res.headers['content-type'] || '');
    return {
      status: res.status,
      finalUrl: target.url.toString(),
      contentType,
      text: decodeBody(res.body, contentType),
    };
  }
  throw new WebError('Não consegui abrir o site.', { code: 'network' });
}

/* ---------------- Extração de conteúdo ---------------- */

const ENTITIES = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", nbsp: ' ', ndash: '–', mdash: '—', hellip: '…', copy: '©', reg: '®', trade: '™', laquo: '«', raquo: '»', ccedil: 'ç', atilde: 'ã', otilde: 'õ', aacute: 'á', eacute: 'é', iacute: 'í', oacute: 'ó', uacute: 'ú', agrave: 'à', ecirc: 'ê', ocirc: 'ô' };
export function decodeEntities(s) {
  return String(s || '')
    .replace(/&#x([0-9a-f]+);/gi, (_, h) => String.fromCodePoint(parseInt(h, 16)))
    .replace(/&#(\d+);/g, (_, d) => String.fromCodePoint(Number(d)))
    .replace(/&([a-z]+);/gi, (m, name) => ENTITIES[name.toLowerCase()] ?? m);
}

function attr(tag, name) {
  const m = new RegExp(`${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i').exec(tag);
  return decodeEntities(m?.[1] ?? m?.[2] ?? m?.[3] ?? '');
}

function stripTags(html) {
  return decodeEntities(String(html || '').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim();
}

export function extractLinks(html, baseUrl, limit = 60) {
  const links = [];
  const seen = new Set();
  const re = /<a\b[^>]*href\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s>]+))[^>]*>([\s\S]*?)<\/a>/gi;
  let m;
  while ((m = re.exec(html)) && links.length < limit) {
    const href = decodeEntities(m[1] ?? m[2] ?? m[3] ?? '').trim();
    if (!href || /^(javascript:|mailto:|tel:|#)/i.test(href)) continue;
    let url;
    try { url = new URL(href, baseUrl); } catch { continue; }
    if (!['http:', 'https:'].includes(url.protocol)) continue;
    url.hash = '';
    const text = stripTags(m[4]).slice(0, 140);
    if (!text || seen.has(url.toString())) continue;
    seen.add(url.toString());
    links.push({ text, url: url.toString() });
  }
  return links;
}

export function extractForms(html, baseUrl) {
  const forms = [];
  const labelFor = {};
  for (const m of String(html).matchAll(/<label\b[^>]*for\s*=\s*["']([^"']+)["'][^>]*>([\s\S]*?)<\/label>/gi)) {
    labelFor[m[1]] = stripTags(m[2]);
  }
  for (const fm of String(html).matchAll(/<form\b([^>]*)>([\s\S]*?)<\/form>/gi)) {
    const [, attrs, inner] = fm;
    const fields = [];
    for (const im of inner.matchAll(/<input\b([^>]*)>/gi)) {
      const tag = im[1];
      const type = (attr(tag, 'type') || 'text').toLowerCase();
      const name = attr(tag, 'name');
      if (!name || ['submit', 'button', 'image', 'reset', 'file'].includes(type)) continue;
      fields.push({
        name, type,
        label: labelFor[attr(tag, 'id')] || attr(tag, 'aria-label') || attr(tag, 'placeholder') || name,
        placeholder: attr(tag, 'placeholder'),
        required: /\brequired\b/i.test(tag),
        value: type === 'hidden' ? attr(tag, 'value') : '',
        checked: /\bchecked\b/i.test(tag),
      });
    }
    for (const sm of inner.matchAll(/<select\b([^>]*)>([\s\S]*?)<\/select>/gi)) {
      const name = attr(sm[1], 'name');
      if (!name) continue;
      const selected = /<option\b[^>]*\bselected\b[^>]*value\s*=\s*["']([^"']*)["']/i.exec(sm[2])
        || /<option\b[^>]*value\s*=\s*["']([^"']*)["']/i.exec(sm[2]);
      fields.push({ name, type: 'hidden', label: name, placeholder: '', required: false, value: decodeEntities(selected?.[1] || ''), checked: false });
    }
    const isLogin = fields.some(f => f.type === 'password');
    let action;
    try { action = new URL(attr(attrs, 'action') || baseUrl, baseUrl).toString(); } catch { action = baseUrl; }
    const submit = /<button\b[^>]*>([\s\S]*?)<\/button>/i.exec(inner)
      || /<input\b[^>]*type\s*=\s*["']submit["'][^>]*value\s*=\s*["']([^"']*)["']/i.exec(inner);
    forms.push({
      action,
      method: (attr(attrs, 'method') || 'GET').toUpperCase() === 'POST' ? 'POST' : 'GET',
      fields,
      isLogin,
      submitLabel: stripTags(submit?.[1] || '') || (isLogin ? 'Entrar' : 'Enviar'),
    });
  }
  return forms;
}

export function extractPage(html, finalUrl, { maxChars = 14000 } = {}) {
  const raw = String(html || '');
  const title = stripTags(/<title[^>]*>([\s\S]*?)<\/title>/i.exec(raw)?.[1] || '')
    || stripTags(/<h1\b[^>]*>([\s\S]*?)<\/h1>/i.exec(raw)?.[1] || '');
  const description = attr(/<meta\b[^>]*name\s*=\s*["']description["'][^>]*>/i.exec(raw)?.[0] || '', 'content')
    || attr(/<meta\b[^>]*property\s*=\s*["']og:description["'][^>]*>/i.exec(raw)?.[0] || '', 'content');

  const links = extractLinks(raw, finalUrl);
  const forms = extractForms(raw, finalUrl);

  // Prefere o conteúdo principal (article/main) quando ele é substancial.
  let body = /<article\b[^>]*>([\s\S]*?)<\/article>/i.exec(raw)?.[1]
    || /<main\b[^>]*>([\s\S]*?)<\/main>/i.exec(raw)?.[1]
    || /<body\b[^>]*>([\s\S]*?)<\/body>/i.exec(raw)?.[1]
    || raw;
  if (stripTags(body).length < 400) body = /<body\b[^>]*>([\s\S]*?)<\/body>/i.exec(raw)?.[1] || raw;

  const cleaned = body
    .replace(/<!--[\s\S]*?-->/g, ' ')
    .replace(/<(script|style|noscript|svg|iframe|form|nav|header|footer|aside)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<\/(p|div|section|article|li|tr|h[1-6]|blockquote|pre)>/gi, '\n')
    .replace(/<li\b[^>]*>/gi, '\n• ')
    .replace(/<h[1-6]\b[^>]*>/gi, '\n\n')
    .replace(/<[^>]+>/g, ' ');
  const seenLines = new Set();
  const lines = [];
  for (const line of decodeEntities(cleaned).split('\n')) {
    const t = line.replace(/\s+/g, ' ').trim();
    if (t.length < 2) continue;
    const key = t.toLowerCase();
    if (seenLines.has(key)) continue; // menus/rodapés repetidos
    seenLines.add(key);
    lines.push(t);
  }
  let text = lines.join('\n');
  const truncated = text.length > maxChars;
  if (truncated) text = text.slice(0, maxChars) + '\n[…texto cortado aqui por tamanho…]';

  const low = raw.toLowerCase();
  const hasLoginForm = forms.some(f => f.isLogin);
  const captcha = /captcha|verify you are human|verifique que você é humano|are you a robot|challenge-platform|just a moment/.test(low);
  const needsJs = text.length < 200 && /enable javascript|ative o javascript|requires javascript|precisa de javascript/.test(low);
  const socialLogin = hasLoginForm === false
    && /(entrar|login|sign in)[\s\S]{0,200}(google|facebook|apple)/i.test(stripTags(raw));

  return {
    title: title || finalUrl,
    description: description || '',
    text,
    links,
    forms,
    hasLoginForm,
    captcha,
    needsJs,
    socialLogin,
    truncated,
  };
}

/** Lê uma página e devolve o conteúdo estruturado + diagnóstico honesto. */
export async function readPage(rawUrl, opts = {}) {
  const page = await fetchPage(rawUrl, opts);
  const isHtml = /html|xml/i.test(page.contentType) || /^\s*<!doctype html|^\s*<html/i.test(page.text);
  if (!isHtml && !/text\/|json/i.test(page.contentType)) {
    throw new WebError('Esse endereço não é uma página de texto que eu consiga ler (pode ser PDF, imagem ou download).', { code: 'unsupported_type', status: page.status });
  }
  const extracted = isHtml
    ? extractPage(page.text, page.finalUrl, opts)
    : { title: page.finalUrl, description: '', text: page.text.slice(0, opts.maxChars || 14000), links: [], forms: [], hasLoginForm: false, captcha: false, needsJs: false, socialLogin: false, truncated: page.text.length > 14000 };
  let note = '';
  if (page.status === 401 || (extracted.hasLoginForm && extracted.text.length < 600)) {
    note = 'Essa página pede login para mostrar o conteúdo. Na aba “Sites” você pode preencher o formulário de login (se for login simples com usuário e senha) e eu leio já logado.';
  } else if (page.status === 403 || page.status === 429) {
    note = `O site bloqueou a leitura automática (erro ${page.status}) — alguns sites fazem isso com robôs. Tente abrir o link direto no seu navegador, ou me passe outro endereço.`;
  } else if (page.status >= 400) {
    note = `O site respondeu com erro ${page.status}. O conteúdo abaixo pode estar incompleto.`;
  } else if (extracted.captcha) {
    note = 'Esse site mostra uma verificação anti-robô (captcha), que eu não consigo nem devo contornar. Abra o link no seu navegador para passar da verificação.';
  } else if (extracted.needsJs) {
    note = 'Essa página só mostra o conteúdo com JavaScript pesado, então a leitura veio quase vazia. Sites assim (Gmail, Instagram, bancos) não funcionam neste modo de leitura.';
  } else if (extracted.socialLogin) {
    note = 'Esse site usa login pelo Google/Facebook, que eu não consigo fazer por aqui. Login simples com usuário e senha, na aba “Sites”, eu consigo.';
  } else if (!extracted.text.trim()) {
    note = 'Abri a página, mas não encontrei texto legível nela (pode depender de JavaScript).';
  }
  return {
    ok: page.status < 400 || Boolean(extracted.text.trim()),
    status: page.status,
    url: rawUrl,
    finalUrl: page.finalUrl,
    ...extracted,
    note,
    needsLogin: page.status === 401 || (extracted.hasLoginForm && extracted.text.length < 600),
  };
}

/* ---------------- Pesquisa na web (sem chave, em cadeia) ---------------- */

/**
 * Buscadores costumam recusar pedidos vindos do IP de servidores gratuitos
 * (Render etc.): 403, captcha ou página vazia. Por isso a busca tenta várias
 * rotas públicas sem chave, em ordem, até uma devolver resultados legíveis.
 * Se todas recusarem, o servidor ainda pode buscar pelo navegador real
 * (Browserless) — ver server.mjs.
 */
export const SEARCH_USER_AGENT = 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';

const SEARCH_HOSTS = /(^|\.)(duckduckgo\.com|bing\.com|microsoft\.com|google\.[a-z.]+|mojeek\.com|brave\.com|ecosia\.org|yahoo\.com|startpage\.com)$/i;

/** Desembrulha links de redirecionamento dos buscadores até o destino real. */
function unwrapSearchUrl(raw) {
  let u;
  const decoded = decodeEntities(String(raw || '').trim());
  try { u = new URL(decoded.startsWith('//') ? 'https:' + decoded : decoded); } catch { return null; }
  const uddg = u.searchParams.get('uddg'); // DuckDuckGo /l/?uddg=<url>
  if (uddg) { try { u = new URL(uddg); } catch { return null; } }
  const ru = /\/RU=([^/]+)/.exec(u.pathname); // Yahoo /.../RU=<url codificada>/...
  if (ru && /yahoo\./i.test(u.hostname)) {
    try { u = new URL(decodeURIComponent(ru[1])); } catch { /* mantém */ }
  }
  const bingU = u.searchParams.get('u'); // Bing /ck/a?...&u=a1<base64url>
  if (bingU && /bing\.com$/i.test(u.hostname) && bingU.startsWith('a1')) {
    try {
      const target = Buffer.from(bingU.slice(2).replace(/-/g, '+').replace(/_/g, '/'), 'base64').toString('utf8');
      if (/^https?:\/\//i.test(target)) u = new URL(target);
    } catch { /* mantém */ }
  }
  if (!['http:', 'https:'].includes(u.protocol)) return null;
  if (SEARCH_HOSTS.test(u.hostname)) return null; // só resultados externos ao buscador
  return u;
}

export function parseSearchResults(html, engine = 'duckduckgo') {
  const source = String(html || '');
  const results = [];
  const push = (title, url, snippet) => {
    const cleanTitle = stripTags(title).slice(0, 180);
    const u = unwrapSearchUrl(url);
    if (!cleanTitle || !u) return;
    if (results.some(r => r.url === u.toString())) return;
    results.push({ title: cleanTitle, url: u.toString(), snippet: stripTags(snippet || '').slice(0, 320) });
  };
  const collect = (re, titleIdx, urlIdx, snippetIdx) => {
    for (const m of source.matchAll(re)) {
      push(m[titleIdx], m[urlIdx], snippetIdx ? m[snippetIdx] : '');
      if (results.length >= 8) break;
    }
    return results;
  };

  switch (engine) {
    case 'bing':
      collect(/<li class="b_algo"[\s\S]*?<h2[^>]*><a[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>[\s\S]{0,900}?<p[^>]*>([\s\S]*?)<\/p>/gi, 2, 1, 3);
      if (!results.length) collect(/<li class="b_algo"[\s\S]*?<h2[^>]*><a[^>]+href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi, 2, 1, 0);
      return results;
    case 'mojeek':
      // <a class="title" href="…">Título</a> … <p class="s">trecho</p>
      collect(/<a\b[^>]*class="[^"]*\btitle\b[^"]*"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>[\s\S]{0,600}?<p class="s"[^>]*>([\s\S]*?)<\/p>/gi, 2, 1, 3);
      if (!results.length) collect(/<a\b[^>]*href="([^"]+)"[^>]*class="[^"]*\btitle\b[^"]*"[^>]*>([\s\S]*?)<\/a>/gi, 2, 1, 0);
      return results;
    case 'brave':
      collect(/<a\b[^>]*href="([^"]+)"[^>]*>[\s\S]{0,300}?<div class="[^"]*\btitle\b[^"]*"[^>]*>([\s\S]*?)<\/div>[\s\S]{0,900}?<div class="[^"]*snippet-description[^"]*"[^>]*>([\s\S]*?)<\/div>/gi, 2, 1, 3);
      if (!results.length) {
        collect(/<a\b[^>]*class="[^"]*result-header[^"]*"[^>]*href="([^"]+)"[^>]*>[\s\S]{0,300}?<span class="[^"]*snippet-title[^"]*"[^>]*>([\s\S]*?)<\/span>/gi, 2, 1, 0);
      }
      return results;
    case 'ecosia':
      collect(/<a\b[^>]*class="[^"]*result__link[^"]*"[^>]*href="([^"]+)"[^>]*>[\s\S]{0,400}?<h2[^>]*>([\s\S]*?)<\/h2>[\s\S]{0,900}?<p[^>]*class="[^"]*result__description[^"]*"[^>]*>([\s\S]*?)<\/p>/gi, 2, 1, 3);
      if (!results.length) collect(/<h2[^>]*class="[^"]*result__title[^"]*"[^>]*>\s*<a\b[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi, 2, 1, 0);
      return results;
    case 'yahoo':
      collect(/<h3[^>]*class="[^"]*\btitle\b[^"]*"[^>]*>\s*<a\b[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>[\s\S]{0,900}?<p[^>]*>([\s\S]*?)<\/p>/gi, 2, 1, 3);
      if (!results.length) collect(/<a\b[^>]*href="(https:\/\/r\.search\.yahoo\.com\/[^"]+)"[^>]*>([\s\S]*?)<\/a>/gi, 2, 1, 0);
      return results;
    case 'startpage':
      collect(/<a\b[^>]*class="[^"]*result-link[^"]*"[^>]*href="([^"]+)"[^>]*>[\s\S]{0,400}?<h2[^>]*>([\s\S]*?)<\/h2>[\s\S]{0,900}?<p[^>]*class="[^"]*description[^"]*"[^>]*>([\s\S]*?)<\/p>/gi, 2, 1, 3);
      if (!results.length) collect(/<h2[^>]*>\s*<a\b[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi, 2, 1, 0);
      return results;
    case 'generic': {
      // Último recurso: títulos clicáveis (h2/h3 com link) de qualquer buscador.
      collect(/<h[23]\b[^>]*>\s*<a\b[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi, 2, 1, 0);
      return results;
    }
    default: { // duckduckgo (html e lite)
      const anchors = [...source.matchAll(/<a\b[^>]*class="[^"]*result(?:__a|-link)[^"]*"[^>]*href="([^"]+)"[^>]*>([\s\S]*?)<\/a>/gi)];
      const snippets = [...source.matchAll(/class="[^"]*result(?:__snippet|-snippet)[^"]*"[^>]*>([\s\S]*?)<\/(?:a|td|div)>/gi)]
        .map(m => m[1]);
      anchors.forEach((m, i) => push(m[2], m[1], snippets[i]));
      if (!results.length) {
        // Formato lite: links simples em tabela
        collect(/<a\b[^>]*href="(\/\/duckduckgo\.com\/l\/\?[^"]+|https?:\/\/[^"]+)"[^>]*>([\s\S]*?)<\/a>/gi, 2, 1, 0);
      }
      return results.slice(0, 8);
    }
  }
}

/** A página do buscador é uma recusa (captcha/anomalia/consentimento)? */
export function isSearchRefusal(html) {
  const low = String(html || '').toLowerCase();
  return /captcha|anomaly|verify you are human|verifique que você é humano|are you a robot|unusual traffic|tráfego incomum|please enable javascript|consent\.|before you continue|antes de continuar/.test(low);
}

export const SEARCH_ROUTES = [
  { name: 'Mojeek', parse: 'mojeek', url: q => `https://www.mojeek.com/search?q=${encodeURIComponent(q)}&fmt=brave` },
  { name: 'DuckDuckGo', parse: 'duckduckgo', url: q => `https://html.duckduckgo.com/html/?q=${encodeURIComponent(q)}&kl=br-pt` },
  { name: 'Brave Search', parse: 'brave', url: q => `https://search.brave.com/search?q=${encodeURIComponent(q)}&country=br&search_lang=pt-br` },
  { name: 'Ecosia', parse: 'ecosia', url: q => `https://www.ecosia.org/search?q=${encodeURIComponent(q)}` },
  { name: 'Bing', parse: 'bing', url: q => `https://www.bing.com/search?q=${encodeURIComponent(q)}&setlang=pt-BR&cc=BR` },
  { name: 'Yahoo Search', parse: 'yahoo', url: q => `https://br.search.yahoo.com/search?p=${encodeURIComponent(q)}` },
  { name: 'DuckDuckGo Lite', parse: 'duckduckgo', url: q => `https://lite.duckduckgo.com/lite/?q=${encodeURIComponent(q)}&kl=br-pt` },
  { name: 'Startpage', parse: 'startpage', url: q => `https://www.startpage.com/sp/search?query=${encodeURIComponent(q)}&language=portugues` },
];

const SEARCH_ROUTE_TIMEOUT_MS = 6000;

export async function searchWeb(query, { allowLocal = false, timeoutMs = SEARCH_ROUTE_TIMEOUT_MS, routes = null } = {}) {
  const q = String(query || '').trim().slice(0, 300);
  if (!q) throw new WebError('Me diga o que pesquisar.', { code: 'empty_query' });
  // Endpoints alternativos só para testes locais (flag interna, fora de produção).
  const override = process.env.NODE_ENV !== 'production' ? process.env.RAEL_SEARCH_ENDPOINT : '';
  const chain = routes
    || (override
      ? [{ name: 'Busca (teste)', parse: 'duckduckgo', url: () => override.replace('{q}', encodeURIComponent(q)) }]
      : SEARCH_ROUTES);
  const tried = [];
  for (const route of chain) {
    const target = typeof route.url === 'function' ? route.url(q) : String(route.url).replace('{q}', encodeURIComponent(q));
    try {
      const page = await fetchPage(target, {
        allowLocal,
        timeoutMs,
        headers: {
          'User-Agent': SEARCH_USER_AGENT,
          'Accept-Language': 'pt-BR,pt;q=0.9,en;q=0.6',
          Referer: (() => { try { return new URL(target).origin + '/'; } catch { return undefined; } })(),
        },
      });
      if (page.status >= 400) {
        tried.push(route.name);
        console.log(`[RAEL busca] rota=${route.name} falhou status=${page.status}`);
        continue;
      }
      if (isSearchRefusal(page.text)) {
        tried.push(route.name);
        console.log(`[RAEL busca] rota=${route.name} recusou (verificação anti-robô)`);
        continue;
      }
      const results = parseSearchResults(page.text, route.parse);
      if (results.length) {
        console.log(`[RAEL busca] rota=${route.name} ok resultados=${results.length}`);
        return { query: q, engine: route.name, results, tried };
      }
      tried.push(route.name);
      console.log(`[RAEL busca] rota=${route.name} sem resultados legíveis`);
    } catch (e) {
      tried.push(route.name);
      console.log(`[RAEL busca] rota=${route.name} falhou motivo=${e.code || e.message}`);
    }
  }
  throw new WebError(
    `Não consegui pesquisar na web agora: tentei ${tried.join(', ')} e todos recusaram o servidor gratuito ou estão fora do ar. `
    + 'Você pode abrir um site direto pela aba “Sites”, ou me pedir de novo em instantes — não vou inventar resultados.',
    { code: 'search_failed' },
  );
}

/* ---------------- Detecção de intenção no chat ---------------- */

export function extractUrls(text) {
  const found = [];
  const re = /\bhttps?:\/\/[^\s<>"']+/gi;
  for (const m of String(text || '').matchAll(re)) {
    const clean = m[0].replace(/[).,;:!?]+$/, '');
    if (!found.includes(clean)) found.push(clean);
  }
  if (!found.length) {
    // "abra exemplo.com" / "leia www.exemplo.com.br/pagina"
    const bare = /\b(?:abra|abrir|leia|ler|acesse|acessar|entre|visite|veja|resuma|site)\b[^.]*?\b((?:www\.)?[a-z0-9-]+\.[a-z]{2,}(?:\.[a-z]{2})?(?:\/[^\s<>"']*)?)/i
      .exec(String(text || ''));
    if (bare) found.push('https://' + bare[1].replace(/[).,;:!?]+$/, ''));
  }
  return found.slice(0, 3);
}

export function detectSearchQuery(text) {
  const t = String(text || '').trim();
  const patterns = [
    // "pesquise no Google Facebook" / "busque na web preço de fone"
    /(?:pesquise|pesquisa|procure|procurar|busque|buscar|pesquisar)\s+(?:na (?:web|internet|rede)|no google|no bing)\s+(?:sobre\s+|por\s+)?(.+)$/i,
    /^(?:por favor,?\s*)?(?:pesquise|pesquisa|procure|procurar|busque|buscar|pesquisar)\s+(?:na (?:web|internet|rede)\s+)?(?:sobre\s+|por\s+)?(.+)$/i,
    /^(?:quais?\s+(?:são|é)\s+)?(?:as\s+)?(?:notícias|novidades)\s+(?:de hoje\s+)?(?:sobre\s+)?(.+)$/i,
    /^(?:qual\s+(?:é|tá|está)\s+)?(?:o\s+)?(?:preço|cotação|valor)\s+(?:atual\s+)?(?:do|da|de)\s+(.+)$/i,
  ];
  for (const re of patterns) {
    const m = re.exec(t);
    if (m?.[1]) {
      // "pesquise Facebook no Google" → a consulta é "Facebook".
      const q = m[1]
        .replace(/\s+(?:no google|no bing|na web|na internet|na rede)\s*$/i, '')
        .replace(/[?.!]+$/, '')
        .trim();
      if (q.length >= 2) return q.slice(0, 200);
    }
  }
  return null;
}

/* ---------------- Atalhos de sites conhecidos ---------------- */

/** Sites populares que ela abre direto, sem depender de buscador. */
export const KNOWN_SITES = [
  { name: 'Facebook', url: 'https://www.facebook.com/', aliases: ['facebook', 'face'] },
  { name: 'Instagram', url: 'https://www.instagram.com/', aliases: ['instagram', 'insta'] },
  { name: 'YouTube', url: 'https://www.youtube.com/', aliases: ['youtube', 'you tube'] },
  { name: 'WhatsApp Web', url: 'https://web.whatsapp.com/', aliases: ['whatsapp web', 'whatsapp', 'zap'] },
  { name: 'Gmail', url: 'https://mail.google.com/', aliases: ['gmail'] },
  { name: 'Google', url: 'https://www.google.com/', aliases: ['google'] },
  { name: 'TikTok', url: 'https://www.tiktok.com/', aliases: ['tiktok', 'tik tok'] },
  { name: 'X (Twitter)', url: 'https://x.com/', aliases: ['twitter'] },
  { name: 'Mercado Livre', url: 'https://www.mercadolivre.com.br/', aliases: ['mercado livre', 'mercadolivre'] },
  { name: 'Amazon', url: 'https://www.amazon.com.br/', aliases: ['amazon'] },
  { name: 'Shopee', url: 'https://shopee.com.br/', aliases: ['shopee'] },
  { name: 'Netflix', url: 'https://www.netflix.com/', aliases: ['netflix'] },
  { name: 'Spotify', url: 'https://open.spotify.com/', aliases: ['spotify'] },
  { name: 'GitHub', url: 'https://github.com/', aliases: ['github'] },
];

const normalizeText = (s) => String(s || '')
  .toLowerCase()
  .normalize('NFD')
  .replace(/[̀-ͯ]/g, '');

/**
 * "Pesquise Facebook no Google", "abra o Instagram", "entre no meu Gmail":
 * o site conhecido é o destino — abre direto o endereço oficial.
 * Só dispara quando o site é o objeto do pedido (não em "pesquise preço
 * de fone no mercado livre", que é busca de verdade).
 */
export function detectKnownSite(text) {
  const t = normalizeText(text).trim().replace(/[?.!]+$/, '');
  if (!t || /https?:\/\//.test(t)) return null;
  const verbs = '(?:abra|abrir|entre|entrar|acesse|acessar|visite|visitar|pesquise|pesquisa|pesquisar|procure|procurar|busque|buscar|vai|va|quero|mostre|mostra)';
  for (const site of KNOWN_SITES) {
    for (const alias of site.aliases) {
      const a = alias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const patterns = [
        // "pesquise facebook no google" / "abra o facebook" / "entre no meu instagram"
        new RegExp(`^${verbs}\\s+(?:o\\s+|a\\s+|no\\s+|na\\s+|meu\\s+|minha\\s+|o meu\\s+|a minha\\s+|no meu\\s+|na minha\\s+)?${a}(?:\\s+(?:no google|no bing|na web|na internet|pra mim|para mim|ai|agora))?$`),
        // "pesquise no google o facebook"
        new RegExp(`^(?:pesquise|pesquisa|pesquisar|procure|procurar|busque|buscar)\\s+(?:no google|no bing|na web|na internet)\\s+(?:o\\s+|a\\s+)?${a}$`),
      ];
      if (patterns.some(re => re.test(t))) return { name: site.name, url: site.url };
    }
  }
  return null;
}
