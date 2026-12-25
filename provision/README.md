# provision/ — auto-create the Cloudflare, Render and cron-job.org accounts, capture their keys

A **local developer tool** (never run in CI). One self-contained file — **`provision/provision.mjs`** —
opens a real headed Chromium window, signs up for the free accounts, captures their API keys,
verifies them against each provider's API and writes them into `../provisioned.json`, which
`deploy.sh` / `deploy.ps1` then use.

## Install (once)

    cd provision
    npm install
    npx playwright install chromium
    cd ..

Node ≥ 20, Python 3, `gh` logged in, visible desktop (CAPTCHA windows are real).

## Configuration — `provision/.env` or environment variables

Copy `.env.example` → `.env` (loaded automatically; real environment variables win). `provision/.env`
is gitignored.

| Variable | Values | Meaning |
|---|---|---|
| `MAIL` | unset / `throwaway` | Throwaway inbox chain: **mail.tm → mail.gw → Guerrilla Mail**. No credentials. If every provider is down it switches to manual (asks you for an address on the terminal). |
| `MAIL` | `imap` | Use your own mailbox — requires `IMAP_USER`, `IMAP_HOST`, `IMAP_PASS` (e.g. Gmail + an app password from https://myaccount.google.com/apppasswords). Verification links are read over IMAP automatically. |
| `MAIL` | `manual` | No email automation: the script asks you for an email address on the terminal, fills it into the form, and you click the verification link yourself in the browser window, then press Enter. |
| `STEALTH` | `0` | Launches Chromium **without** the anti-detection flags (`--disable-blink-features=AutomationControlled` + `navigator.webdriver` override). Default: on. |
| `WORKERS_SUBDOMAIN` | optional | Preferred `*.workers.dev` subdomain. |
| `RENDER_SERVICE_NAME` | optional | Reserved for custom naming. |

Throwaway inboxes expire in ~7 days and a few sites reject them; if one does, switch to
`MAIL=imap` (Gmail + app password) or `MAIL=manual`.

## Run (from the repo root)

    node provision/provision.mjs --only=cloudflare
    bash deploy.sh          # or: pwsh -File deploy.ps1
    node provision/provision.mjs --only=render,cronjob
    bash deploy.sh          # pushes the remaining CI secrets

- `--only=<site>[,<site>…]` — `cloudflare`, `render`, `cronjob`, `hypixel` (default: cloudflare,render,cronjob).
- `--force` — redo a site that was already captured into `provisioned.json` (otherwise it is skipped).
- `--help` / `-h` — print usage.
- `node provision/provision.mjs --only=hypixel` prints the manual steps and exits 0 (Hypixel keys need 2FA, so they are never automated).
- Unknown module names exit non-zero with a clear message (`unknown module bogus (choose from cloudflare, render, cronjob, hypixel)`).

Solve the CAPTCHA if a window stalls (Turnstile / hCaptcha / reCAPTCHA). The script waits
180 s, then tells you to re-run; the profile keeps cookies so `--only=<site>` resumes.

## Output

`../provisioned.json` (repo root, gitignored): `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`,
`WORKERS_SUBDOMAIN`, `RENDER_API_KEY`, `CRONJOB_API_KEY` (+ optional manual `HYPIXEL_API_KEY`).
Passwords and account details: `credentials.local.md` (gitignored). Both are verified against
each provider's API before being written (`/user/tokens/verify`, D1 list, `/v1/owners`, `/jobs`).

## If a step throws (recovery)

- `provision/fail-<site>-<ts>.png` is written automatically on failures that capture the page.
- Re-run `node provision/provision.mjs --only=<site>` — the saved browser profile resumes the session.
- **If a selector breaks or only the final key capture failed:** open the dashboard yourself,
  copy the value, and **paste it by hand into `provisioned.json`** (repo root) under the matching
  key name. `deploy.sh` only reads that file — no other step needs to be re-run.
- If the browser profile is stuck, delete `provision/.profiles/<site>/` and run `--only=<site> --force`.
- If signup says "check your email" and you used the throwaway chain, set `MAIL=imap` (or
  `MAIL=manual`) and re-run `--only=<site>`.
