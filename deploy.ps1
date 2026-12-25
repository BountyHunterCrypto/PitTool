# PitTool — one-command deploy from provisioned.json (Windows PowerShell).
# Keys are ones YOU created in your own accounts; see provisioned.example.json.
$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot

$File = if ($args.Count -ge 1) { $args[0] } else { 'provisioned.json' }
if (-not (Test-Path -LiteralPath $File)) { throw "$File not found — copy provisioned.example.json to provisioned.json and fill in your keys" }
$j = Get-Content -LiteralPath $File -Raw | ConvertFrom-Json

function Need($name) {
  $v = $j.$name
  if ([string]::IsNullOrWhiteSpace($v)) { throw "missing $name in $File" }
  $v
}
function Opt($name) { if ($j.PSObject.Properties.Name -contains $name) { [string]$j.$name } else { '' } }

$env:CLOUDFLARE_API_TOKEN  = Need 'CLOUDFLARE_API_TOKEN'
$env:CLOUDFLARE_ACCOUNT_ID = Need 'CLOUDFLARE_ACCOUNT_ID'

Write-Host '· verifying Cloudflare token...'
$verify = curl.exe -fsS -H "Authorization: Bearer $($env:CLOUDFLARE_API_TOKEN)" https://api.cloudflare.com/client/v4/user/tokens/verify
if ($verify -notmatch '"success":true') { throw 'Cloudflare token is not valid — create one at https://dash.cloudflare.com/profile/api-tokens (Edit Cloudflare Workers + Account -> D1 -> Edit)' }
curl.exe -fsS -H "Authorization: Bearer $($env:CLOUDFLARE_API_TOKEN)" "https://api.cloudflare.com/client/v4/accounts/$($env:CLOUDFLARE_ACCOUNT_ID)/d1/database" | Out-Null
if ($LASTEXITCODE -ne 0) { throw 'token lacks Account -> D1 -> Edit, or CLOUDFLARE_ACCOUNT_ID is wrong' }
Write-Host '✓ Cloudflare token + D1 access verified'

$renderKey = Opt 'RENDER_API_KEY'
if ($renderKey) {
  curl.exe -fsS -H "Authorization: Bearer $renderKey" "https://api.render.com/v1/owners?limit=1" | Out-Null
  if ($LASTEXITCODE -eq 0) { Write-Host '✓ Render API key verified' } else { Write-Host '⚠ Render API key looks invalid — continuing anyway' }
}
$cronKey = Opt 'CRONJOB_API_KEY'
if ($cronKey) {
  curl.exe -fsS -H "Authorization: Bearer $cronKey" "https://api.cron-job.org/jobs" | Out-Null
  if ($LASTEXITCODE -eq 0) { Write-Host '✓ cron-job.org key verified' } else { Write-Host '⚠ cron-job.org key looks invalid — continuing anyway' }
}

if (-not (Test-Path 'node_modules')) { npm ci --no-audit --no-fund }
$py = if (Get-Command python -ErrorAction SilentlyContinue) { 'python' } else { 'py' }
& $py build_worker_site.py
node worker/deploy.mjs

$repo = if ($env:GH_REPO) { $env:GH_REPO } else { (gh repo view --json nameWithOwner -q .nameWithOwner 2>$null) }
if ($LASTEXITCODE -eq 0 -and $repo) {
  gh secret set CLOUDFLARE_API_TOKEN --body $env:CLOUDFLARE_API_TOKEN -R $repo
  gh secret set CLOUDFLARE_ACCOUNT_ID --body $env:CLOUDFLARE_ACCOUNT_ID -R $repo
  foreach ($k in 'RENDER_API_KEY','CRONJOB_API_KEY','HYPIXEL_API_KEY') {
    $v = Opt $k
    if ($v) { gh secret set $k --body $v -R $repo }
  }
  Write-Host "✓ GitHub Actions secrets set on $repo"
} else { Write-Host '· gh missing / not logged in / no repo — skipped CI secrets' }

$renderUrl = if ($env:RENDER_URL) { $env:RENDER_URL } else { Opt 'RENDER_URL' }
if ($renderUrl) {
  Push-Location keepalive
  npx wrangler deploy --var "TARGET:$renderUrl"
  Pop-Location
  Write-Host "✓ keepalive worker deployed → $renderUrl"
  if ($cronKey) {
    $target = $renderUrl.TrimEnd('/') + '/'
    $body = @{ job = @{ url = $target; enabled = $true; title = 'PitTool keep-alive'; saveResponses = $false; requestMethod = 0; requestTimeout = 30; schedule = @{ timezone = 'UTC'; expiresAt = 0; hours = @(-1); mdays = @(-1); minutes = @(0,10,20,30,40,50); months = @(-1); wdays = @(-1) } } } | ConvertTo-Json -Depth 6 -Compress
    curl.exe -fsS -X PUT https://api.cron-job.org/jobs -H "Authorization: Bearer $cronKey" -H 'Content-Type: application/json' -d $body | Out-Null
    Write-Host "✓ cron-job.org keep-alive created → $target"
  }
}
Write-Host '✓ done'
