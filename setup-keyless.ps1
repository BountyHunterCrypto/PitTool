# PitTool — keyless one-command setup for the always-on Cloudflare Worker + D1 backend (Windows PowerShell).
# Needs: Node 22+, Python 3.12+, a free Cloudflare account. NO API keys / tokens required —
# `wrangler login` uses a browser OAuth session instead.
#
# Usage:  powershell -ExecutionPolicy Bypass -File .\setup-keyless.ps1 [worker-name]
param([string]$Name = "")
$ErrorActionPreference = "Stop"
Set-Location $PSScriptRoot

if (-not $Name) {
  $user = ($env:USERNAME.ToLower() -replace '[^a-z0-9-]', '-')
  $Name = "pittool-$user"
}

Write-Host "==> 1/5  Installing dependencies (npm ci)..."
npm ci --no-audit --no-fund

Write-Host "==> 2/5  Building static assets + bundled data (python build_worker_site.py)..."
$py = if (Get-Command python -ErrorAction SilentlyContinue) { "python" } else { "py" }
& $py build_worker_site.py

Write-Host "==> 3/5  Cloudflare login (browser OAuth - no API token)..."
npx wrangler whoami *> $null
if ($LASTEXITCODE -ne 0) {
  npx wrangler login
} else {
  Write-Host "    already logged in:"
  npx wrangler whoami | Select-Object -First 6
}

Write-Host "==> 4/5  Setting the Worker name to '$Name' in wrangler.toml..."
& $py -c "import re, pathlib, sys; p = pathlib.Path('wrangler.toml'); t = p.read_text(encoding='utf-8'); t = re.sub(r'(?m)^name\s*=\s*\"[^\"]*\"', 'name = \"' + sys.argv[1] + '\"', t, count=1); p.write_text(t, encoding='utf-8'); print('    wrangler.toml name =', sys.argv[1])" $Name

Write-Host "==> 5/5  Creating/reusing D1 database, applying schema and deploying (node worker/deploy.mjs)..."
node worker/deploy.mjs

Write-Host ""
Write-Host "Done! Your full PitTool backend is live at the https://$Name.<your-subdomain>.workers.dev URL printed above."
Write-Host "Optional: if you also deployed Render, deploy the keyless keep-alive:  cd keepalive; npx wrangler deploy"
