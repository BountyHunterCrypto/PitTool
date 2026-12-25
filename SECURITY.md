# Security & Privacy Guide — PitTool

This guide explains what is public, what is private, and gives **step-by-step instructions** for every hardening recommendation (token hygiene, locking admin endpoints, GitHub OAuth allowlist, Cloudflare Access, rotating secrets).

> TL;DR: the **Stackflow Setup page (`#/setup`) contains no secrets**. Every visitor types their *own* tokens into their *own* browser, and those tokens are only sent to `api.github.com` / `api.cloudflare.com` and saved (encrypted) as **secrets in their own GitHub repo**. Your credentials live only in: GitHub Actions secrets, Render environment variables, Cloudflare Worker secrets, and your cron-job.org account. Nobody can use the public page to touch your repo/server without *your* tokens.

---

## 1. What is public vs. private

| Thing | Public? | Notes |
|---|---|---|
| Site frontend (`static/`, `docs/`, `site/`), player data, prices, enchants | Public | It's a public fan tool. |
| Repo source code (`github.com/BountyHunterCrypto/PitTool`) | Public | No secrets in the repo (`.gitignore` excludes `data/config.json`, `data/pitpanda.db`, `data/skins/`, `node_modules/`, `.wrangler/`, `wrangler.deploy.toml`). |
| `#/setup` page | Public | Static tool; **no server-side component**, no stored tokens, no owner secrets pre-filled. Safe for anyone to use to build their own stack. |
| `RENDER_DEPLOY_HOOK`, `RENDER_API_KEY`, `CRONJOB_API_KEY`, `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `HYPIXEL_API_KEY` | **Private** | Stored as **GitHub Actions secrets** (encrypted at rest by GitHub, only exposed to workflow runs in your repo). |
| Render env vars (`HYPIXEL_API_KEY`) | **Private** | Render dashboard → service → Environment. |
| Cloudflare Worker secrets | **Private** | Worker → Settings → Variables and Secrets (or `wrangler secret put`). |
| `data/config.json`, `data/pitpanda.db`, `data/skins/` (Render/local) | **Private** | Gitignored; only on the server. |
| Users' Favorites / Recent searches / display prefs | **Private to each browser** | localStorage only; opt-out in Settings. |

---

## 2. Token hygiene — do this now

1. **Keep tokens out of code and chat.** Never commit them; don't paste them into public issues.
2. **If a token was ever shared/pasted somewhere** (e.g. a deploy hook URL in a chat), rotate it:
   - **Render Deploy Hook:** Render → service → Settings → Deploy → Deploy Hook → **Regenerate hook** → copy new URL → GitHub repo → Settings → Secrets and variables → Actions → update `RENDER_DEPLOY_HOOK` (or re-run `#/setup`).
   - **Render API key:** Render → Account Settings → API Keys → delete old, create new → update GitHub secret `RENDER_API_KEY`.
   - **GitHub PAT:** GitHub → Settings → Developer settings → Personal access tokens → Revoke → create a new one → re-run `#/setup` (or update secrets manually).
   - **Cloudflare API token:** Cloudflare → My Profile → API Tokens → Roll/Delete → update `CLOUDFLARE_API_TOKEN`.
   - **cron-job.org API key:** Console → Settings → regenerate → update `CRONJOB_API_KEY`.
   - **Hypixel key:** developer.hypixel.net → regenerate → update `HYPIXEL_API_KEY` in Render env + GitHub secret.
3. **Least privilege** — create tokens with only these permissions:
   - GitHub classic PAT: `repo` + `workflow` (or fine-grained: Contents read, Actions read/write, Secrets read/write, Variables read/write, Pages read/write, Metadata read).
   - Render API key: minimal permissions for services (create/read) + env vars if you want Hypixel key set automatically.
   - Cloudflare API token: **Workers Scripts: Edit** + **Account → D1: Edit** only.
   - cron-job.org API key: account-level key (Settings → API key).
4. **Rotate every ~90 days** (or after any device/browser you used `#/setup` on is lost).
5. **Use `#/setup` on a trusted device**, and press **🧹 Clear secrets from this page** when done (the page never stores them anyway — reloading also wipes them).

---

## 3. Lock the Hypixel key endpoint on Render (done in code, 2 steps for you)

`POST /api/config` lets the browser save a Hypixel key into `data/config.json`. On a public server a stranger could overwrite it, so the server now:
- **refuses browser saves when the `HYPIXEL_API_KEY` environment variable is set** (env-managed key), and
- **requires `X-Admin-Token: <PITTOOL_ADMIN_TOKEN>`** if `PITTOOL_ADMIN_TOKEN` is set.

**Steps:**
1. Render → service → **Environment** → add `HYPIXEL_API_KEY = <your key>` (optional) → Save (it redeploys).
2. (Optional) add `PITTOOL_ADMIN_TOKEN = <a long random string>` → then saving a key from the browser only works if the request includes that header (the Settings form doesn't send it — that's intended: manage the key via env instead).
3. Verify: `curl -X POST https://<your-service>.onrender.com/api/config -H "Content-Type: application/json" -d '{"api_key":"x"}'` → should return `"success": false` with the "managed by the HYPIXEL_API_KEY environment variable" message.

---

## 4. Hide `#/setup` from the static GitHub Pages build (optional)

GitHub Pages is pure static files — it cannot host a real login. If you don't want the Setup tool on the Pages copy (only on Render/Worker), pick one:
1. In `static/app.js` → `renderSetup()` start with:
   ```js
   if (state.info && state.info.static) { app.innerHTML = '<div class="card narrow"><h2>Setup</h2><p>Open the full site (Render or Cloudflare Worker URL) to use Stackflow Setup.</p></div>'; return; }
   ```
   and in `static/index.html` remove/comment the `<a href="#/setup" ...>Setup</a>` nav link for the Pages build.
2. Run `python build_pages.py` and push.
(Keeping it public is also safe — see the table above — this is only cosmetic/anti-abuse.)

---

## 5. Real login for admin features — GitHub OAuth allowlist (step-by-step)

Use this if you later add **server-side admin features** (anything that changes server state with *your* credentials, e.g. a token vault, settings editor, deploy trigger). The flow: GitHub login → check your numeric user ID → signed HttpOnly session cookie → admin routes require it.

### 5.1 Create a GitHub OAuth App (5 min)
1. GitHub → **Settings → Developer settings → OAuth Apps → New OAuth App**.
2. Fill in:
   - **Application name:** `PitTool Admin`
   - **Homepage URL:** `https://<your-render-service>.onrender.com`
   - **Authorization callback URL:** `https://<your-render-service>.onrender.com/auth/github/callback`
3. **Register application** → copy **Client ID** → **Generate a new client secret** → copy it.
4. Get your numeric GitHub ID: open `https://api.github.com/users/BountyHunterCrypto` → `"id"` (e.g. `12345678`). Use the **ID**, not the username (usernames can be renamed).

### 5.2 Set environment variables on Render
Render → service → **Environment** → add:
| Key | Value |
|---|---|
| `GITHUB_OAUTH_CLIENT_ID` | from step 5.1 |
| `GITHUB_OAUTH_CLIENT_SECRET` | from step 5.1 |
| `SESSION_SECRET` | random 32+ bytes, e.g. `python -c "import secrets; print(secrets.token_urlsafe(48))"` |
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

Best-effort protection for `https://pittool.<your-subdomain>.workers.dev` (or a custom domain):

1. Cloudflare dashboard → **Zero Trust** → **Access → Applications → Add an application → Self-hosted**.
2. **Application name:** `PitTool Admin`. **Session duration:** 1 week.
3. **Application domain:** `pittool.<your-subdomain>.workers.dev`, **path:** `setup` (protects only `/setup`; leave empty to protect the whole Worker).
4. **Identity providers:** enable **One-time PIN** (email) and/or **GitHub**.
5. **Policy:** Action **Allow** · Include → **Emails** → your email address (or **GitHub** → your username). Save.
6. Test in an incognito window: opening `https://pittool.<subdomain>.workers.dev/setup` now asks for email PIN/GitHub login first; anyone else is blocked before the request reaches your Worker.
7. Same trick for Render: put a **custom domain** in front of Render via Cloudflare (free plan) and add an Access application for that hostname, or rely on section 5.

---

## 7. Cloudflare Worker secrets (if you deploy the Worker)

- Never put tokens in `wrangler.toml`. Use **Workers & Pages → pittool → Settings → Variables and Secrets → Add → Secret**, or `npx wrangler secret put NAME`.
- The Worker currently needs **no secrets at all** (it uses public APIs + D1). If you later add a Hypixel key or admin token, store them as Worker secrets.
- D1 data is private to your account. To wipe it: `npx wrangler d1 execute pittool-db --remote --command "DELETE FROM players; DELETE FROM items; ..."` or delete the database in the dashboard.

---

## 8. Verify your setup (quick checklist)

- [ ] `curl -X POST https://<render-url>/api/config -H "Content-Type: application/json" -d '{"api_key":"x"}'` → `"success": false` (locked / env-managed).
- [ ] GitHub repo → Settings → Secrets and variables → Actions: secrets exist, none printed in any workflow log.
- [ ] `git log --all --stat | Select-String -Pattern "ghp_|rnd_|api.render.com/deploy|key="` → no secrets in history.
- [ ] Render → Environment: `HYPIXEL_API_KEY` present (if used), no tokens in `render.yaml`.
- [ ] Cloudflare Access (if used): incognito visit to `/setup` asks for login.
- [ ] OAuth (if implemented): `/auth/github` logs you in; another GitHub account gets 403; `/setup` without session is blocked.
- [ ] Rotate any token that was ever shared in chat/screenshots.

---

## 9. What NOT to do

- ❌ Don't add a server-side token vault or "save my provider tokens" feature without section 5's login gate first.
- ❌ Don't store provider tokens in `localStorage`, cookies, D1 or SQLite in plaintext.
- ❌ Don't put secrets in `wrangler.toml`, `render.yaml`, workflow YAML or `static/` files.
- ❌ Don't ask users for their provider *passwords* — the Setup tool only ever needs API tokens/hook URLs the user creates themselves, and they stay in that user's browser/GitHub repo.
- ❌ Don't stack multiple free accounts to dodge provider limits (against ToS).
