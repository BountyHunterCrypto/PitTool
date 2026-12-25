import { open, anyOf, genPw, signupOutcome, waitForLink, save, note, inboxAddress, shot, verifyCron } from './lib.mjs';

export default async function cronjob() {
  const EMAIL = await inboxAddress();
  const PASSWORD = genPw();
  const { ctx, page } = await open('cronjob');

  await page.goto('https://console.cron-job.org/signup', { waitUntil: 'domcontentloaded' });
  for (const n of [/accept (all )?cookies/i, /reject all/i]) {
    const b = page.getByRole('button', { name: n }).first();
    if (await b.isVisible().catch(() => false)) { await b.click().catch(() => {}); await page.waitForTimeout(500); break; }
  }
  if (EMAIL) await anyOf(page, 'input[type=email]', 'input[name=email]', '#email', 'input[autocomplete=email]').first().fill(EMAIL);
  else console.log('· type your own email in the browser window (it is left blank on purpose)');
  await anyOf(page, 'input[type=password]', 'input[name=password]', '#password').first().fill(PASSWORD);
  const confirm = anyOf(page, 'input[name*=confirm]', 'input#password2');
  if (await confirm.first().isVisible().catch(() => false)) await confirm.first().fill(PASSWORD);
  await note(`\n## cron-job.org\n- email: ${EMAIL || '(typed manually in the browser)'}${process.env.IMAP_USER || !EMAIL ? '' : ' (throwaway, expires ~7 days)'}\n- password: ${PASSWORD}`);
  await page.getByRole('button', { name: /sign up|register|create/i }).first().click();
  if ((await signupOutcome(page, /verify|confirm|jobs|dashboard/, 'cron-job signup')) === 'email') {
    const link = await waitForLink({ fromRe: /cron-job\.org$/i, linkRe: /(https:\/\/console\.cron-job\.org[^\s"'<>]*(confirm|verify)[^\s"'<>]*)/ });
    await page.goto(link);
  }

  await page.goto('https://console.cron-job.org/settings', { waitUntil: 'domcontentloaded' });
  const reveal = page.getByRole('button', { name: /show|reveal|api key/i }).first();
  if (await reveal.isVisible().catch(() => false)) await reveal.click();
  await page.waitForTimeout(1500);

  const body = await page.locator('body').innerText();
  const key = (body.match(/\b[A-Za-z0-9]{30,}\b/g) || [])[0];
  if (!key) throw new Error(`cron-job key not captured — copy it from Settings into provisioned.json (screenshot: ${await shot('cronjob-key')})`);
  await verifyCron(key);
  await save('CRONJOB_API_KEY', key);
  await note(`- api key: ${key}`);
  console.log('✓ cron-job.org ready');
  await ctx.close();
}
