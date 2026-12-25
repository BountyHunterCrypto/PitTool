import {
  open, anyOf, genPw, slug, signupOutcome, waitForLink, dismissNags,
  save, note, inboxAddress, shot, verifyCfToken, verifyCfD1,
} from './lib.mjs';

const DONE = /\/accounts|\/profile|dashboard/;
const SIGNUP_DONE = /verify|confirm|\/accounts|dashboard/;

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

export default async function cloudflare() {
  const EMAIL = await inboxAddress();
  const PASSWORD = genPw();
  const SUB = slug(process.env.WORKERS_SUBDOMAIN || 'pittool-' + (EMAIL ? EMAIL.split('@')[0] : 'site'));
  const { ctx, page } = await open('cloudflare');

  await page.goto('https://dash.cloudflare.com/sign-up', { waitUntil: 'domcontentloaded' });
  if (DONE.test(page.url())) {
    console.log('· already signed in — skipping signup');
  } else {
    // cookie banner (if shown) can cover the form
    for (const n of [/accept cookies/i, /reject all/i]) {
      const b = page.getByRole('button', { name: n }).first();
      if (await b.isVisible().catch(() => false)) { await b.click().catch(() => {}); await page.waitForTimeout(500); break; }
    }
    if (EMAIL) await anyOf(page, 'input[name=email]', 'input[type=email]', '#email', 'input[autocomplete=email]').first().fill(EMAIL);
    else console.log('· type your own email in the browser window (it is left blank on purpose)');
    await anyOf(page, 'input[name=password]', 'input[type=password]', '#password').first().fill(PASSWORD);
    await note(`\n## Cloudflare\n- email: ${EMAIL || '(typed manually in the browser)'}${process.env.IMAP_USER || !EMAIL ? '' : ' (throwaway, expires ~7 days)'}\n- password: ${PASSWORD}\n- subdomain: ${SUB}`);
    try {
      await page.getByRole('button', { name: /sign up|create account/i }).first().click({ timeout: 8000 });
    } catch {
      console.log('· the Sign up button is waiting on the human check (Turnstile) — solve it in the window and click Sign up if needed; waiting up to 180 s…');
    }
    if ((await signupOutcome(page, SIGNUP_DONE, 'cloudflare signup')) === 'email') {
      const link = await waitForLink({ fromRe: /cloudflare\.com$/i, linkRe: /(https:\/\/[^\s"'<>]*cloudflare\.com[^\s"'<>]*confirm[^\s"'<>]*)/ });
      await page.goto(link);
    }
  }

  // workers.dev subdomain (prompted once)
  await page.goto('https://dash.cloudflare.com/?to=/:account/workers-and-pages', { waitUntil: 'domcontentloaded' });
  await page.waitForTimeout(4000);
  const sub = anyOf(page, 'input[name=subdomain]', 'input#subdomain', 'input[placeholder*=subdomain]').first();
  if (await sub.isVisible().catch(() => false)) {
    await sub.fill(SUB);
    await page.getByRole('button', { name: /continue|save|create/i }).first().click();
    await page.waitForTimeout(4000);
  }
  await dismissNags(page);

  // account id: URL first, API fallback
  let accountId = (page.url().match(/accounts\/([0-9a-f]{32})/) || [])[1] || '';

  // token from the Workers template + D1:Edit
  await page.goto('https://dash.cloudflare.com/profile/api-tokens', { waitUntil: 'domcontentloaded' });
  await page.getByRole('button', { name: /create token/i }).first().click();
  const row = page.locator('tr,li,div').filter({ hasText: /Edit Cloudflare Workers/i }).first();
  await row.getByRole('button', { name: /use template/i }).first().click();
  await page.waitForTimeout(2500);
  const gotD1 = await addD1Permission(page);
  if (!gotD1) console.log('· could not add D1:Edit automatically — add Account → D1 → Edit before continuing');
  await page.getByRole('button', { name: /continue to summary/i }).first().click();
  await page.getByRole('button', { name: /create token/i }).first().click();
  await page.waitForTimeout(3500);

  const body = await page.locator('body').innerText();
  const token = (body.match(/\b[A-Za-z0-9_-]{40}\b/g) || []).sort((a, b) => b.length - a.length)[0];
  if (!token) throw new Error(`token not on the confirmation page — copy it manually into provisioned.json (screenshot: ${await shot('cloudflare-token')})`);

  await verifyCfToken(token);
  if (!accountId) {
    const r = await fetch('https://api.cloudflare.com/client/v4/accounts', { headers: { Authorization: 'Bearer ' + token } });
    accountId = (await r.json().catch(() => ({})))?.result?.[0]?.id || '';
  }
  if (!accountId) throw new Error('could not determine the account id');
  process.env.CF_ACCOUNT_ID = accountId;
  await verifyCfD1(token, accountId);

  await save('CLOUDFLARE_API_TOKEN', token);
  await save('CLOUDFLARE_ACCOUNT_ID', accountId);
  await save('WORKERS_SUBDOMAIN', SUB);
  await note(`- account id: ${accountId}\n- api token: ${token}`);
  console.log(`✓ cloudflare ready · subdomain ${SUB} · token verified with D1 access`);
  await ctx.close();
}
