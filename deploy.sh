#!/usr/bin/env bash
# PitTool — one-command deploy from provisioned.json (keys YOU created in your own accounts).
#
#   1. verifies the Cloudflare token (+ D1 permission) and any optional Render / cron-job.org keys
#   2. builds site/ + worker/data, creates/reuses the D1 database, deploys the Cloudflare Worker
#   3. sets GitHub Actions secrets (when `gh` is logged in) so pushes auto-deploy
#   4. when RENDER_URL is set: deploys the keepalive/ Worker and/or creates the cron-job.org keep-alive job
#
# Usage:  bash deploy.sh [provisioned.json]      (copy provisioned.example.json → provisioned.json)
set -euo pipefail
cd "$(dirname "$0")"

FILE="${1:-provisioned.json}"
[ -f "$FILE" ] || { echo "✗ $FILE not found — copy provisioned.example.json to provisioned.json and fill in your keys"; exit 1; }

read_json() {
  node -e '
    const fs = require("node:fs");
    const j = JSON.parse(fs.readFileSync(process.argv[1], "utf8"));
    const v = j[process.argv[2]];
    if (v === undefined || v === null || v === "") { console.error("missing " + process.argv[2] + " in " + process.argv[1]); process.exit(1); }
    process.stdout.write(String(v));
  ' "$FILE" "$1"
}
opt_json() {
  node -e 'try { const j = JSON.parse(require("node:fs").readFileSync(process.argv[1], "utf8")); process.stdout.write(j[process.argv[2]] || ""); } catch {}' "$FILE" "$1"
}

CF_TOKEN="$(read_json CLOUDFLARE_API_TOKEN)"
CF_ACCOUNT="$(read_json CLOUDFLARE_ACCOUNT_ID)"
export CLOUDFLARE_API_TOKEN="$CF_TOKEN"
export CLOUDFLARE_ACCOUNT_ID="$CF_ACCOUNT"

echo "· verifying Cloudflare token…"
curl -fsS -H "Authorization: Bearer $CF_TOKEN" https://api.cloudflare.com/client/v4/user/tokens/verify | grep -q '"success":true' \
  || { echo "✗ Cloudflare token is not valid — create one at https://dash.cloudflare.com/profile/api-tokens (Edit Cloudflare Workers + Account → D1 → Edit)"; exit 1; }
curl -fsS -H "Authorization: Bearer $CF_TOKEN" "https://api.cloudflare.com/client/v4/accounts/$CF_ACCOUNT/d1/database" >/dev/null \
  || { echo "✗ token lacks Account → D1 → Edit, or CLOUDFLARE_ACCOUNT_ID is wrong (https://dash.cloudflare.com/?to=/:account/workers-and-pages)"; exit 1; }
echo "✓ Cloudflare token + D1 access verified"

RENDER_KEY="$(opt_json RENDER_API_KEY)"
if [ -n "$RENDER_KEY" ]; then
  if curl -fsS -H "Authorization: Bearer $RENDER_KEY" "https://api.render.com/v1/owners?limit=1" >/dev/null; then echo "✓ Render API key verified"; else echo "⚠ Render API key looks invalid — continuing anyway"; fi
fi
CRON_KEY="$(opt_json CRONJOB_API_KEY)"
if [ -n "$CRON_KEY" ]; then
  if curl -fsS -H "Authorization: Bearer $CRON_KEY" "https://api.cron-job.org/jobs" >/dev/null; then echo "✓ cron-job.org key verified"; else echo "⚠ cron-job.org key looks invalid — continuing anyway"; fi
fi

[ -d node_modules ] || npm ci --no-audit --no-fund
if command -v python3 >/dev/null 2>&1; then PY=python3; else PY=python; fi
"$PY" build_worker_site.py
node worker/deploy.mjs

REPO="${GH_REPO:-$(gh repo view --json nameWithOwner -q .nameWithOwner 2>/dev/null || true)}"
if command -v gh >/dev/null 2>&1 && gh auth status >/dev/null 2>&1 && [ -n "$REPO" ]; then
  gh secret set CLOUDFLARE_API_TOKEN --body "$CF_TOKEN" -R "$REPO"
  gh secret set CLOUDFLARE_ACCOUNT_ID --body "$CF_ACCOUNT" -R "$REPO"
  for KEY in RENDER_API_KEY CRONJOB_API_KEY HYPIXEL_API_KEY; do
    VAL="$(opt_json "$KEY")"
    if [ -n "$VAL" ]; then gh secret set "$KEY" --body "$VAL" -R "$REPO"; fi
  done
  echo "✓ GitHub Actions secrets set on $REPO — pushes now auto-deploy"
else
  echo "· gh missing / not logged in / no repo — skipped CI secrets"
fi

RENDER_URL="${RENDER_URL:-$(opt_json RENDER_URL)}"
if [ -n "$RENDER_URL" ] && [ "${KEEPALIVE:-1}" = "1" ]; then
  ( cd keepalive && npx wrangler deploy --var "TARGET:$RENDER_URL" ) && echo "✓ keepalive worker deployed → $RENDER_URL"
fi
if [ -n "$CRON_KEY" ] && [ -n "$RENDER_URL" ]; then
  TARGET="${RENDER_URL%/}/"
  curl -fsS -X PUT https://api.cron-job.org/jobs \
    -H "Authorization: Bearer $CRON_KEY" -H 'Content-Type: application/json' \
    -d "{\"job\":{\"url\":\"$TARGET\",\"enabled\":true,\"title\":\"PitTool keep-alive\",\"saveResponses\":false,\"requestMethod\":0,\"requestTimeout\":30,\"schedule\":{\"timezone\":\"UTC\",\"expiresAt\":0,\"hours\":[-1],\"mdays\":[-1],\"minutes\":[0,10,20,30,40,50],\"months\":[-1],\"wdays\":[-1]}}}" \
    >/dev/null && echo "✓ cron-job.org keep-alive created → $TARGET"
fi

echo "✓ done"
