#!/usr/bin/env bash
# PitTool — keyless one-command setup for the always-on Cloudflare Worker + D1 backend.
# Needs: Node 22+, Python 3.12+, a free Cloudflare account. NO API keys / tokens required —
# `wrangler login` uses a browser OAuth session instead.
#
# Usage:  bash setup-keyless.sh [worker-name]
set -euo pipefail
cd "$(dirname "$0")"

NAME="${1:-pittool-$(whoami | tr '[:upper:]' '[:lower:]' | tr -cd 'a-z0-9-')}"

echo "==> 1/5  Installing dependencies (npm ci)…"
npm ci --no-audit --no-fund

echo "==> 2/5  Building static assets + bundled data (python build_worker_site.py)…"
if command -v python3 >/dev/null 2>&1; then PY=python3; else PY=python; fi
"$PY" build_worker_site.py

echo "==> 3/5  Cloudflare login (browser OAuth — no API token)…"
if ! npx wrangler whoami >/dev/null 2>&1; then
  npx wrangler login
else
  echo "    already logged in:"
  npx wrangler whoami | sed -n '1,6p'
fi

echo "==> 4/5  Setting the Worker name to '$NAME' in wrangler.toml…"
"$PY" - "$NAME" <<'PY'
import re, sys, pathlib
name = sys.argv[1]
p = pathlib.Path("wrangler.toml")
text = p.read_text(encoding="utf-8")
text = re.sub(r'(?m)^name\s*=\s*"[^"]*"', 'name = "' + name + '"', text, count=1)
p.write_text(text, encoding="utf-8")
print("    wrangler.toml name =", name)
PY

echo "==> 5/5  Creating/reusing D1 database, applying schema and deploying (node worker/deploy.mjs)…"
node worker/deploy.mjs

echo
echo "Done! Your full PitTool backend is live at the https://$NAME.<your-subdomain>.workers.dev URL printed above."
echo "Optional: if you also deployed Render, deploy the keyless keep-alive:  cd keepalive && npx wrangler deploy"
