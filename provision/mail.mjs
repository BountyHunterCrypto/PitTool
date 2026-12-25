/* Keyless throwaway inbox chain used when MAIL is unset (or MAIL=throwaway):
 *   1. mail.tm        (public Hydra API)
 *   2. mail.gw        (same API, different host)
 *   3. Guerrilla Mail (api.guerrillamail.com)
 * No API keys: these services are public and creating an inbox is a plain request.
 * The chosen inbox is stored in provision/.inbox.json so re-runs reuse the same address. */
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const INBOX = path.join(HERE, '.inbox.json');
const API = 'https://api.mail.tm';
const API_GW = 'https://api.mail.gw';
const GUERRILLA = 'https://api.guerrillamail.com/ajax.php';

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function callAt(base, pathname, opts = {}) {
  const res = await fetch(base + pathname, {
    ...opts,
    headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) },
  });
  const text = await res.text();
  let data = null;
  try { data = JSON.parse(text); } catch {}
  if (!res.ok) throw new Error(`${new URL(base).host} ${pathname} → HTTP ${res.status}: ${text.slice(0, 200)}`);
  return data;
}

const rnd = (n) => Array.from({ length: n }, () => 'abcdefghijkmnopqrstuvwxyz0123456789'[Math.floor(Math.random() * 35)]).join('');

export async function readInbox() {
  try { return JSON.parse(await fs.readFile(INBOX, 'utf8')); } catch { return null; }
}

async function createHydraInbox(base, provider) {
  const domains = await callAt(base, '/domains?page=1');
  const domain = (domains['hydra:member'] || []).find((d) => d.isActive && !d.isPrivate)?.domain;
  if (!domain) throw new Error(provider + ' offered no public domain');
  const address = `pittool-${rnd(10)}@${domain}`;
  const password = rnd(24);
  await callAt(base, '/accounts', { method: 'POST', body: JSON.stringify({ address, password }) });
  const tok = await callAt(base, '/token', { method: 'POST', body: JSON.stringify({ address, password }) });
  return { provider, base, address, password, token: tok.token };
}

async function createGuerrillaInbox() {
  const r = await fetch(`${GUERRILLA}?f=get_email_address&lang=en&site=guerrillamail.com`, { headers: { Accept: 'application/json' } });
  if (!r.ok) throw new Error('guerrillamail HTTP ' + r.status);
  const j = await r.json();
  if (!j.email_addr || !j.sid_token) throw new Error('guerrillamail returned no address');
  return { provider: 'guerrilla', address: j.email_addr, token: j.sid_token };
}

/** Creates a throwaway inbox, trying every provider in order. Throws only if all of them fail. */
export async function createInbox() {
  let box = null;
  let lastErr = null;
  const attempts = [
    () => createHydraInbox(API, 'mail.tm'),
    () => createHydraInbox(API_GW, 'mail.gw'),
    createGuerrillaInbox,
  ];
  for (const attempt of attempts) {
    try {
      box = await attempt();
      if (box) break;
    } catch (e) {
      lastErr = e;
    }
  }
  if (!box) throw new Error('no throwaway inbox service available (' + (lastErr && lastErr.message) + ')');
  await fs.writeFile(INBOX, JSON.stringify(box, null, 2));
  return box;
}

async function reauth(box) {
  const base = box.base || API;
  const tok = await callAt(base, '/token', { method: 'POST', body: JSON.stringify({ address: box.address, password: box.password }) });
  box.token = tok.token;
  await fs.writeFile(INBOX, JSON.stringify(box, null, 2));
  return box.token;
}

async function waitGuerrillaLink(box, { fromRe, linkRe, timeoutMs }) {
  const deadline = Date.now() + timeoutMs;
  const seen = new Set();
  while (Date.now() < deadline) {
    try {
      const list = await (await fetch(`${GUERRILLA}?f=check_email&seq=0&sid_token=${encodeURIComponent(box.token)}`, { headers: { Accept: 'application/json' } })).json();
      for (const msg of list.list || []) {
        const id = String(msg.mail_id);
        if (seen.has(id)) continue;
        const full = await (await fetch(`${GUERRILLA}?f=fetch_email&email_id=${encodeURIComponent(id)}&sid_token=${encodeURIComponent(box.token)}`, { headers: { Accept: 'application/json' } })).json();
        const from = full.mail_from || msg.mail_from || '';
        if (!fromRe.test(from)) continue;
        const body = String(full.mail_body || '').replace(/=\r?\n/g, '').replace(/&amp;/g, '&');
        const m = body.match(linkRe);
        if (m) { seen.add(id); return m[1] ?? m[0]; }
      }
    } catch { /* transient — retry */ }
    await sleep(5000);
  }
  throw new Error('verification email never arrived (throwaway inbox) — check the address in provision/.inbox.json');
}

async function waitHydraLink(box, { fromRe, linkRe, timeoutMs }) {
  const base = box.base || API;
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    let list;
    try { list = await callAt(base, '/messages?page=1', { headers: { Authorization: 'Bearer ' + box.token } }); }
    catch { await reauth(box); await sleep(3000); continue; }
    for (const msg of list['hydra:member'] || []) {
      const from = msg.from?.address || '';
      if (!fromRe.test(from)) continue;
      const full = await callAt(base, '/messages/' + msg.id, { headers: { Authorization: 'Bearer ' + box.token } });
      const body = [...(full.html || []), full.text || ''].join('\n').replace(/=\r?\n/g, '').replace(/&amp;/g, '&');
      const m = body.match(linkRe);
      if (m) {
        await callAt(base, '/messages/' + msg.id, { method: 'PATCH', headers: { Authorization: 'Bearer ' + box.token }, body: JSON.stringify({ seen: true }) }).catch(() => {});
        return m[1] ?? m[0];
      }
    }
    await sleep(5000);
  }
  throw new Error('verification email never arrived (throwaway inbox) — check the address in provision/.inbox.json');
}

/** Waits for a verification link in the throwaway inbox (mail.tm / mail.gw / Guerrilla Mail). */
export async function waitInboxLink({ fromRe, linkRe, timeoutMs = 300_000 }) {
  let box = await readInbox();
  if (!box?.address) box = await createInbox();
  if (box.provider === 'guerrilla') return waitGuerrillaLink(box, { fromRe, linkRe, timeoutMs });
  return waitHydraLink(box, { fromRe, linkRe, timeoutMs });
}

/* Backwards-compatible alias. */
export const waitMailtmLink = waitInboxLink;
