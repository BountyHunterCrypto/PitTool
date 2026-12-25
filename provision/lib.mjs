import { chromium } from 'playwright';
import { ImapFlow } from 'imapflow';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readInbox, createInbox, waitInboxLink } from './mail.mjs';

// Paths resolve from THIS file, so `node provision/run.mjs` and `node run.mjs` both work.
const HERE = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = HERE;
export const REPO_ROOT = path.resolve(HERE, '..');
export const CREDS = path.join(ROOT, 'credentials.local.md');
export const OUT = path.join(REPO_ROOT, 'provisioned.json');

let ACTIVE = null;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

/* Load provision/.env if present (KEY=VALUE lines); real environment variables always win. */
async function loadDotEnv() {
  try {
    const text = await fs.readFile(path.join(HERE, '.env'), 'utf8');
    for (const line of text.split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
      if (!m) continue;
      const value = m[2].trim().replace(/^['"]|['"]$/g, '');
      if (process.env[m[1]] === undefined) process.env[m[1]] = value;
    }
  } catch { /* no .env — fine */ }
}
await loadDotEnv();

// Anti-detection flags are on by default; STEALTH=0 launches a plain browser without them.
const STEALTH = process.env.STEALTH !== '0';

/* MAIL modes: unset/throwaway = mail.tm → mail.gw → Guerrilla Mail; imap = own mailbox; manual = type it yourself. */
export function mailMode() {
  const raw = (process.env.MAIL || '').trim().toLowerCase();
  if (!raw || raw === 'throwaway') return 'throwaway';
  if (raw === 'imap' || raw === 'manual') return raw;
  throw new Error(`unknown MAIL mode "${raw}" — use imap, manual, or leave unset (throwaway chain)`);
}

export function validateMailConfig() {
  const mode = mailMode();
  if (mode === 'imap') {
    const missing = ['IMAP_USER', 'IMAP_HOST', 'IMAP_PASS'].filter((k) => !process.env[k]);
    if (missing.length) throw new Error('MAIL=imap needs ' + missing.join(', ') + ' (see provision/.env.example)');
  }
  return mode;
}

export const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '').slice(0, 30);
export const genPw = () => {
  const a = 'abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789!@#$%^&*-_=+';
  const b = new Uint32Array(24); crypto.getRandomValues(b);
  return Array.from(b, (n) => a[n % a.length]).join('');
};
export const anyOf = (page, ...sels) => sels.map((s) => page.locator(s)).reduce((x, y) => x.or(y));

export async function open(name) {
  const ctx = await chromium.launchPersistentContext(path.join(ROOT, '.profiles', name), {
    headless: false,
    viewport: { width: 1300, height: 900 },
    locale: 'en-US',
    timezoneId: 'Europe/London',
    args: STEALTH ? ['--disable-blink-features=AutomationControlled'] : [],
  });
  if (STEALTH) await ctx.addInitScript(() => Object.defineProperty(navigator, 'webdriver', { get: () => undefined }));
  const page = ctx.pages()[0] || (await ctx.newPage());
  ACTIVE = page;
  return { ctx, page };
}

export async function shot(label) {
  if (!ACTIVE) return '';
  const file = path.join(ROOT, `fail-${label}-${Date.now()}.png`);
  await ACTIVE.screenshot({ path: file, fullPage: true }).catch(() => {});
  return file;
}

/** Resolves the address the scripts sign up with, according to MAIL:
 *   imap     → IMAP_USER
 *   manual   → '' (the email field is left blank; you type your own email in the browser window)
 *   throwaway→ existing/new inbox from the mail.tm → mail.gw → Guerrilla Mail chain
 *               (if every provider fails, falls back to manual: returns ''). */
export async function inboxAddress() {
  const mode = mailMode();
  if (mode === 'imap') return process.env.IMAP_USER;
  if (mode === 'manual') {
    console.log('· MAIL=manual — type your own email in the browser window when it opens.');
    return '';
  }
  const existing = await readInbox();
  if (existing?.address) {
    console.log('· reusing throwaway inbox: ' + existing.address + (existing.provider ? ' (' + existing.provider + ')' : ''));
    return existing.address;
  }
  try {
    const box = await createInbox();
    console.log('· throwaway inbox: ' + box.address + (box.provider ? ' (' + box.provider + ')' : ''));
    return box.address;
  } catch (e) {
    console.log('· no throwaway inbox available (' + e.message + ') — type your own email in the browser window (manual mode).');
    return '';
  }
}

/** Fills the signup email field when we have an address; in manual mode leaves it blank for you. */
export async function fillEmail(page, email, ...selectors) {
  if (email) {
    await anyOf(page, ...selectors).first().fill(email);
    return true;
  }
  console.log('· email left blank — type your own email in the browser window (the script waits 180 s).');
  return false;
}

/** Clicks away the cookie banner if it is covering the signup form. */
export async function dismissCookies(page) {
  for (const n of [/accept (all )?cookies/i, /reject all/i, /accept all/i]) {
    const b = page.getByRole('button', { name: n }).first();
    if (await b.isVisible().catch(() => false)) {
      await b.click().catch(() => {});
      await page.waitForTimeout(500);
      return true;
    }
  }
  return false;
}

/** Waits for the signup to land: dashboard (already verified) or the "check your email" wall. */
export async function signupOutcome(page, doneRe, label, timeoutMs = 180_000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (doneRe.test(page.url())) return 'in';
    const text = await page.locator('body').innerText().catch(() => '');
    if (/check your (e-?mail|inbox)|verify your (e-?mail|address)|we(?:'ve| have) sent|confirmation (?:e-?mail|link)|sent you (?:a|an) (?:link|email)/i.test(text)) return 'email';
    await sleep(1500);
  }
  throw new Error(`${label}: stuck on ${page.url()} after ${timeoutMs / 1000}s — clear the CAPTCHA in the window, then re-run --only=<site>`);
}

export async function waitForLink({ fromRe, linkRe, timeoutMs = 300_000 }) {
  const mode = mailMode();
  if (mode === 'manual') {
    throw new Error('MAIL=manual: the verification email was sent to the address you typed — click the link in your inbox, finish signup in the browser window, then re-run --only=<site> (the saved profile resumes where you left off).');
  }
  if (mode === 'imap') {
    if (!process.env.IMAP_HOST || !process.env.IMAP_PASS) throw new Error('MAIL=imap needs IMAP_HOST and IMAP_PASS too');
    const client = new ImapFlow({ host: process.env.IMAP_HOST, port: 993, secure: true, auth: { user: process.env.IMAP_USER, pass: process.env.IMAP_PASS }, logger: false });
    await client.connect();
    const deadline = Date.now() + timeoutMs;
    try {
      while (Date.now() < deadline) {
        const lock = await client.getMailboxLock('INBOX');
        try {
          for await (const msg of client.fetch({ seen: false }, { envelope: true, source: true })) {
            const from = msg.envelope?.from?.[0]?.address || '';
            if (!fromRe.test(from)) continue;
            const body = String(msg.source).replace(/=\r?\n/g, '').replace(/&amp;/g, '&');
            const m = body.match(linkRe);
            if (m) { await client.messageFlagsAdd(msg.seq, ['\\Seen']); return m[1] ?? m[0]; }
          }
        } finally { lock.release(); }
        await sleep(5000);
      }
    } finally { await client.logout().catch(() => {}); }
    throw new Error('verification email never arrived — check spam / the IMAP settings');
  }
  return waitInboxLink({ fromRe, linkRe, timeoutMs });
}

/** Closes the "enable 2FA" nags so the accounts stay single-factor. */
export async function dismissNags(page) {
  for (const n of [/remind me later/i, /^later$/i, /not now/i, /skip for now/i, /^skip$/i, /maybe later/i, /no thanks/i, /dismiss/i]) {
    const b = page.getByRole('button', { name: n }).first();
    if (await b.isVisible().catch(() => false)) { await b.click().catch(() => {}); await sleep(400); }
  }
}

export async function save(key, value) {
  let cur = {};
  try { cur = JSON.parse(await fs.readFile(OUT, 'utf8')); } catch {}
  cur[key] = value;
  await fs.writeFile(OUT, JSON.stringify(cur, null, 2));
}

export async function note(line) { await fs.appendFile(CREDS, line + '\n'); }

/* ---------------- artifact verification ---------------- */

export async function verifyCfToken(token) {
  const r = await fetch('https://api.cloudflare.com/client/v4/user/tokens/verify', { headers: { Authorization: 'Bearer ' + token } });
  const j = await r.json().catch(() => ({}));
  if (!j.success) throw new Error('Cloudflare rejected the new token: ' + JSON.stringify(j.errors || j));
  return true;
}

export async function verifyCfD1(token, accountId) {
  const r = await fetch(`https://api.cloudflare.com/client/v4/accounts/${accountId}/d1/database`, { headers: { Authorization: 'Bearer ' + token } });
  if (!r.ok) throw new Error(`token is missing Account → D1 → Edit (D1 list returned HTTP ${r.status}) — add the permission and re-issue the token`);
  return true;
}

export async function verifyRender(key) {
  const r = await fetch('https://api.render.com/v1/owners?limit=1', { headers: { Authorization: 'Bearer ' + key } });
  if (!r.ok) throw new Error(`Render rejected the key (HTTP ${r.status})`);
  return true;
}

export async function verifyCron(key) {
  const r = await fetch('https://api.cron-job.org/jobs', { headers: { Authorization: 'Bearer ' + key } });
  if (!r.ok) throw new Error(`cron-job.org rejected the key (HTTP ${r.status})`);
  return true;
}
