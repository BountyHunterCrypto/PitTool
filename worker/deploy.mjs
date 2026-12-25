#!/usr/bin/env node
/* Deploy the PitTool Cloudflare Worker.
 *
 * Used by .github/workflows/deploy-worker.yml, and can be run locally:
 *   CLOUDFLARE_API_TOKEN=... CLOUDFLARE_ACCOUNT_ID=... node worker/deploy.mjs
 *
 * Steps:
 *   1. Find (or create on first run) the D1 database "pittool-db".
 *   2. Write wrangler.deploy.toml with the real database_id.
 *   3. Apply worker/schema.sql to the remote D1 database (idempotent).
 *   4. wrangler deploy (Worker script + static assets + cron trigger).
 */
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DB_NAME = process.env.D1_DATABASE_NAME || 'pittool-db';
const isWin = process.platform === 'win32';

function run(args) {
  console.log('$ wrangler ' + args.join(' '));
  return execFileSync(isWin ? 'npx.cmd' : 'npx', ['wrangler', ...args], {
    cwd: root,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'inherit'],
  });
}

function listDbs() {
  const out = run(['d1', 'list', '--json']);
  const start = out.indexOf('[');
  const end = out.lastIndexOf(']');
  if (start === -1 || end === -1) return [];
  return JSON.parse(out.slice(start, end + 1));
}

let id = (process.env.D1_DATABASE_ID || '').trim();
if (!id) {
  let dbs = [];
  try { dbs = listDbs(); } catch (e) { console.error('Could not list D1 databases:', e.message); }
  let db = dbs.find((d) => d.name === DB_NAME);
  if (!db) {
    console.log('D1 database "' + DB_NAME + '" not found — creating it...');
    run(['d1', 'create', DB_NAME]);
    dbs = listDbs();
    db = dbs.find((d) => d.name === DB_NAME);
  }
  if (!db) {
    console.error('Could not find or create D1 database "' + DB_NAME + '".');
    process.exit(1);
  }
  id = db.uuid;
}
console.log('D1 database: ' + DB_NAME + ' (' + id + ')');

const toml = readFileSync(path.join(root, 'wrangler.toml'), 'utf8')
  .replace(/database_id\s*=\s*"[^"]*"/, 'database_id = "' + id + '"');
const deployConfig = path.join(root, 'wrangler.deploy.toml');
writeFileSync(deployConfig, toml);

run(['d1', 'execute', DB_NAME, '--remote', '--file=worker/schema.sql', '--yes', '--config', 'wrangler.deploy.toml']);
run(['deploy', '--config', 'wrangler.deploy.toml']);
console.log('Deployed. Your Worker is live at https://pittool.<your-subdomain>.workers.dev');
