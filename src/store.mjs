import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export const DATA_DIR = process.env.RAEL_DATA_DIR || path.join(process.cwd(), 'data');

function masterKey() {
  let secret = process.env.RAEL_MASTER_KEY;
  if (!secret) {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    const f = path.join(DATA_DIR, '.master-key');
    if (fs.existsSync(f)) secret = fs.readFileSync(f, 'utf8').trim();
    else {
      secret = crypto.randomBytes(32).toString('hex');
      fs.writeFileSync(f, secret, { mode: 0o600 });
      console.warn('[RAEL] RAEL_MASTER_KEY não definida: chave local gerada em data/.master-key (faça backup; em produção defina a variável de ambiente).');
    }
  }
  return crypto.createHash('sha256').update(secret).digest();
}

export function encryptSecret(plain) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', masterKey(), iv);
  const enc = Buffer.concat([cipher.update(String(plain), 'utf8'), cipher.final()]);
  return ['v1', iv.toString('base64'), cipher.getAuthTag().toString('base64'), enc.toString('base64')].join('.');
}

export function decryptSecret(payload) {
  const [v, iv, tag, data] = String(payload).split('.');
  if (v !== 'v1') throw new Error('Formato de segredo desconhecido');
  const decipher = crypto.createDecipheriv('aes-256-gcm', masterKey(), Buffer.from(iv, 'base64'));
  decipher.setAuthTag(Buffer.from(tag, 'base64'));
  return Buffer.concat([decipher.update(Buffer.from(data, 'base64')), decipher.final()]).toString('utf8');
}

const DB_FILE = () => path.join(DATA_DIR, 'db.json');
const EMPTY = { providers: [], conversations: [], projects: [], settings: {} };

export function loadDb() {
  try { return { ...structuredClone(EMPTY), ...JSON.parse(fs.readFileSync(DB_FILE(), 'utf8')) }; }
  catch { return structuredClone(EMPTY); }
}
export function saveDb(db) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
  const tmp = DB_FILE() + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(db, null, 2), { mode: 0o600 });
  fs.renameSync(tmp, DB_FILE());
}
export const uid = () => crypto.randomUUID();

export function publicProvider(p) {
  if (!p) return p;
  const { encryptedKey, ...rest } = p;
  return { ...rest, hasKey: Boolean(encryptedKey) };
}
