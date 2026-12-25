# provision/ — auto-create the Cloudflare, Render and cron-job.org accounts, capture their keys

## Install (once)

    cd provision
    npm install
    npx playwright install chromium
    cd ..

Node ≥ 20, Python 3, `gh` logged in, visible desktop (CAPTCHA windows are real).

## Email

Leave `IMAP_*` unset and the scripts create a throwaway inbox automatically — no credentials
(mail.tm → mail.gw → Guerrilla Mail fallback; if every provider is down the email field is left
blank and you type your own email in the browser window). Throwaway inboxes expire in ~7 days
and a few sites reject them; if one does, use Gmail + an app password instead
(https://myaccount.google.com/apppasswords) and set `IMAP_USER` / `IMAP_HOST=imap.gmail.com` /
`IMAP_PASS`.

## Run (from the repo root)

    node provision/run.mjs --only=cloudflare
    bash deploy.sh          # or: pwsh -File deploy.ps1
    node provision/run.mjs --only=render,cronjob
    bash deploy.sh          # pushes the two remaining CI secrets

Solve the CAPTCHA if a window stalls (Turnstile / hCaptcha / reCAPTCHA). The script waits
180 s, then tells you to re-run; the profile keeps cookies so it resumes.

Optional: `--force` redoes a site that was already captured into `provisioned.json`.
Optional: `STEALTH=0` launches Chromium without the anti-detection flags (they are on by default).

## Output

`../provisioned.json`: `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `WORKERS_SUBDOMAIN`,
`RENDER_API_KEY`, `CRONJOB_API_KEY` (+ optional manual `HYPIXEL_API_KEY`).
Passwords and account details: `credentials.local.md` (gitignored). Both are verified against
each provider's API before being written.

## If a step throws

`provision/fail-<site>-<ts>.png` is written automatically. Re-run `--only=<site>`. If only the
final capture failed, do it by hand and paste the value into `provisioned.json` — `deploy.sh`
only reads that file.
