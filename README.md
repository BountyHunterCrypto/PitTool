# PitPanda Local / PitTool

**🌐 Live site (always up, GitHub Pages — no server or shell needed):** **https://bountyhuntercrypto.github.io/PitTool/**
**📦 Repo:** https://github.com/BountyHunterCrypto/PitTool

A remake of [pitpanda.rocks](https://pitpanda.rocks) — the Hypixel Pit stats site — plus skin/name history, item tracking, similar-item search, price check, currency table, enchant guide and Chunkbase seed tools. Python stdlib only (no `pip install`), SQLite instead of MongoDB, no Redis needed.

> Not affiliated with Hypixel or the original PitPanda. Stats come from the official Hypixel API, with a keyless fallback to PitPanda's public API.

## Hosting: GitHub Pages vs local server

- **GitHub Pages (https://bountyhuntercrypto.github.io/PitTool/)** is hosted by GitHub and stays online **forever, without your PC or any shell/server running**. It serves the static build in `docs/` and fetches live data directly from PitPanda's public API and Crafty.gg from your browser.
  - Works on Pages: player lookup + stats + inventories + loadout + prestige, global leaderboards, similar items, skin history (Crafty.gg), price check, currency comparison table, enchant guide, seed tools, offline slime finder, display modes, tooltips, privacy controls.
  - Needs the local Python server: item tracking / passports / enchant history (SQLite DB), local-cache leaderboards, inventory-wide global search, Hypixel API key (live Hypixel data), server-side skin provider chain.
- **Local server (`python server.py`)** is only needed for those local-only features. The shell/background process running it is **not** required for the GitHub Pages site to work — you can close it any time.

Rebuild the Pages site after changes: `python build_pages.py` then commit/push `docs/`.

## Want EVERY feature online for free? (3rd-party free hosting)

GitHub Pages can only serve static files, so the local-only features (item tracking DB, local cache, inventory-wide search, Hypixel key, server-side skin chain) need a place that runs Python. Free options:

> **Note (Dec 2026):** Hugging Face Spaces now requires a paid PRO plan for Docker/Gradio Spaces (only Static Spaces stay free), so HF is no longer a free option for the full server. Use **Render** below instead.

1. **Render — free web service (recommended, no credit card, same code, no rewrite)**
   - Sign up at render.com (GitHub login, no card needed).
   - **Blueprint (3 clicks):** New → **Blueprint** → pick `BountyHunterCrypto/PitTool` → **Apply**. The repo root already contains `render.yaml` (Docker, `plan: free`, health check `/`, auto-deploy on push), and `Dockerfile` honours `$PORT`.
   - **Or manually:** New → **Web Service** → connect the repo → Name `pittool-bountyhuntercrypto` (or any unique name), Language **Docker**, Root Directory `.`, Dockerfile `./Dockerfile`, Instance Type **Free**.
   - Your full app is then at `https://pittool-bountyhuntercrypto.onrender.com` (or `https://<name>.onrender.com`) — every feature works, no shell needed.
   - Free tier: 750 instance hours/month (enough for one service 24/7), **sleeps after 15 min idle** and wakes in ~1 min on the next request, **ephemeral disk** (SQLite item-tracking DB + `data/config.json` reset on restart/spin-down), 512 MB RAM. Optional: set `HYPIXEL_API_KEY` in Render's Environment tab (env vars survive restarts).
2. **Railway — Free plan (no credit card)** — $5 of usage credits each month, up to 1 vCPU / 0.5 GB RAM, **0.5 GB volume storage** (so SQLite survives restarts, unlike Render free), sleeps after 5–10 min idle. Deploy from the same GitHub repo with the same `Dockerfile`; add a volume mounted at `/app/data`.
3. **Cloudflare Workers + D1 (DONE — free, always on, no card, no sleep, full backend)** — the whole backend is ported to a JavaScript Worker with a D1 (serverless SQLite) database and the static frontend served from Cloudflare's asset CDN. See **“Cloudflare Worker + D1 (always-on free full backend)”** below for the 5-minute setup.
4. **Vercel / Netlify serverless + free Postgres (Neon/Turso/Supabase)** — free tiers exist; needs porting the server to serverless handlers and moving SQLite to the hosted DB.
5. **Oracle Cloud Always Free VM / Google Cloud Run free tier** — truly free 24/7 (Oracle ARM VM) or scale-to-zero containers (Cloud Run 180k vCPU-s/month); both require a credit card for signup and manual setup.
6. **Hugging Face Spaces PRO ($9/month)** — same Dockerfile + `README.hf.md`; only worth it if you already have PRO (free Docker Spaces are no longer available).
7. **GitHub Actions cron cache (partial only)** — a scheduled Action can pre-fetch leaderboards/players into static JSON for Pages, but cannot do on-demand lookups or item tracking for arbitrary players.

## Cloudflare Worker + D1 (always-on free full backend)

The repo contains a complete Cloudflare Worker port of the backend in `worker/` (JS modules, D1 schema, deploy script) and a GitHub Action (`.github/workflows/deploy-worker.yml`) that deploys it on every push. Free plan limits: 100,000 Worker requests/day (static asset requests are free and unlimited), D1 5 GB storage + 5M reads/day + 100k writes/day, cron triggers included — **no credit card, no sleeping, no cold starts**.

**What works on the Worker** (everything except direct Hypixel-API-key lookups — it uses PitPanda's public API like the static build):
- Player lookup with stats, inventories, loadout, prestige, global ranks (PitPanda public API)
- **D1 persistence**: player cache, item tracking for ALL items, item passports/history, enchant history, snapshots/history chart, local-cache leaderboards, positions, online sessions/presence (lookups + 5-minute cron poller), recent lookups
- Global search (local D1 items + PitPanda global item index + price/glossary/currency matches)
- Similar items (D1 local + PitPanda global with owner names), item search, tracking feed
- Price check (bundled `prices.json`, live PitPal listings), currency table, fixed NPC prices, enchant guide (bundled `enchants.json`)
- Avatars/body/skin images (proxied from PitPal/mc-heads/Minotar/Crafatar/Visage), skin + name history from Crafty.gg, Mineskin, MinecraftAPI.net, MCProfiles, names.amplitudes.me, PitPal and Mojang (faces/bodies rendered client-side on canvas)
- Stat card SVG, PitPal players hub (active players, autocomplete, Year in the Pit, latest wipe), random player

**One-time setup (free, ~5 minutes):**
1. Create a Cloudflare account → **Workers & Pages**.
2. Create an API token: **My Profile → API Tokens → Create Token** → template **Edit Cloudflare Workers**, then add permission **Account → D1 → Edit**.
3. Copy your **Account ID** (Workers & Pages overview page, right sidebar).
4. GitHub repo → **Settings → Secrets and variables → Actions** → add repository secrets:
   - `CLOUDFLARE_API_TOKEN` = the token
   - `CLOUDFLARE_ACCOUNT_ID` = the account id
   - (optional) repository **variable** `D1_DATABASE_ID` if you created a D1 database manually — otherwise the workflow creates `pittool-db` automatically on first run.
5. Push to `main` (or run **Actions → Deploy Cloudflare Worker → Run workflow**). The workflow builds `site/` + `worker/data/*.json`, creates the D1 database if missing, applies `worker/schema.sql`, and runs `wrangler deploy`.

Your full app is then at **`https://pittool.<your-subdomain>.workers.dev`** (the exact URL is printed at the end of the workflow log and in Cloudflare → Workers & Pages → pittool). Every push to `main` auto-deploys. Until the secrets are added the workflow skips the deploy step with a notice (it won't fail).

**Local Worker development:** `npm install` → `npx wrangler d1 execute pittool-db --local --file=worker/schema.sql` → `npm run worker:dev` (http://127.0.0.1:8788). Build the static assets/data first with `python build_worker_site.py`.

## Auto-deploying Render on every push

Render should auto-deploy from `render.yaml` (`autoDeploy: true`), but if pushes don't trigger a deploy:

1. **Check Render's built-in auto-deploy:** Render dashboard → `pittool-bountyhuntercrypto` → **Settings → Build & Deploy → Auto-Deploy = Yes** (and Account Settings → GitHub → make sure the Render GitHub app has access to `BountyHunterCrypto/PitTool`).
2. **Guaranteed fallback — Deploy Hook + GitHub Action** (`.github/workflows/deploy-render.yml`, already in the repo):
   - Render → service → **Settings → Deploy Hook → Create Deploy Hook** → copy the URL (`https://api.render.com/deploy/srv-...?key=...`).
   - GitHub repo → **Settings → Secrets and variables → Actions → New repository secret**: name `RENDER_DEPLOY_HOOK`, value = that URL.
   - Done. Every push to `main` now calls the hook and Render redeploys the latest commit automatically (the workflow skips with a notice until the secret exists).

## Run it

```powershell
cd pitpanda-local
python server.py                 # http://localhost:8777 — works immediately, no API key needed
python server.py --demo          # same, plus 3 sample players with fake history
python server.py --port 9000
python server.py --poll-interval 600 --poll-limit 20   # online-status poller (defaults; 0 disables)
python server.py test            # 122 offline self-tests
```

## Multi-source aggregation (works without a key)

Player lookups combine several sources, in order:

| Source | Key needed | What it provides |
| --- | --- | --- |
| **Hypixel API** | yes (free) | Live stats, inventories, loadout, item tracking, online status |
| **PitPanda public API** | no | `/api/bot/profile` (inventories: main, armor, ender chest, stash, well + perks, killstreaks, upgrades, renown shop + stats, progress bars, global rankings), `/api/chattriggers` (prestige history, displays/scammer flags, last logout), `/api/playerDoc` (stats fallback), `/api/leaderboard/<stat>` (global top 100), `/api/position`, `/api/randomplayers` |
| **Mojang API** | no | Username → UUID resolution |
| **Skin providers (13)** | no | Raw skin PNG: Mojang session server → Minetools → PlayerDB → Ashcon → mc-heads → Minotar → Visage → Mineatar → Crafthead → Laby.net → Crafatar → Starlight Skins → mcapi.ca. First valid 64×64 PNG wins and is cached in `data/skins/<uuid>.png` (6h TTL) |
| **Avatar providers (15)** | no | Face image fallbacks in the browser: local `/api/face` first, then mc-heads, Minotar (helm/avatar/skin), Visage, Crafthead, Mineatar (face/head), mc-heads head, Minotar cube, Laby.net head, PitPal face, Crafatar (avatar/render) |
| **Skin & name history (8)** | no | Crafty.gg (`/api/v2/players/<id>`: skins with embedded PNGs + `changed_at`, username history), names.amplitudes.me (`/api/history/<id>`: `skin_history` with texture hashes + dates, `username_history`), Mineskin (`/history/<id>.json`), MinecraftAPI.net (`/v3/profile/<id>`), MCProfiles (`/api/player/<id>`), PitPal (`/api/ign/name-history/<id>`: names; `/api/ign/playtime-history/<id>`: historical stat snapshots imported into the profile's Recent Gains charts), NameMC (attempted; Cloudflare-protected), and this server's own observations. Merged by skin pixel-content hash; each historical skin is downloadable and rendered as face/body |
| **PitPal public API** | no | Face images, name history, playtime/stat history snapshots (its player lookup needs a client token, so it is not used as a stats source) |

- **No key:** lookups fall back to PitPanda's public cache automatically — stats, inventories, ender chest, stash/well, loadout, prestige history, global ranks, scammer flags and nonce-based item tracking all work keyless. Profiles show a "PitPanda public API" source notice. Players not in PitPanda's cache need a Hypixel key for live data.
- **With a key:** live Hypixel data is enriched with PitPanda's global ranks and scammer flag, and cached as `source: hypixel`.
- **Leaderboards** have a toggle: *Local cache* (players you've looked up) vs *🌍 Global (PitPanda)* — top 100 global players for 41 stats, keyless. The home page falls back to global top lists when the local cache is empty.
- **Random player** works with an empty cache via PitPanda's random players.

Add a Hypixel API key for full data:

- **In the UI:** Settings → paste key → Save (stored in `data/config.json`), or
- **CLI:** `python server.py --key YOUR_KEY`, or
- **Env:** `set HYPIXEL_API_KEY=YOUR_KEY`

Get a free key at <https://developer.hypixel.net/> (create an app → API key).

## Features

- **Player search** — username or UUID; resolves via Mojang, fetches Hypixel `/v2/player` + `/v2/status`, caches for 10 minutes. Live autocomplete dropdown from cached players; press `/` to focus search.
- **Profile page** — rank/prefix, level + prestige badge, gold, playtime, online status, last seen, bounty (with bump count), prestige XP/gold progress, highlights strip, full stats table (combat, economy, progression, misc).
- **Inventories** — parses the gzipped NBT from Hypixel (`inv_contents`, `inv_armor`, `inv_enderchest`, `item_stash`, `mystic_well_item/pants`) or uses PitPanda's `bot/profile` inventories; renders Inventory (with hotbar moved to bottom), armor, ender chest, stash and mystic well; hover tooltips render Minecraft `§` color codes; click any item for a detail popup with a "Find similar items" button.
- **Real Minecraft item textures** — items are drawn with the sprite atlas from the open-source PitPanda frontend (`static/imgs/blocks_items.png`, `blocks_items_potions.png`, `188.png`, `298-301.png`, mapped by `static/itemStyles.css`): swords, bows, armor, colored leather armor (dyed via `display.color` / meta), Tier III colored pants (e.g. `item_300_FFFF55` Yellow Pants, `item_300_FFAA00` Gold Pants), potions, heads, blocks, etc. Unknown items fall back to an emoji icon.
- **Loadout tab** — equipped perks and killstreaks (names, descriptions, kill intervals) from the Pit tables, plus Renown Shop unlocks.
- **Prestige tab** — timeline of completed prestiges with dates, gold earned per run, and unlocks.
- **Leaderboard Positions card** — your rank/percentile vs every player cached on this server (kills, K/D, streak, lifetime gold, playtime, XP, renown, tier IIIs, bounty, level, prestige).
- **Recent Gains + sparklines** — every lookup stores a snapshot in SQLite; the profile shows "+X kills / +Y gold / +Z XP since last refresh" and small charts of kills, lifetime gold, and XP over time.
- **Stat Card** — generates a shareable 900×430 SVG card (`/api/card/<name>.svg`) with name, level, kills, K/D, streak, lifetime gold, playtime, bounty; view in a popup and download.
- **Compare Players** — `#/compare?a=Name1&b=Name2` (or the ⚖ Compare button on a profile) puts two players head-to-head across 25 stats with the winner highlighted.
- **Export JSON** — download the processed player object from a profile.
- **Leaderboards** — 47 stats, computed from players cached locally, with pagination; home page shows Top Killers and Top Lifetime Gold.
- **Mystic Item Search** — searches cached mystic items by enchant, item name, nonce, or owner, with item-type (sword/bow/pants/other) and minimum-tier filters.
- **Find Similar Items** — similarity means the *exact same enchantments and tiers* (e.g. McSwimmer III + Assassin III). Searches the local cache **and** PitPanda's global mystic database (`/api/itemsearch/<enchant><tier>,...`) with owner names resolved via Mojang; shows local close matches (same keys, different tiers) separately. Enchants are parsed from item lore using the pitmaster mystic table when an API only provides lore.
- **Skin history tab** — aggregates every skin a player has been seen wearing (Crafty.gg, Mineskin, MinecraftAPI.net, MCProfiles, NameMC attempt, local observations): body/face renders per skin, first seen, applied/changed date, last seen, estimated time worn, source chips, download buttons, plus name history with dates. Skin creators are not published by these APIs (noted in the UI).
- **UUID formats** — profile card with dashed, undashed, uppercase variants, Bukkit `OfflinePlayer:` and the NBT `[I; ...]` int-array form, each with a copy button.
- **Display modes: Names / Tags / Obscure** — a top-bar "Display:" switch controls the whole page (persisted in localStorage), and a permanent bar under the header spells out exactly what the current mode does and how to change it per page or per card. Modes: **Names** (default) shows player names + skin faces + nonces; **Tags** replaces names with short UUID tags (`#57f83d34`) and hides faces/skins; **Obscure** covers names, skins, faces and nonces with blocks. Every item card (similar items, item search, tracking rows, item history rows, passport) also has its own 👁 button to cycle its display mode independently of the page.
- **Similar-item cards** show the owner's face + name, nonce, last seen, a 📜 Item history button (passport) and a per-item 👁 mode button. Owner names are resolved through Mojang → Crafty → PlayerDB and cached.
- **Item Tracking / passports — ALL items, not just mystics** — mystic items are tracked per Nonce in `item_events` (first sighting, ownership changes when the nonce appears on a different player between lookups, and modifications with a line-by-line diff). **Regular items** (iron helmets, boots, potions, blocks, etc.) have no nonce, so they get a synthetic key `p:<itemId>:<meta>:<lowercase name>` and are tracked per player: first seen, last seen, inventory slot, count/lore changes, and every cached player seen with that item type. Every item popup, item-search card, similar-item card and the Item History tab now links to an item passport; the passport explains whether it is a mystic (nonce) or regular (type-keyed) item. Each nonce gets a passport page (`#/item/<nonce>`) with current holder, known owners, first/last seen, and timeline; a "currently appears in multiple inventories" warning flags nonces held by more than one cached player. `#/tracking` lists recent events with filters; the home page shows recent item activity; profiles get an **Item History** tab and item popups link to the passport.
- **Real player skins** — `/api/skin/<uuid>.png` fetches the current skin through a 12-provider chain (Mojang session server first, then JSON/PNG mirrors) and caches it locally; `/api/face/<uuid>.png` and `/api/body/<uuid>.png` are rendered server-side from that PNG (pure-Python PNG decoder/encoder, no dependencies). Profiles show a full-body skin card with a "View skin" popup (body render + raw 64×64 texture + provider used + downloads); every avatar tries the local face render first and falls back through 12 external avatar services.
- **Online sessions** — every lookup records the player's online state, and a background poller (default every 600s, up to 20 recently tracked players) checks tracked players via Hypixel `/v2/status` (if a key is set) or PitPanda's `bot/profile`. Sessions are stored in `presence_sessions` / `presence_state`: the profile's **Sessions** tab lists every tracked session (start, end, duration, source, ongoing) with total tracked online time, and the status card shows last online / tracked session count. Hypixel has no login-history API, so only sessions observed from tracking start are recorded.
- **Seed Tools (`#/tools`)** — a Chunkbase launcher: enter your seed, platform/version, dimension and coordinates once, and every one of Chunkbase's 39 apps (Seed Map, Seed Finder, Biome, Slime Chunk, Stronghold, Nether Fortress, End City, Village, Mansion, Monument, Ancient City, Trial Chamber, Bastion, Ruined Portal, Buried Treasure, Shipwreck, Ocean Ruin, Desert/Jungle Temple, Witch Hut, Igloo, Pillager Outpost, Mineshaft, Dungeon, Cave, Ravine, Amethyst Geode, Fossil, Trail Ruins, Abandoned Camp, Desert Well, Lava Pool, Ore Vein, End Gateway, Enchanted Golden Apple, Slime Seed Finder, Spawn Chunks Reader, Superflat Generator, Block Compendium) opens in a new tab with your seed pre-filled (Chunkbase sends `X-Frame-Options: deny`, so apps open in a new tab rather than embedded). Backup seed tools are listed too (MCSeedMap.net, Seedmap.app, MCSeedMap.com, Cubiomes Viewer web/GitHub, Amidst). Includes an **offline Local Slime Chunk Finder** (Java Random algorithm in BigInt) with a 17×17 chunk grid and nearest-chunk list.
- **Global search (`#/search`, top search bar)** — searches everything at once: players (cached matches + "Look up player" button), every item in cached inventories (mystics and regular items like bread/iron boots/diamond chestplate), enchantments (smart parsing: `exe` → Executioner, `tier 3 exe` → Executioner III, slang aliases), leaderboards and pages. Filters: optional player, enchant tier, min/max enchant count, min/max **tokens** (sum of enchant tiers — max 8 on normal Tier III, explained in a tooltip), item type, rare-enchants-only. Result cards show tokens, enchant count, RARE! chip, owner face+name, item history and per-item display-mode buttons.
- **Price Check & Pit Slang (`#/prices`, nav "Price Check")** — **cross-referenced price items**: every quote for an item from every source is grouped in one card, newest first, each quote showing the price, who said it (guide/forum user/wiki), the source name, the date, and an "Open source ↗" link; the newest quote is tagged "latest" (38 items / 97 quotes). Covers pure items, ghelm, feathers, gems, cactus, water, top mystic enchants...; 23-term Pit slang glossary (water = IRL money, pure = fresh/PB/vile/feathers/cactus/gems, PB, stack, tokens, gemmed, RARE!, exe, perun, cf, moct, rgm, dag, mlb, telebow, pcts, ghelm, cac, fedur, sharked...); 15 sources with links; recent PitPal trade listings (live feed, keyless); big IRL-trading warning (bannable + scam risk). Item popups have a 💰 Price check button.
- **Leaderboards everywhere** — home mini leaderboards are scrollable (10 rows), their titles are links to the full leaderboard, each has a "Show:" dropdown to choose which stat is displayed (saved as `pt_home_lbs`), a "View full leaderboard →" button, and player names are styled as links with a ↗ hint ("Click a player name to open their profile"). The leaderboard page groups stats into Combat / Economy / Items & Resources / Activity & Misc, has Local cache vs 🌍 Global (PitPanda) scope, and a 25/50/100 rows-per-page selector.
- **Owner history chain** — item popup "Owners tracked" is a collapsible dropdown listing owners in order (first seen → latest/current) with first/last-seen timestamps, event counts and clickable names; the passport's Known Owners list shows the same ordered chain with timestamps.
- **Skin history reliability** — sources are fetched in parallel (~2–3s instead of ~10s), the tab retries network failures and shows a Retry button instead of a raw "Failed to fetch".
- **Privacy & browser storage (Settings)** — full disclosure of every localStorage key (`pt_display_mode`, `pt_tools`, `pt_prefs_enabled`), a "Store my preferences in this browser" checkbox (on by default; turning it off stops all reads/writes and deletes stored values), a "Clear saved preferences now" button, and a footer notice linking to Settings.
- **Item passport clarity** — regular items no longer show the scary "same nonce on multiple players" warning; instead an info box explains that any number of players can own the same regular item and defines "cached players". Mystic duplicate-nonce warnings explain what a nonce is. Item changes render as a **Before → After** table (item name, lives, each enchant's tier change, added/removed enchants) with an optional collapsible full-lore diff.
- **Enchant Guide (`#/enchants`)** — all 154 Pit enchants from the pitmaster table with full per-tier descriptions (I / II / III), RARE! flag, item type/pool, classes and slang aliases; mechanics cards for **tokens** (sum of enchant tiers; T1 1–2, T2 1–2, T3 1–4, max 8), Mystic Well costs, gemming, RARE! prefixes, re-enchanting and per-pool notes. Filters: search, item type/pool, RARE!-only. Item popups have **✨ Possible enchants** (jumps to the guide filtered to that item's pool) and, for enchanted items, **📈 Enchant history** (every enchant set the item has had, newest first, from tracked lookups).
- **Currency comparison table (`#/prices`)** — 28 rows comparing gold / vile / fresh pants / PB / water (USD) across everything: vile, fresh pants, PB, stack, water, fresh sword/bow, sewer/aqua/dark/rage fresh pants, aqua/dark/rage PBs, feathers, funky feather, gems, cactus, ghelm, mini cake, hidden jewel pants/sword, archangel chestplate, armageddon boots, bread, sewer rubbish, fish, milk/worm/aegis — each with ranges, notes and clickable source links; plus **fixed NPC shop prices**: Mystic Well table, perks (gold costs), killstreaks (gold costs), renown upgrades (renown costs per tier) from pitmaster.
- **GitHub Pages static build (`docs/`, `build_pages.py`)** — `python build_pages.py` builds a static version deployed at https://bountyhuntercrypto.github.io/PitTool/ using `static/static-api.js` (intercepts `/api/*` and serves bundled prices/enchants JSON + live PitPanda API + Crafty.gg skin history via CORS-enabled endpoints, with client-side canvas face/body skin renders). Player lookup, global leaderboards, similar items, skin history, price check, currency table, enchant guide, seed tools and the offline slime finder work on GitHub Pages; local-only features (item tracking DB, local cache, inventory-wide global search, Hypixel API key) need the Python server.
- **Item pricing everywhere** — every item hover tooltip shows a pricing line (vile / PB / water equivalents for the base item + matched enchant prices); every item popup has a **💰 Pricing** section with the currency values (gold / vile / fresh pants / PB / water), latest quote per base item + enchant (speaker, source, date, “Open source ↗”) and a **💰 View prices** button that opens Price Check filtered to that item; item cards in Similar Items / Global Search / Item Search show a price line + **💰 View prices** link. Matching uses the item's base type (sword, bow, regular/sewer/aqua/dark/rage pants, ghelm, archangel, armageddon, jewel, bread, vile, cactus, gems, feathers, mini cake, PB…) plus any enchant price entries (single enchants and combos like Sweaty III + Critically Funky III, Regularity III + Solitude III, etc.).
- **Price search fixed** — searches now match item names/aliases/categories first (exact phrase, then tokens) and only fall back to quote text when no name matches, so `vile` returns only the Chunk of Vile entry (+ Vile glossary term), `exe 3` returns Executioner III (plain), `sweaty cf` returns the Sweaty + CF combo, `bread` returns Bread, etc.
- **Global Search includes prices, glossary & currencies** — searching anything now also shows 💰 Price guide matches (latest quote, source, speaker, date, link + “All quotes & currency values →”), 📖 Pit slang glossary matches, and 💱 currency rows (gold/vile/fresh/PB/water) — e.g. `vile`, `fresh sword`, `exe`, `water`, `pants` all surface the relevant pricing info.
- **Players hub (`#/players`, nav “Players”)** — everything PitPal's player page offers, improved: player search with PitPal autocomplete (+ local fallback), **⭐ Favorite accounts** and **🕘 Recent searches** stored locally in the browser (no login needed, covered by the privacy opt-out), **🟢 Active Players** (random high-XP Pit players from PitPal with faces, level and pure: vile/cactus/feathers/gems + Shuffle), **recently looked up on this site**, the global **📅 The Pit this year** stats (players this year, total players, wipes this year, resources lost to wipes) and the latest wipe.
- **Year in the Pit (`#/wrapped`)** — Pit Wrapped-style recap: global yearly stats + per-player recap built from our data (playtime, kills, K/D, K+A/D, XP, lifetime gold, best streak, renown, contracts, Tier III mystics, mystic items held, enchant tokens, RARE! enchants, tracked sessions/time, bounty), favourite enchants, and PitPal year rankings (kills/playtime/XP rank among players this year). Linked from the Players hub and every player profile (📅 Year in the Pit + ☆ Favorite buttons).
- **PitPal proxy endpoints** (`/api/pitpal/active`, `/api/pitpal/autocomplete`, `/api/pitpal/wrapped-stats`, `/api/pitpal/latest-wipe`, `/api/pitpal/wrapped?uuid=`) — PitPal only allows CORS from its own origins, so the Python server and the Cloudflare Worker proxy these; the static GitHub Pages build explains that they need the full backend.
- **Button help tooltips** — every button, tab, link button, select and input has a hover description (custom tooltip), e.g. JSON explains exactly what file it downloads. Applied automatically after every render.
- **Settings** — save the Hypixel API key locally; demo-mode status.

## Layout

```
pitpanda-local/
  server.py          # HTTP server, API, NBT parser, stat processing, SQLite cache, demo data, tests
  static/
    index.html
    style.css
    itemStyles.css   # item id/meta -> atlas sprite mapping (from the open-source PitPanda frontend)
    imgs/            # blocks_items.png sprite atlas + potion/leather sprites
    app.js           # vanilla JS SPA (hash routing)
  data/
    skins/           # cached raw skin PNGs fetched from the provider chain
  data/
    pitmaster.json   # level/prestige tables + rank/leaderboard metadata (from the open-source PitPanda)
    pitpanda.db      # created on first run: cached players + indexed mystics
    config.json      # created when you save an API key (don't commit this)
```

## API (local)

| Endpoint | What it does |
| --- | --- |
| `GET /api/info` | key/demo status, cached counts |
| `GET /api/player/<name-or-uuid>[?refresh=1]` | processed player data + history + leaderboard positions |
| `GET /api/leaderboard?stat=kills&page=1&per_page=25` | leaderboard from cache (`&scope=global` → PitPanda global top 100) |
| `GET /api/items?q=gamble&type=sword&tier=3&limit=60` | mystic item search (type: sword/bow/pants/other, tier = min enchant tier) |
| `GET /api/search?q=pit` | cached player autocomplete |
| `GET /api/card/<name-or-uuid>.svg` | shareable SVG stat card |
| `GET /api/skin/<uuid>.png[?refresh=1]` | raw skin PNG (multi-provider, cached) |
| `GET /api/face/<uuid>.png` | 64×64 face render (base + hat overlay) |
| `GET /api/body/<uuid>.png` | 96×192 front-facing body render |
| `GET /api/skininfo/<uuid>` | which provider supplied the skin + dimensions |
| `GET /api/skinhistory/<uuid-or-name>[?refresh=1]` | aggregated skin + name history with timestamps and sources |
| `GET /api/skinhash/<hash>.png` / `facehash` / `bodyhash` | historical skin PNG and renders |
| `GET /api/similar?e=key:tier,key:tier&nonce=...` | exact-enchant similar items (local + PitPanda global DB) |
| `GET /api/item/<nonce>` | item passport: timeline, owners, current holders |
| `GET /api/tracking?type=owner_change&limit=50` | recent item events (first_seen / owner_change / state_change) |
| `GET /api/recent?limit=12` | recently cached players |
| `GET /api/random` | random cached player |
| `POST /api/config` `{"api_key": "..."}` | save Hypixel key |

## Notes / limitations

- The original site also had Discord bot integration, scammer flags / Trade Center plaques, leaderboard positions, image generation and a global indexer. This local remake focuses on the core stats site: profiles, inventories, leaderboards, and item search.
- **Sources that could not be used automatically** (tested 2026-12-25): NameMC (Cloudflare challenge), Plancke (403 Cloudflare), namet.ag / PitMart (403), mcprofile.io (503), r3born.gay (unreachable), 25karma (uses Hypixel API key server-side), mcuuid.net (HTML form only), skinmc.net / minecraft-statistic.net / mcchecker.net (no per-player API), PitPal player lookup (requires client token; its keyless endpoints are used instead).
- **Item history is observation-based, not a trade log.** The Hypixel API exposes no trade or creation records, so the tracker can only record what it sees when a player is looked up: the first cached player seen holding an item, later sightings on other players (ownership changes), and changes to the item's lore/enchants. Exact trade contents cannot be recovered automatically, and "first seen" means first seen by this tracker, not necessarily the creator.
- Hypixel rate-limits API keys (roughly 300 requests / 5 min). Lookups are cached; the Refresh button bypasses the cache.
- Crafatar avatars are used for real players; demo players show a panda placeholder.
- `pitmaster.json` comes from the open-source PitPanda project (`PitPanda/PitPandaFrontend`).
