# Security & Privacy Guide — PitTool

This guide explains what is public, what is private, and gives **step-by-step instructions with direct links** to every page you need (GitHub, Render, Cloudflare, cron-job.org, Hypixel) plus the official docs for each step.

> TL;DR: the **Stackflow Setup page (`#/setup`) contains no secrets**. Every visitor types their *own* tokens into their *own* browser, and those tokens are only sent to `api.github.com` / `api.cloudflare.com` and saved (encrypted) as **secrets in their own GitHub repo**. Your credentials live only in: GitHub Actions secrets, Render environment variables, Cloudflare Worker secrets, and your cron-job.org account. Nobody can use the public page to touch your repo/server without *your* tokens.

---

## 🔗 Quick links (jump straight to the page you need)

**This repo / site**
- Repo: https://github.com/BountyHunterCrypto/PitTool
- Live sites: [GitHub Pages](https://bountyhuntercrypto.github.io/PitTool/) · [Render](https://pittool-bountyhuntercrypto.onrender.com) · [Stackflow Setup](https://pittool-bountyhuntercrypto.onrender.com/#/setup)
- Repo Actions runs: https://github.com/BountyHunterCrypto/PitTool/actions
- Repo Actions **secrets**: https://github.com/BountyHunterCrypto/PitTool/settings/secrets/actions
- Repo Actions **variables**: https://github.com/BountyHunterCrypto/PitTool/settings/variables/actions
- Repo **Pages** settings: https://github.com/BountyHunterCrypto/PitTool/settings/pages
- Stackflow workflow runs: https://github.com/BountyHunterCrypto/PitTool/actions/workflows/stackflow-setup.yml
- Deploy Render workflow runs: https://github.com/BountyHunterCrypto/PitTool/actions/workflows/deploy-render.yml
- Deploy Worker workflow runs: https://github.com/BountyHunterCrypto/PitTool/actions/workflows/deploy-worker.yml

**GitHub account pages**
- Create a PAT (scopes `repo,workflow` pre-selected): https://github.com/settings/tokens/new?scopes=repo,workflow&description=PitTool%20Stackflow%20Setup
- All personal access tokens (revoke/rotate here): https://github.com/settings/tokens
- Fine-grained tokens: https://github.com/settings/personal-access-tokens/new
- OAuth Apps (create the admin login app): https://github.com/settings/developers → **New OAuth App**: https://github.com/settings/applications/new
- Your numeric GitHub ID: https://api.github.com/users/BountyHunterCrypto
- Docs: [Creating an OAuth app](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/creating-an-oauth-app) · [Authorizing OAuth apps](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/authorizing-oauth-apps) · [Using secrets in GitHub Actions](https://docs.github.com/en/actions/security-for-github-actions/security-guides/using-secrets-in-github-actions) · [Manually running a workflow](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/manually-run-a-workflow) · [GitHub Pages docs](https://docs.github.com/en/pages) · [Removing sensitive data from a repo](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/removing-sensitive-data-from-a-repository)

**Render**
- Dashboard: https://dashboard.render.com/
- Your service (`pittool-bountyhuntercrypto`): https://dashboard.render.com/web/srv-dcn3jekipgvc73b6vt8g
- Service **Environment** (env vars): https://dashboard.render.com/web/srv-dcn3jekipgvc73b6vt8g/env
- Service **Settings** (Deploy Hook, Auto-Deploy): https://dashboard.render.com/web/srv-dcn3jekipgvc73b6vt8g/settings
- Service **Deploys**: https://dashboard.render.com/web/srv-dcn3jekipgvc73b6vt8g/deploys · **Events**: https://dashboard.render.com/web/srv-dcn3jekipgvc73b6vt8g/events
- API keys: https://dashboard.render.com/u/settings/api-keys (Account Settings → API Keys) · Blueprints: https://dashboard.render.com/blueprints
- Docs: [API keys](https://render.com/docs/api-keys) · [Deploy hooks](https://render.com/docs/deploy-hooks) · [Environment variables](https://render.com/docs/environment-variables) · [Blueprint spec](https://render.com/docs/blueprint-spec) · [Free tier limits](https://render.com/docs/free) · [Docker on Render](https://render.com/docs/docker)

**Cloudflare**
- Dashboard: https://dash.cloudflare.com/
- API tokens: https://dash.cloudflare.com/profile/api-tokens
- Workers & Pages (Account ID is on this page): https://dash.cloudflare.com/?to=/:account/workers-and-pages
- Zero Trust (Access): https://one.dash.cloudflare.com/
- Docs: [Access — self-hosted apps](https://developers.cloudflare.com/cloudflare-one/applications/configure-apps/self-hosted-apps/) · [Access policies](https://developers.cloudflare.com/cloudflare-one/policies/access/) · [One-time PIN](https://developers.cloudflare.com/cloudflare-one/identity/one-time-pin/) · [Worker secrets](https://developers.cloudflare.com/workers/configuration/secrets/) · [Wrangler commands (`secret put`)](https://developers.cloudflare.com/workers/wrangler/commands/) · [D1 docs](https://developers.cloudflare.com/d1/) · [Static assets](https://developers.cloudflare.com/workers/static-assets/)

**cron-job.org**
- Console: https://console.cron-job.org/ · Jobs: https://console.cron-job.org/jobs · Create job: https://console.cron-job.org/jobs/create
- Settings → **API key**: https://console.cron-job.org/settings
- Docs: [REST API](https://docs.cron-job.org/rest-api.html)

**Hypixel**
- Developer dashboard (API keys): https://developer.hypixel.net/ · API reference: https://api.hypixel.net/ · Policies: https://developer.hypixel.net/policies

---

## 1. What is public vs. private (with direct links)

| Thing | Public? | Notes / where to manage it |
|---|---|---|
| Site frontend (`static/`, `docs/`, `site/`), player data, prices, enchants | Public | It's a public fan tool. Live copies: [GitHub Pages](https://bountyhuntercrypto.github.io/PitTool/) · [Render](https://pittool-bountyhuntercrypto.onrender.com) · [Setup page](https://pittool-bountyhuntercrypto.onrender.com/#/setup) |
| Repo source code ([BountyHunterCrypto/PitTool](https://github.com/BountyHunterCrypto/PitTool)) | Public | No secrets in the repo — `.gitignore` excludes `data/config.json`, `data/pitpanda.db`, `data/skins/`, `node_modules/`, `.wrangler/`, `wrangler.deploy.toml`. |
| `#/setup` page ([open it](https://pittool-bountyhuntercrypto.onrender.com/#/setup)) | Public | Static tool; **no server-side component**, no stored tokens, no owner secrets pre-filled. Safe for anyone to use to build their own stack. |
| `RENDER_DEPLOY_HOOK`, `RENDER_API_KEY`, `CRONJOB_API_KEY`, `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `HYPIXEL_API_KEY` | **Private** | Stored as **GitHub Actions secrets** — view/update them here: [repo → Settings → Secrets and variables → Actions](https://github.com/BountyHunterCrypto/PitTool/settings/secrets/actions). Encrypted at rest by GitHub; only exposed to workflow runs in your repo. ([GitHub docs](https://docs.github.com/en/actions/security-for-github-actions/security-guides/using-secrets-in-github-actions)) |
| Render env vars (`HYPIXEL_API_KEY`, `PITTOOL_ADMIN_TOKEN`) | **Private** | [Render dashboard → service → **Environment**](https://dashboard.render.com/web/srv-dcn3jekipgvc73b6vt8g/env) ([docs](https://render.com/docs/environment-variables)) |
| Cloudflare Worker secrets | **Private** | [Cloudflare dashboard → Workers & Pages → pittool → Settings → Variables and Secrets](https://dash.cloudflare.com/?to=/:account/workers-and-pages) ([docs](https://developers.cloudflare.com/workers/configuration/secrets/)) or `npx wrangler secret put NAME` ([Wrangler docs](https://developers.cloudflare.com/workers/wrangler/commands/)) |
| `data/config.json`, `data/pitpanda.db`, `data/skins/` (Render/local) | **Private** | Gitignored; only on the server. |
| Users' Favorites / Recent searches / display prefs | **Private to each browser** | localStorage only; opt-out in [Settings](https://pittool-bountyhuntercrypto.onrender.com/#/settings) on every device. |

---

## 2. Token hygiene — do this now (with links)

1. **Keep tokens out of code and chat.** Never commit them; don't paste them into public issues.
2. **If a token was ever shared/pasted somewhere** (e.g. a deploy hook URL in a chat or screenshot), rotate it now:
   - **Render Deploy Hook** → [service → Settings → Deploy → Deploy Hook](https://dashboard.render.com/web/srv-dcn3jekipgvc73b6vt8g/settings) → **Regenerate hook** → copy the new URL → [GitHub → Actions secrets](https://github.com/BountyHunterCrypto/PitTool/settings/secrets/actions) → update `RENDER_DEPLOY_HOOK` (or re-run [Setup](https://pittool-bountyhuntercrypto.onrender.com/#/setup) with it). Docs: [Deploy hooks](https://render.com/docs/deploy-hooks).
   - **Render API key** → [Account Settings → API Keys](https://dashboard.render.com/u/settings/api-keys) → delete old, create new → update `RENDER_API_KEY` in [GitHub secrets](https://github.com/BountyHunterCrypto/PitTool/settings/secrets/actions). Docs: [API keys](https://render.com/docs/api-keys).
   - **GitHub PAT** → [Settings → Developer settings → Personal access tokens](https://github.com/settings/tokens) → **Revoke** → create a new one ([pre-filled `repo,workflow` link](https://github.com/settings/tokens/new?scopes=repo,workflow&description=PitTool%20Stackflow%20Setup)) → re-run [Setup](https://pittool-bountyhuntercrypto.onrender.com/#/setup) or update secrets manually.
   - **Cloudflare API token** → [My Profile → API Tokens](https://dash.cloudflare.com/profile/api-tokens) → **Roll** / Delete → update `CLOUDFLARE_API_TOKEN` in [GitHub secrets](https://github.com/BountyHunterCrypto/PitTool/settings/secrets/actions).
   - **cron-job.org API key** → [Console → Settings](https://console.cron-job.org/settings) → regenerate → update `CRONJOB_API_KEY` in [GitHub secrets](https://github.com/BountyHunterCrypto/PitTool/settings/secrets/actions). Docs: [REST API](https://docs.cron-job.org/rest-api.html).
   - **Hypixel key** → [developer.hypixel.net](https://developer.hypixel.net/) → regenerate → update `HYPIXEL_API_KEY` in [Render → Environment](https://dashboard.render.com/web/srv-dcn3jekipgvc73b6vt8g/env) + [GitHub secrets](https://github.com/BountyHunterCrypto/PitTool/settings/secrets/actions).
3. **Least privilege** — create tokens with only these permissions:
   - GitHub classic PAT: `repo` + `workflow` ([create link](https://github.com/settings/tokens/new?scopes=repo,workflow&description=PitTool%20Stackflow%20Setup)) — or fine-grained ([create link](https://github.com/settings/personal-access-tokens/new)): Contents read, Actions read/write, Secrets read/write, Variables read/write, Pages read/write, Metadata read.
   - Render API key ([create](https://dashboard.render.com/u/settings/api-keys)): services create/read (+ env vars if you want the Hypixel key set automatically).
   - Cloudflare API token ([create](https://dash.cloudflare.com/profile/api-tokens)): **Edit Cloudflare Workers** template + **Account → D1 → Edit** only.
   - cron-job.org API key ([Console → Settings](https://console.cron-job.org/settings)).
4. **Rotate every ~90 days** (or after using `#/setup` on a device/browser you no longer trust).
5. **Use `#/setup` on a trusted device**, and press **🧹 Clear secrets from this page** when done (the page never stores them — reloading also wipes them).
6. **Check the repo history for leaked secrets** (should print nothing):
   ```powershell
   git log --all -p | Select-String -Pattern "ghp_|github_pat_|rnd_|api\.render\.com/deploy|CF_API|Bearer "
   ```
   If something ever leaked: rotate it, then follow GitHub's [removing sensitive data from a repository](https://docs.github.com/en/authentication/keeping-your-account-and-data-secure/removing-sensitive-data-from-a-repository).

---

## 3. Lock the Hypixel key endpoint on Render (2 steps)

`POST /api/config` lets a browser save a Hypixel key into `data/config.json`. On a public server a stranger could overwrite it, so the server now:
- **refuses browser saves when the `HYPIXEL_API_KEY` environment variable is set** (env-managed key), and
- **requires `X-Admin-Token: <PITTOOL_ADMIN_TOKEN>`** if `PITTOOL_ADMIN_TOKEN` is set.

**Steps:**
1. Open [Render → service → **Environment**](https://dashboard.render.com/web/srv-dcn3jekipgvc73b6vt8g/env) → **Add Environment Variable** → `HYPIXEL_API_KEY` = your key (optional) → **Save Changes** (it redeploys). Docs: [Environment variables](https://render.com/docs/environment-variables).
2. (Optional extra) add `PITTOOL_ADMIN_TOKEN` = a long random string (`python -c "import secrets; print(secrets.token_urlsafe(32))"`) → then browser key-saving only works with that header (the Settings form doesn't send it — manage the key via env instead).
3. Verify (PowerShell):
   ```powershell
   curl.exe -s -X POST https://pittool-bountyhuntercrypto.onrender.com/api/config -H "Content-Type: application/json" -d '{\"api_key\":\"x\"}'
   ```
   → should return `"success": false` with the "managed by the HYPIXEL_API_KEY environment variable" message.
4. Check state any time: https://pittool-bountyhuntercrypto.onrender.com/api/info → `"hasKey"` / `"sources.hypixel"`.

---

## 4. Hide `#/setup` from the static GitHub Pages build (optional)

GitHub Pages is pure static files — it cannot host a real login. If you don't want the Setup tool on the Pages copy (only on Render/Worker):
1. In `static/app.js` → at the top of `renderSetup()` add:
   ```js
   if (state.info && state.info.static) { app.innerHTML = '<div class="card narrow"><h2>Setup</h2><p>Open the full site (Render or Cloudflare Worker URL) to use Stackflow Setup.</p></div>'; return; }
   ```
   and in `static/index.html` remove the `<a href="#/setup" ...>Setup</a>` nav link for the Pages build.
2. Rebuild + push (`python build_pages.py`, commit, push) — [Pages settings](https://github.com/BountyHunterCrypto/PitTool/settings/pages) · [GitHub Pages docs](https://docs.github.com/en/pages).
(Keeping it public is also safe — see §1 — this is only cosmetic/anti-abuse.)

---

## 5. Real login for admin features — GitHub OAuth allowlist (step-by-step)

Use this if you later add **server-side admin features** (anything that changes server state with *your* credentials). Flow: GitHub login → check your numeric user ID → signed HttpOnly session cookie → admin routes require it. Official guide: [Creating an OAuth app](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/creating-an-oauth-app) · [Authorizing OAuth apps](https://docs.github.com/en/apps/oauth-apps/building-oauth-apps/authorizing-oauth-apps).

### 5.1 Create a GitHub OAuth App (5 min)
1. Open **[GitHub → Settings → Developer settings → OAuth Apps → New OAuth App](https://github.com/settings/applications/new)** (list: https://github.com/settings/developers).
2. Fill in:
   - **Application name:** `PitTool Admin`
   - **Homepage URL:** `https://pittool-bountyhuntercrypto.onrender.com`
   - **Authorization callback URL:** `https://pittool-bountyhuntercrypto.onrender.com/auth/github/callback`
3. **Register application** → copy **Client ID** → **Generate a new client secret** → copy it.
4. Get your numeric GitHub ID: open https://api.github.com/users/BountyHunterCrypto → copy the `"id"` number. Use the **ID**, not the username (usernames can be renamed).

### 5.2 Set environment variables on Render
Open [Render → service → Environment](https://dashboard.render.com/web/srv-dcn3jekipgvc73b6vt8g/env) → add:
| Key | Value |
|---|---|
| `GITHUB_OAUTH_CLIENT_ID` | from step 5.1 |
| `GITHUB_OAUTH_CLIENT_SECRET` | from step 5.1 |
| `SESSION_SECRET` | random 32+ bytes: `python -c "import secrets; print(secrets.token_urlsafe(48))"` |
| `ADMIN_GITHUB_ID` | your numeric GitHub ID |

### 5.3 Server behaviour to implement (in `server.py`, ~100 lines)
1. `GET /auth/github` → redirect to `https://github.com/login/oauth/authorize?client_id=...&scope=read:user&state=<random>&redirect_uri=<callback>`. Store `state` in a short-lived cookie (5 min, HttpOnly, SameSite=Lax).
2. `GET /auth/github/callback?code=&state=` → verify `state`; `POST https://github.com/login/oauth/access_token` (client_id, client_secret, code) → get token → `GET https://api.github.com/user` → check `id == ADMIN_GITHUB_ID` (otherwise 403). Create a random session id (or signed token), store `{id, login, exp}` in memory/SQLite, set cookie `pt_session=<token>; HttpOnly; Secure; SameSite=Lax; Max-Age=604800; Path=/`.
3. `GET /auth/logout` → delete session, clear cookie.
4. Helper `is_admin(handler)` → parse cookie, look up session, check expiry.
5. Gate admin routes: `/setup` (if you want it login-only), `POST /api/config`, and any new admin endpoint → `if not is_admin(...): return 404 / redirect to /auth/github`.
6. CSRF: for admin POSTs require header `X-CSRF-Token` matching a token stored with the session.
7. Rate-limit `/auth/*` (e.g. 10 requests/min per IP) and log admin actions (time, GitHub login, action).

Notes:
- Login uses **`read:user` only** — never ask the OAuth app for `repo` scope; the PAT for repo changes stays a separate, manually-entered ephemeral token (or server-side secret).
- Cookies must be `Secure` (HTTPS only — Render provides HTTPS) and `HttpOnly`.
- This does **not** work on GitHub Pages (static). Keep admin features on Render/Worker only.

---

## 6. Cloudflare Zero Trust Access — free login wall in front of the Worker (10 min, no code)

Protects `https://pittool.<your-subdomain>.workers.dev` (or a custom domain) before requests reach the Worker. Docs: [Self-hosted Access apps](https://developers.cloudflare.com/cloudflare-one/applications/configure-apps/self-hosted-apps/) · [Access policies](https://developers.cloudflare.com/cloudflare-one/policies/access/) · [One-time PIN](https://developers.cloudflare.com/cloudflare-one/identity/one-time-pin/).

1. Open the **[Cloudflare Zero Trust dashboard](https://one.dash.cloudflare.com/)** → **Access → Applications → Add an application → Self-hosted**.
2. **Application name:** `PitTool Admin`. **Session duration:** 1 week.
3. **Application domain:** `pittool.<your-subdomain>.workers.dev`, **path:** `setup` (protects only `/setup`; leave the path empty to protect the whole Worker).
4. **Identity providers:** enable **One-time PIN** (email) and/or **GitHub**.
5. **Policy:** Action **Allow** · Include → **Emails** → your email address (or **GitHub** → your username). Save.
6. Test in an incognito window: opening `https://pittool.<subdomain>.workers.dev/setup` now asks for email PIN/GitHub login first; anyone else is blocked before the request reaches your Worker.
7. Same trick for Render: put a **custom domain** in front of Render via Cloudflare (free plan) and add an Access application for that hostname, or rely on §5.

---

## 7. Cloudflare Worker secrets (if you deploy the Worker)

- Never put tokens in `wrangler.toml`. Use **Workers & Pages → pittool → Settings → Variables and Secrets → Add → Secret** ([open Workers & Pages](https://dash.cloudflare.com/?to=/:account/workers-and-pages), [docs](https://developers.cloudflare.com/workers/configuration/secrets/)), or `npx wrangler secret put NAME` ([Wrangler docs](https://developers.cloudflare.com/workers/wrangler/commands/)).
- The Worker currently needs **no secrets at all** (it uses public APIs + D1). If you later add a Hypixel key or admin token, store them as Worker secrets.
- D1 data is private to your account ([D1 docs](https://developers.cloudflare.com/d1/)). To wipe it: `npx wrangler d1 execute pittool-db --remote --command "DELETE FROM players; DELETE FROM items;"` or delete the database in the dashboard.

---

## 8. Verify your setup (quick checklist with links)

- [ ] `POST https://pittool-bountyhuntercrypto.onrender.com/api/config` with `{"api_key":"x"}` → `"success": false` (locked / env-managed; see §3).
- [ ] [GitHub → Actions secrets](https://github.com/BountyHunterCrypto/PitTool/settings/secrets/actions): secrets exist, none printed in any workflow log ([Actions runs](https://github.com/BountyHunterCrypto/PitTool/actions)).
- [ ] Repo history scan (see §2 step 6) prints nothing.
- [ ] [Render → Environment](https://dashboard.render.com/web/srv-dcn3jekipgvc73b6vt8g/env): `HYPIXEL_API_KEY` present (if used); no tokens in `render.yaml`.
- [ ] Cloudflare Access (if used): incognito visit to `/setup` asks for login ([Zero Trust dashboard](https://one.dash.cloudflare.com/)).
- [ ] OAuth (if implemented): `/auth/github` logs you in; another GitHub account gets 403; `/setup` without session is blocked.
- [ ] Rotate any token that was ever shared in chat/screenshots ([tokens](https://github.com/settings/tokens) · [Render API keys](https://dashboard.render.com/u/settings/api-keys) · [Cloudflare tokens](https://dash.cloudflare.com/profile/api-tokens) · [cron-job.org settings](https://console.cron-job.org/settings) · [Render deploy hook](https://dashboard.render.com/web/srv-dcn3jekipgvc73b6vt8g/settings)).

---

## 9. What NOT to do

- ❌ Don't add a server-side token vault or "save my provider tokens" feature without §5's login gate first.
- ❌ Don't store provider tokens in `localStorage`, cookies, D1 or SQLite in plaintext.
- ❌ Don't put secrets in `wrangler.toml`, `render.yaml`, workflow YAML or `static/` files.
- ❌ Don't ask users for their provider *passwords* — the Setup tool only ever needs API tokens/hook URLs the user creates themselves, and they stay in that user's browser/GitHub repo.
- ❌ Don't stack multiple free accounts to dodge provider limits (against ToS).
