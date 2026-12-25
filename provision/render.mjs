import { open, anyOf, genPw, signupOutcome, waitForLink, dismissNags, save, note, inboxAddress, shot, verifyRender } from './lib.mjs';

export default async function render() {
  const EMAIL = await inboxAddress();
  const PASSWORD = genPw();
  const { ctx, page } = await open('render');

  await page.goto('https://dashboard.render.com/register', { waitUntil: 'domcontentloaded' });
  for (const n of [/accept (all )?cookies/i, /reject all/i]) {
    const b = page.getByRole('button', { name: n }).first();
    if (await b.isVisible().catch(() => false)) { await b.click().catch(() => {}); await page.waitForTimeout(500); break; }
  }
  if (EMAIL) await anyOf(page, 'input[type=email]', 'input[name=email]', 'input[autocomplete=email]').first().fill(EMAIL);
  else console.log('· type your own email in the browser window (it is left blank on purpose)');
  await anyOf(page, 'input[type=password]', 'input[name=password]').first().fill(PASSWORD);
  await note(`\n## Render\n- email: ${EMAIL || '(typed manually in the browser)'}${process.env.IMAP_USER || !EMAIL ? '' : ' (throwaway, expires ~7 days)'}\n- password: ${PASSWORD}`);
  await page.getByRole('button', { name: /sign up|create/i }).first().click();
  if ((await signupOutcome(page, /verify|confirm|dashboard/, 'render signup')) === 'email') {
    const link = await waitForLink({ fromRe: /render\.com$/i, linkRe: /(https:\/\/[^\s"'<>]*render\.com[^\s"'<>]*(confirm|verify)[^\s"'<>]*)/ });
    await page.goto(link);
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
  if (!key) throw new Error(`Render key not captured — copy it from the dialog into provisioned.json (screenshot: ${await shot('render-key')})`);
  await verifyRender(key);
  await save('RENDER_API_KEY', key);
  await note(`- api key: ${key}`);

  await page.goto('https://dashboard.render.com/u/settings/github', { waitUntil: 'domcontentloaded' });
  console.log('→ if a GitHub connect screen is showing, click Connect and finish it, then press Enter here');
  await new Promise((r) => process.stdin.once('data', r));
  console.log('✓ render ready');
  await ctx.close();
}
