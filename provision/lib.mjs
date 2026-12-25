import { chromium } from 'playwright';
import { ImapFlow } from 'imapflow';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { readInbox, createInbox, waitMailtmLink } from './mail.mjs';

// Paths resolve from THIS file, so `node provision/run.mjs` and `node run.mjs` both work.
const HERE = path.dirname(fileURLToPath(import.meta.url));
export const ROOT = HERE;
export const REPO_ROOT = path.resolve(HERE, '..');
export const CREDS = path.join(ROOT, 'credentials.local.md');
export const OUT = path.join(REPO_ROOT, 'provisioned.json');

let ACTIVE = null;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

// Anti-detection flags are on by default; set STEALTH=0 to launch a plain browser without them.
const STEALTH = process.env.STEALTH !== '0';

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

/** Resolves the address the scripts sign up with: IMAP_USER, else a fresh throwaway inbox.
 *  If every throwaway provider is down, returns '' and the browser flow waits for you to type your own email. */
export async function inboxAddress() {
  if (process.env.IMAP_USER) return process.env.IMAP_USER;
  const existing = await readInbox();
  if (existing?.address) return existing.address;
  try {
    const box = await createInbox();
    console.log('· throwaway inbox: ' + box.address + (box.provider ? ' (' + box.provider + ')' : ''));
    return box.address;
  } catch (e) {
    console.log('· no throwaway inbox available (' + e.message + ') — type your own email in the browser window when it opens (the script waits 180 s).');
    return '';
  }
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
  if (!process.env.IMAP_USER) return waitMailtmLink({ fromRe, linkRe, timeoutMs });
  if (!process.env.IMAP_HOST || !process.env.IMAP_PASS) throw new Error('IMAP_USER is set but IMAP_HOST / IMAP_PASS are not');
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
