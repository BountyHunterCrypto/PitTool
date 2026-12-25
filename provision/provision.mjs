#!/usr/bin/env node
/* PitTool provisioning — ONE FILE, no helper modules.
 * Creates the Cloudflare / Render / cron-job.org accounts, captures their API keys,
 * verifies each against the provider API, writes ../provisioned.json for deploy.sh.
 *
 *   node provision/provision.mjs --only=cloudflare
 *   node provision/provision.mjs --only=render,cronjob
 *   node provision/provision.mjs --only=cloudflare --force
 *   node provision/provision.mjs --only=hypixel
 *
 * MAIL unset/throwaway → mail.tm → mail.gw → Guerrilla Mail (no credentials)
 * MAIL=imap            → IMAP_USER + IMAP_HOST + IMAP_PASS
 * MAIL=manual          → asks you for an address; you click the verification link
 * STEALTH=0            → launches without the anti-detection flags
 *
 * Local developer tool. Never run in CI.
 */
import { chromium } from 'playwright';
import { ImapFlow } from 'imapflow';
import fs from 'node:fs/promises';
import path from 'node:path';
import readline from 'node:readline';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, '..');
const OUT = path.join(REPO_ROOT, 'provisioned.json');
const CREDS = path.join(HERE, 'credentials.local.md');
const SHOTS = HERE;

const MODULES = ['cloudflare', 'render', 'cronjob', 'hypixel'];
const NEEDS_KEY = { cloudflare: 'CLOUDFLARE_API_TOKEN', render: 'RENDER_API_KEY', cronjob: 'CRONJOB_API_KEY' };

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const rnd = (n) => Array.from({ length: n }, () => 'abcdefghijkmnopqrstuvwxyz0123456789'[Math.floor(Math.random() * 35)]).join('');
const genPw = () => {
  const a = 'abcdefghijkmnopqrstuvwxyzABCDEFGHJKLMNPQRSTUVWXYZ23456789!@#$%^&*-_=+';
  const b = new Uint32Array(24); crypto.getRandomValues(b);
  return Array.from(b, (n) => a[n % a.length]).join('');
};
const slug = (s) => String(s).toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/-+/g, '-').replace(/^-|-$/g, '').slice(0, 30);
const anyOf = (page, ...sels) => sels.map((s) => page.locator(s)).reduce((x, y) => x.or(y));

/* ---------------------------------------------------------------- env */

async function loadDotEnv() {
  try {
    const text = await fs.readFile(path.join(HERE, '.env'), 'utf8');
    for (const line of text.split(/\r?\n/)) {
      const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*)\s*$/);
      if (!m) continue;
      if (process.env[m[1]] === undefined) process.env[m[1]] = m[2].trim().replace(/^['"]|['"]$/g, '');
    }
  } catch { /* no .env */ }
}

function mailMode() {
  const raw = (process.env.MAIL || '').trim().toLowerCase();
  if (!raw || raw === 'throwaway') return 'throwaway';
  if (raw === 'imap' || raw === 'manual') return raw;
  throw new Error(`unknown MAIL mode "${raw}" — use imap, manual, or leave unset`);
}

function validateMail(mode) {
  if (mode !== 'imap') return;
  const missing = ['IMAP_USER', 'IMAP_HOST', 'IMAP_PASS'].filter((k) => !process.env[k]);
  if (missing.length) throw new Error('MAIL=imap needs ' + missing.join(', '));
}

const STEALTH = process.env.STEALTH !== '0';

/* ---------------------------------------------------------------- terminal */

let RL = null;
const rl = () => (RL ||= readline.createInterface({ input: process.stdin, output: process.stdout }));
const ask = async (q) => (await new Promise((res) => rl().question(q, res))).trim();
const enter = (msg = '→ press Enter when done') => ask(msg + ' ');

/* ---------------------------------------------------------------- browser */

let ACTIVE = null;

async function open(name) {
  const ctx = await chromium.launchPersistentContext(path.join(HERE, '.profiles', name), {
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

async function shot(label) {
  if (!ACTIVE) return '';
  const file = path.join(SHOTS, `fail-${label}-${Date.now()}.png`);
  await ACTIVE.screenshot({ path: file, fullPage: true }).catch(() => {});
  return file;
}

/** Clicks only once the control is visible and enabled — CAPTCHAs keep Submit disabled. */
async function clickWhenEnabled(locator, timeoutMs = 90_000) {
  const end = Date.now() + timeoutMs;
  while (Date.now() < end) {
    if (await locator.isVisible().catch(() => false) && !(await locator.isDisabled().catch(() => false))) {
      await locator.click({ timeout: 5000 }).catch(() => {});
      return true;
    }
    await sleep(1000);
  }
  return false;
}

async function dismissCookies(page) {
  for (const n of [/accept (all )?cookies/i, /accept all/i, /reject all/i, /^accept$/i, /got it/i]) {
    const b = page.getByRole('button', { name: n }).first();
    if (await b.isVisible().catch(() => false)) { await b.click({ timeout: 3000 }).catch(() => {}); await sleep(400); return true; }
  }
  return false;
}

async function dismissNags(page) {
  for (const n of [/remind me later/i, /^later$/i, /not now/i, /skip for now/i, /^skip$/i, /maybe later/i, /no thanks/i, /dismiss/i]) {
    const b = page.getByRole('button', { name: n }).first();
    if (await b.isVisible().catch(() => false)) { await b.click({ timeout: 3000 }).catch(() => {}); await sleep(300); }
  }
}

/** 'in' = already through, 'email' = "check your email" wall. */
async function signupOutcome(page, doneRe, label, timeoutMs = 180_000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (doneRe.test(page.url())) return 'in';
    const text = await page.locator('body').innerText().catch(() => '');
    if (/check your (e-?mail|inbox)|verify your (e-?mail|address)|we(?:'ve| have) sent|confirmation (?:e-?mail|link)|sent you (?:a|an) (?:link|email)/i.test(text)) return 'email';
    await sleep(1500);
  }
  throw new Error(`${label}: stuck on ${page.url()} after ${timeoutMs / 1000}s — clear the CAPTCHA in the window, then re-run --only=<site>`);
}

async function submitOrWait(page, label) {
  const submit = page.getByRole('button', { name: /sign ?up|create account|register/i }).first();
  if (!(await clickWhenEnabled(submit))) console.log(`· ${label} stayed disabled — solve the human check in the window`);
}

/* ---------------------------------------------------------------- inboxes */

async function readInbox() {
  try { return JSON.parse(await fs.readFile(path.join(HERE, '.inbox.json'), 'utf8')); } catch { return null; }
}

async function hydraCall(base, pathname, opts = {}) {
  const res = await fetch(base + pathname, { ...opts, headers: { 'Content-Type': 'application/json', ...(opts.headers || {}) } });
  const text = await res.text();
  let data = null;
  try { data = JSON.parse(text); } catch {}
  if (!res.ok) throw new Error(`${new URL(base).host} ${pathname} → HTTP ${res.status}: ${text.slice(0, 160)}`);
  return data;
}

async function hydraInbox(base, provider) {
  const domains = await hydraCall(base, '/domains?page=1');
  const domain = (domains['hydra:member'] || []).find((d) => d.isActive && !d.isPrivate)?.domain;
  if (!domain) throw new Error(provider + ' offered no public domain');
  const address = `pittool-${rnd(10)}@${domain}`;
  const password = rnd(24);
  await hydraCall(base, '/accounts', { method: 'POST', body: JSON.stringify({ address, password }) });
  const tok = await hydraCall(base, '/token', { method: 'POST', body: JSON.stringify({ address, password }) });
  return { provider, base, address, password, token: tok.token };
}

async function guerrillaInbox() {
  const r = await fetch('https://api.guerrillamail.com/ajax.php?f=get_email_address&lang=en&site=guerrillamail.com', { headers: { Accept: 'application/json' } });
  if (!r.ok) throw new Error('guerrillamail HTTP ' + r.status);
  const j = await r.json();
  if (!j.email_addr || !j.sid_token) throw new Error('guerrillamail returned no address');
  return { provider: 'guerrilla', address: j.email_addr, token: j.sid_token };
}

async function createInbox() {
  const errors = [];
  for (const attempt of [() => hydraInbox('https://api.mail.tm', 'mail.tm'), () => hydraInbox('https://api.mail.gw', 'mail.gw'), guerrillaInbox]) {
    try {
      const box = await attempt();
      await fs.writeFile(path.join(HERE, '.inbox.json'), JSON.stringify(box, null, 2));
      return box;
    } catch (e) { errors.push(e.message); }
  }
  throw new Error('every throwaway provider failed — ' + errors.join(' · '));
}

async function inboxAddress() {
  const mode = mailMode();
  if (mode === 'imap') return { address: process.env.IMAP_USER, mode };
  if (mode !== 'manual') {
    const existing = await readInbox();
    if (existing?.address) { console.log(`· reusing inbox: ${existing.address} (${existing.provider})`); return { address: existing.address, mode: 'throwaway' }; }
    try {
      const box = await createInbox();
      console.log(`· throwaway inbox: ${box.address} (${box.provider})`);
      return { address: box.address, mode: 'throwaway' };
    } catch (e) {
      console.log(`· ${e.message} — switching to manual`);
    }
  }
  const typed = await ask('→ type the email to sign up with (you will click the verification link yourself): ');
  if (!typed.includes('@')) throw new Error('no usable email address');
  return { address: typed, mode: 'manual' };
}

async function waitHydraLink(box, fromRe, linkRe, timeoutMs) {
  const base = box.base || 'https://api.mail.tm';
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    let list;
    try { list = await hydraCall(base, '/messages?page=1', { headers: { Authorization: 'Bearer ' + box.token } }); }
    catch {
      try { const t = await hydraCall(base, '/token', { method: 'POST', body: JSON.stringify({ address: box.address, password: box.password }) }); box.token = t.token; } catch {}
      await sleep(3000);
      continue;
    }
    for (const msg of list['hydra:member'] || []) {
      if (!fromRe.test(msg.from?.address || '')) continue;
      const full = await hydraCall(base, '/messages/' + msg.id, { headers: { Authorization: 'Bearer ' + box.token } });
      const body = [...(full.html || []), full.text || ''].join('\n').replace(/=\r?\n/g, '').replace(/&amp;/g, '&');
      const m = body.match(linkRe);
      if (m) return m[1] ?? m[0];
    }
    await sleep(5000);
  }
  throw new Error('no verification mail arrived (throwaway inbox)');
}

async function waitGuerrillaLink(box, fromRe, linkRe, timeoutMs) {
  const deadline = Date.now() + timeoutMs;
  const seen = new Set();
  while (Date.now() < deadline) {
    try {
      const list = await (await fetch(`https://api.guerrillamail.com/ajax.php?f=check_email&seq=0&sid_token=${encodeURIComponent(box.token)}`, { headers: { Accept: 'application/json' } })).json();
      for (const msg of list.list || []) {
        const id = String(msg.mail_id);
        if (seen.has(id) || !fromRe.test(msg.mail_from || '')) continue;
        const full = await (await fetch(`https://api.guerrillamail.com/ajax.php?f=fetch_email&email_id=${id}&sid_token=${encodeURIComponent(box.token)}`, { headers: { Accept: 'application/json' } })).json();
        const m = String(full.mail_body || '').replace(/=\r?\n/g, '').replace(/&amp;/g, '&').match(linkRe);
        if (m) { seen.add(id); return m[1] ?? m[0]; }
      }
    } catch { /* retry */ }
    await sleep(5000);
  }
  throw new Error('no verification mail arrived (guerrilla inbox)');
}

async function waitForLink(fromRe, linkRe, timeoutMs = 300_000) {
  if (process.env.IMAP_USER) {
    const client = new ImapFlow({ host: process.env.IMAP_HOST, port: 993, secure: true, auth: { user: process.env.IMAP_USER, pass: process.env.IMAP_PASS }, logger: false });
    await client.connect();
    const deadline = Date.now() + timeoutMs;
    try {
      while (Date.now() < deadline) {
        const lock = await client.getMailboxLock('INBOX');
        try {
          for await (const msg of client.fetch({ seen: false }, { envelope: true, source: true })) {
            if (!fromRe.test(msg.envelope?.from?.[0]?.address || '')) continue;
            const body = String(msg.source).replace(/=\r?\n/g, '').replace(/&amp;/g, '&');
            const m = body.match(linkRe);
            if (m) { await client.messageFlagsAdd(msg.seq, ['\\Seen']); return m[1] ?? m[0]; }
          }
        } finally { lock.release(); }
        await sleep(5000);
      }
    } finally { await client.logout().catch(() => {}); }
    throw new Error('no verification mail arrived (IMAP) — check spam / credentials');
  }
  const box = (await readInbox()) || (await createInbox());
  return box.provider === 'guerrilla' ? waitGuerrillaLink(box, fromRe, linkRe, timeoutMs) : waitHydraLink(box, fromRe, linkRe, timeoutMs);
}

async function verifyStep(page, mode, address, fromRe, linkRe) {
  if (mode === 'manual') {
    await enter(`→ open the mail sent to ${address}, click the link in this window, then press Enter`);
    return;
  }
  await page.goto(await waitForLink(fromRe, linkRe));
}

/* ---------------------------------------------------------------- output */

async function save(key, value) {
  let cur = {};
  try { cur = JSON.parse(await fs.readFile(OUT, 'utf8')); } catch {}
  cur[key] = value;
  await fs.writeFile(OUT, JSON.stringify(cur, null, 2));
}

const note = (line) => fs.appendFile(CREDS, line + '\n');

/* ---------------------------------------------------------------- checks */

async function verifyCfToken(token) {
  const r = await fetch('https://api.cloudflare.com/client/v4/user/tokens/verify', { headers: { Authorization: 'Bearer ' + token } });
  const j = await r.json().catch(() => ({}));
  if (!j.success) throw new Error('Cloudflare rejected the token: ' + JSON.stringify(j.errors || j));
}

async function verifyCfD1(token, accountId) {
  const r = await fetch(`https://api.cloudflare.com/client/v4/accounts/${accountId}/d1/database`, { headers: { Authorization: 'Bearer ' + token } });
  if (!r.ok) throw new Error(`token lacks Account → D1 → Edit (HTTP ${r.status}) — add it, re-issue, re-run --force`);
}

async function verifyRender(key) {
  const r = await fetch('https://api.render.com/v1/owners?limit=1', { headers: { Authorization: 'Bearer ' + key } });
  if (!r.ok) throw new Error('Render rejected the key (HTTP ' + r.status + ')');
}

async function verifyCron(key) {
  const r = await fetch('https://api.cron-job.org/jobs', { headers: { Authorization: 'Bearer ' + key } });
  if (!r.ok) throw new Error('cron-job.org rejected the key (HTTP ' + r.status + ')');
}

/* ---------------------------------------------------------------- flows */

const EMAIL_SEL = ['input[name=email]', 'input[type=email]', '#email', 'input[autocomplete=email]'];
const PASS_SEL = ['input[name=password]', 'input[type=password]', '#password'];

async function fill(page, value, ...sels) { await anyOf(page, ...sels).first().fill(value); }

async function addD1Permission(page) {
  const more = page.getByRole('button', { name: /add more|add permission|\+ *add/i }).first();
  if (!(await more.isVisible().catch(() => false))) return false;
  await more.click();
  await page.waitForTimeout(900);
  const selects = page.locator('select');
  const count = await selects.count();
  for (let i = 0; i < count; i++) {
    const opts = await selects.nth(i).locator('option').allTextContents();
    const hit = opts.find((o) => /D1/.test(o) && /edit/i.test(o)) || opts.find((o) => /^D1$/i.test(o.trim()));
    if (!hit) continue;
    await selects.nth(i).selectOption({ label: hit });
    if (/^D1$/i.test(hit.trim())) {
      for (let j = 0; j < count; j++) {
        const acts = await selects.nth(j).locator('option').allTextContents();
        const edit = acts.find((o) => /^edit$/i.test(o.trim()));
        if (edit) { await selects.nth(j).selectOption({ label: edit }); break; }
      }
    }
    return true;
  }
  return false;
}

async function doCloudflare() {
  const box = await inboxAddress();
  const PASSWORD = genPw();
  const SUB = slug(process.env.WORKERS_SUBDOMAIN || 'pittool-' + box.address.split('@')[0]);
  const { ctx, page } = await open('cloudflare');

  await page.goto('https://dash.cloudflare.com/sign-up', { waitUntil: 'domcontentloaded' });
  if (/\/accounts|\/profile|dashboard/.test(page.url())) {
    console.log('· already signed in');
  } else {
    await dismissCookies(page);
    await fill(page, box.address, ...EMAIL_SEL);
    await fill(page, PASSWORD, ...PASS_SEL);
    await note(`\n## Cloudflare\n- email: ${box.address} (${box.mode})\n- password: ${PASSWORD}\n- subdomain: ${SUB}`);
    await submitOrWait(page, 'Sign up');
    if ((await signupOutcome(page, /verify|confirm|\/accounts|dashboard/, 'cloudflare signup')) === 'email') {
      await verifyStep(page, box.mode, box.address, /cloudflare\.com$/i, /(https:\/\/[^\s"'<>]*cloudflare\.com[^\s"'<>]*confirm[^\s"'<>]*)/);
    }
  }

  await page.goto('https://dash.cloudflare.com/?to=/:account/workers-and-pages', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(4000);
  const sub = anyOf(page, 'input[name=subdomain]', 'input#subdomain', 'input[placeholder*=subdomain]').first();
  if (await sub.isVisible().catch(() => false)) {
    await sub.fill(SUB);
    await clickWhenEnabled(page.getByRole('button', { name: /continue|save|create/i }).first(), 20_000);
    await page.waitForTimeout(4000);
  }
  await dismissNags(page);

  let accountId = (page.url().match(/accounts\/([0-9a-f]{32})/) || [])[1] || '';

  await page.goto('https://dash.cloudflare.com/profile/api-tokens', { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: /create token/i }).first().click();
  const row = page.locator('tr,li,div').filter({ hasText: /Edit Cloudflare Workers/i }).first();
  await row.getByRole('button', { name: /use template/i }).first().click();
  await page.waitForTimeout(2500);
  if (!(await addD1Permission(page))) console.log('· add Account → D1 → Edit manually before continuing');
  await page.getByRole('button', { name: /continue to summary/i }).first().click();
  await page.getByRole('button', { name: /create token/i }).first().click();
  await page.waitForTimeout(3500);

  const body = await page.locator('body').innerText();
  const token = (body.match(/\b[A-Za-z0-9_-]{40}\b/g) || []).sort((a, b) => b.length - a.length)[0];
  if (!token) throw new Error(`token not on the page — paste it into provisioned.json yourself (${await shot('cloudflare-token')})`);

  await verifyCfToken(token);
  if (!accountId) {
    const r = await fetch('https://api.cloudflare.com/client/v4/accounts', { headers: { Authorization: 'Bearer ' + token } });
    accountId = (await r.json().catch(() => ({})))?.result?.[0]?.id || '';
  }
  if (!accountId) throw new Error('could not determine the account id');
  await verifyCfD1(token, accountId);

  await save('CLOUDFLARE_API_TOKEN', token);
  await save('CLOUDFLARE_ACCOUNT_ID', accountId);
  await save('WORKERS_SUBDOMAIN', SUB);
  await note(`- account id: ${accountId}\n- api token: ${token}`);
  console.log(`✓ cloudflare ready · ${SUB} · token verified with D1 access`);
  await ctx.close();
}

async function doRender() {
  const box = await inboxAddress();
  const PASSWORD = genPw();
  const { ctx, page } = await open('render');

  await page.goto('https://dashboard.render.com/register', { waitUntil: 'domcontentloaded' });
  await dismissCookies(page);
  await fill(page, box.address, ...EMAIL_SEL);
  await fill(page, PASSWORD, ...PASS_SEL);
  await note(`\n## Render\n- email: ${box.address} (${box.mode})\n- password: ${PASSWORD}`);
  await submitOrWait(page, 'Sign up');
  if ((await signupOutcome(page, /verify|confirm|dashboard/, 'render signup')) === 'email') {
    await verifyStep(page, box.mode, box.address, /render\.com$/i, /(https:\/\/[^\s"'<>]*render\.com[^\s"'<>]*(confirm|verify)[^\s"'<>]*)/);
  }
  await dismissNags(page);

  await page.goto('https://dashboard.render.com/u/settings/api-keys', { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: /create api key|new api key|add api key/i }).first().click();
  const name = anyOf(page, 'input[name=name]', 'input[placeholder*=name]').first();
  if (await name.isVisible().catch(() => false)) await name.fill('pittool-stackflow');
  await page.getByRole('button', { name: /create|generate|save/i }).first().click();
  await page.waitForTimeout(2500);

  const body = await page.locator('body').innerText();
  const key = (body.match(/\brnd_[A-Za-z0-9]{20,}\b/) || [])[0];
  if (!key) throw new Error(`key not captured — paste it into provisioned.json yourself (${await shot('render-key')})`);
  await verifyRender(key);
  await save('RENDER_API_KEY', key);
  await note(`- api key: ${key}`);

  await page.goto('https://dashboard.render.com/u/settings/github', { waitUntil: 'domcontentloaded' });
  await enter('→ if a GitHub connect screen is showing, click Connect and finish it, then press Enter');
  console.log('✓ render ready');
  await ctx.close();
}

async function doCronjob() {
  const box = await inboxAddress();
  const PASSWORD = genPw();
  const { ctx, page } = await open('cronjob');

  await page.goto('https://console.cron-job.org/signup', { waitUntil: 'domcontentloaded' });
  await dismissCookies(page);
  await fill(page, box.address, ...EMAIL_SEL);
  await fill(page, PASSWORD, ...PASS_SEL);
  const confirm = anyOf(page, 'input[name*=confirm]', 'input#password2').first();
  if (await confirm.isVisible().catch(() => false)) await confirm.fill(PASSWORD);
  await note(`\n## cron-job.org\n- email: ${box.address} (${box.mode})\n- password: ${PASSWORD}`);
  await submitOrWait(page, 'Sign up');
  if ((await signupOutcome(page, /verify|confirm|jobs|dashboard/, 'cron-job signup')) === 'email') {
    await verifyStep(page, box.mode, box.address, /cron-job\.org$/i, /(https:\/\/console\.cron-job\.org[^\s"'<>]*(confirm|verify)[^\s"'<>]*)/);
  }

  await page.goto('https://console.cron-job.org/settings', { waitUntil: 'domcontentloaded' });
  const reveal = page.getByRole('button', { name: /show|reveal|api key/i }).first();
  if (await reveal.isVisible().catch(() => false)) await reveal.click();
  await page.waitForTimeout(1500);

  const body = await page.locator('body').innerText();
  const key = (body.match(/\b[A-Za-z0-9]{30,}\b/g) || [])[0];
  if (!key) throw new Error(`key not captured — paste it into provisioned.json yourself (${await shot('cronjob-key')})`);
  await verifyCron(key);
  await save('CRONJOB_API_KEY', key);
  await note(`- api key: ${key}`);
  console.log('✓ cron-job.org ready');
  await ctx.close();
}

function doHypixel() {
  console.log('· manual: log in at https://hypixel.net/ → https://developer.hypixel.net/ → create a key → add "HYPIXEL_API_KEY" to provisioned.json (2FA is mandatory there).');
}

const FLOW = { cloudflare: doCloudflare, render: doRender, cronjob: doCronjob, hypixel: doHypixel };

/* ---------------------------------------------------------------- main */

async function main() {
  await loadDotEnv();

  if (process.argv.includes('--help') || process.argv.includes('-h')) {
    console.log('node provision/provision.mjs [--only=cloudflare,render,cronjob,hypixel] [--force]');
    console.log('MAIL=throwaway|imap|manual · STEALTH=0 to disable anti-detection flags');
    return;
  }

  const only = process.argv.find((a) => a.startsWith('--only='));
  const want = (only || '--only=cloudflare,render,cronjob').split('=')[1].split(',').map((s) => s.trim()).filter(Boolean);
  const FORCE = process.argv.includes('--force');
  const unknown = want.filter((n) => !MODULES.includes(n));
  if (unknown.length) throw new Error(`unknown module ${unknown.join(', ')} (choose from ${MODULES.join(', ')})`);

  if (want.some((n) => n !== 'hypixel')) {
    const mode = mailMode();
    validateMail(mode);
    console.log(`· mail mode: ${mode} · STEALTH=${STEALTH ? 1 : 0}`);
  }

  try { await fs.access(CREDS); } catch { await fs.writeFile(CREDS, '# provisioned accounts — KEEP PRIVATE, then move into your password manager\n'); }

  let have = {};
  try { have = JSON.parse(await fs.readFile(OUT, 'utf8')); } catch {}

  let failed = 0;
  for (const name of want) {
    console.log(`\n=== ${name} ===`);
    if (name === 'hypixel') { doHypixel(); continue; }
    if (have[NEEDS_KEY[name]] && !FORCE) { console.log('· already captured — skipping (use --force to redo)'); continue; }
    try { await FLOW[name](); }
    catch (e) {
      failed++;
      console.error(`✗ ${name}: ${e.message}`);
      console.error(`  profile kept — re-run with --only=${name} to resume`);
    }
  }

  const done = Object.keys(NEEDS_KEY).filter((k) => have[NEEDS_KEY[k]]);
  console.log(`\nCaptured: ${done.length ? done.join(', ') : '(nothing yet)'}`);
  console.log(`Artifacts: ${OUT} · credentials: ${CREDS}`);
  console.log('Next: bash deploy.sh   (or: pwsh -File deploy.ps1)');
  if (failed) process.exitCode = 1;
  if (RL) RL.close();
}

main().catch(async (e) => {
  console.error('✗ ' + e.message);
  if (RL) RL.close();
  process.exit(1);
});
