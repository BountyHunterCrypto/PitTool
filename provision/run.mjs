import { CREDS, OUT, validateMailConfig, mailMode } from './lib.mjs';
import fs from 'node:fs/promises';

const only = process.argv.find((a) => a.startsWith('--only='));
const want = (only || '--only=cloudflare,render,cronjob').split('=')[1].split(',').map((s) => s.trim()).filter(Boolean);
const FORCE = process.argv.includes('--force');
const MOD = { cloudflare: './cloudflare.mjs', render: './render.mjs', cronjob: './cronjob.mjs' };

const needsBrowser = want.some((n) => n in MOD);
try {
  const mode = validateMailConfig();
  if (needsBrowser) {
    console.log('· mail mode: ' + mode + (mode === 'throwaway' ? ' (mail.tm → mail.gw → Guerrilla Mail)' : '') + ' · STEALTH=' + (process.env.STEALTH === '0' ? '0' : '1'));
  }
} catch (e) {
  console.error('✗ ' + e.message);
  process.exit(1);
}

try { await fs.access(CREDS); }
catch { await fs.writeFile(CREDS, '# provisioned accounts — KEEP PRIVATE, then move into your password manager\n'); }

let have = {};
try { have = JSON.parse(await fs.readFile(OUT, 'utf8')); } catch {}

for (const name of want) {
  console.log(`\n=== ${name} ===`);
  if (name === 'hypixel') {
    console.log('· manual: log in at https://hypixel.net/ → https://developer.hypixel.net/ → create a key → add "HYPIXEL_API_KEY" to provisioned.json (2FA is mandatory there).');
    continue;
  }
  if (!MOD[name]) { console.error(`✗ unknown module ${name} (cloudflare, render, cronjob, hypixel)`); process.exitCode = 1; continue; }
  const already = name === 'cloudflare' ? have.CLOUDFLARE_API_TOKEN : name === 'render' ? have.RENDER_API_KEY : have.CRONJOB_API_KEY;
  if (already && !FORCE) { console.log('· already captured — skipping (use --force to redo)'); continue; }
  try { await (await import(MOD[name])).default(); }
  catch (e) {
    console.error(`✗ ${name}: ${e.message}`);
    console.error('  profile kept — re-run with --only=' + name + ' to resume');
    process.exitCode = 1;
  }
}
console.log(`\nArtifacts: ${OUT} · credentials: ${CREDS} · mail: ${(() => { try { return mailMode(); } catch { return 'invalid'; } })()}`);
