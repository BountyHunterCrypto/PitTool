# PitTool (PitPanda Local) — Hypixel Pit stats, trading & utility suite

**🌐 Live sites**
- **GitHub Pages (static, always up forever):** https://bountyhuntercrypto.github.io/PitTool/
- **Render (full Python backend, free, kept awake by cron-job):** https://pittool-bountyhuntercrypto.onrender.com
- **Cloudflare Worker + D1 (full JS backend, always on, no sleep — optional deploy):** `https://pittool.<your-subdomain>.workers.dev`
- **📦 Repo:** https://github.com/BountyHunterCrypto/PitTool
- **🔐 Security & privacy guide:** [SECURITY.md](SECURITY.md) — token hygiene/rotation, locking `POST /api/config`, GitHub OAuth allowlist for admin, Cloudflare Zero Trust Access, what's public vs private.
- **⚡ Want your own copy of this whole stack in one click?** Use **[Stackflow](https://github.com/BountyHunterCrypto/Stackflow)** — it creates a new repo from this one, generates strong secrets, enables Pages, creates the Render service + keep-alive cron and deploys the Worker, all from one form or one GitHub Actions run.

A remake of [pitpanda.rocks](https://pitpanda.rocks) — the Hypixel Pit stats site — plus skin/name history, item tracking for **all** items, item passports, similar-item search, price check with sources, currency comparison + calculator, enchant guide, Players hub, Year in the Pit recap, and Chunkbase seed tools.

> Not affiliated with Hypixel, PitPanda, PitPal or Mojang. Stats come from the official Hypixel API (optional key) with keyless fallbacks to PitPanda's and PitPal's public APIs. Community prices are estimates with sources; IRL trading ("water") is against Hypixel rules.

---

## Table of contents

1. [Architecture — how the pieces fit](#architecture)
2. [Repository map](#repository-map)
3. [Features (everything the site does)](#features)
4. [Data sources](#data-sources)
5. [Hosting target 1 — GitHub Pages (static)](#hosting-target-1--github-pages-static)
6. [Hosting target 2 — Render (full Python backend)](#hosting-target-2--render-full-python-backend)
7. [Hosting target 3 — Cloudflare Worker + D1 (always-on full backend)](#hosting-target-3--cloudflare-worker--d1-always-on-full-backend)
8. [Secrets, variables & GitHub Actions workflows](#secrets-variables--github-actions-workflows)
9. [🚀 Stackflow Setup page (`#/setup`) — automate the whole stack](#stackflow-setup-page-setup--automate-the-whole-stack)
10. [Rebuild the whole stack from scratch (checklist)](#rebuild-the-whole-stack-from-scratch-checklist)
11. [Local development](#local-development)
12. [API reference](#api-reference)
13. [Data model & pricing rates (how to update)](#data-model--pricing-rates-how-to-update)
14. [Updating the site after code changes](#updating-the-site-after-code-changes)
15. [Troubleshooting](#troubleshooting)
16. [Privacy & security](#privacy--security)
17. [Limitations / HAVE-NOT](#limitations--have-not)
18. [Credits & disclaimer](#credits--disclaimer)

---

## Architecture

```
                          ┌──────────────────────────────────────────────┐
                          │  static/  — the ONE frontend (vanilla JS SPA) │
                          │  app.js · style.css · itemStyles.css · imgs/  │
                          └───────────────┬──────────────────────────────┘
                                          │ copied by build scripts
        ┌─────────────────────────────────┼──────────────────────────────────┐
        ▼                                 ▼                                  ▼
┌──────────────────┐            ┌────────────────────┐            ┌────────────────────────┐
│ GitHub Pages     │            │ Render (Docker)    │            │ Cloudflare Worker + D1 │
│ docs/ (static)   │            │ Dockerfile         │            │ worker/ (JS backend)   │
│ + static-api.js  │            │ server.py (Python) │            │ + site/ (static assets)│
│ (browser shim:   │            │ SQLite data/*.db   │            │ D1 = serverless SQLite │
│  PitPanda,       │            │ full API + key     │            │ full API (PitPanda     │
│  Crafty, bundled │            │ support            │            │ cache; no Hypixel key) │
│  JSON)           │            │                    │            │ cron every 5 min       │
└────────┬─────────┘            └─────────┬──────────┘            └───────────┬────────────┘
         │                                │                                   │
         └──────────────┬─────────────────┴─────────────────┬─────────────────┘
                        ▼                                   ▼
        ┌───────────────────────────────┐   ┌────────────────────────────────────────┐
        │ Public data APIs (keyless)    │   │ Optional: Hypixel API (key, Python    │
        │ PitPanda · PitPal · Crafty.gg │   │ server only) · Mojang · mc-heads ·     │
        │ names.amplitudes.me · Mineskin│   │ Minotar · Crafatar · Visage · textures │
        │ MinecraftAPI.net · MCProfiles │   └────────────────────────────────────────┘
        └───────────────────────────────┘
```

**Key idea:** one frontend, three backends.

| | GitHub Pages (`docs/`) | Render (`server.py`) | Cloudflare Worker (`worker/`) |
|---|---|---|---|
| Cost | $0 forever | $0 (750 h/month, sleeps 15 min idle) | $0 (100k req/day, never sleeps) |
| Needs a card? | No | No | No |
| Hosting | GitHub CDN | Render Docker | Cloudflare edge + D1 |
| Data layer | Browser: `static-api.js` intercepts `/api/*` → bundled `prices.json` / `enchants.json` + CORS-friendly APIs (PitPanda, Crafty.gg) | Python + SQLite (`data/pitpanda.db`) | JS + D1 (`worker/schema.sql`) |
| Hypixel API key | ❌ | ✅ (optional) | ❌ (uses PitPanda cache) |
| Item tracking / passports / enchant history | ❌ (placeholder only) | ✅ | ✅ (D1) |
| Local-cache leaderboards / recent lookups | ❌ | ✅ | ✅ |
| Global item search (cached inventories) | ❌ (PitPanda global only) | ✅ | ✅ + PitPanda global |
| Global search price / glossary / currency matches | ✅ | ✅ | ✅ |
| Price check, calculator, currency table, enchant guide, seed tools, slime finder | ✅ | ✅ | ✅ |
| Players hub (favorites/recents local; active players + autocomplete + latest wipe + year stats via PitPal) | favorites/recents only (PitPal blocks CORS) | ✅ | ✅ |
| Year in the Pit (`#/wrapped`) | global stats ❌, per-player recap ✅ (from player data) | ✅ | ✅ |
| Skin + name history | Crafty.gg only (client-side canvas renders) | 7 providers | 7 providers |
| Auto-deploy | on push (Pages build) | on push (Render Auto-Deploy + Deploy Hook workflow) | on push (GitHub Actions → wrangler) |
| Stackflow Setup page (`#/setup`) | ✅ works (GitHub API) | ✅ | ✅ |

---

## Repository map

```
pitpanda-local/                         (= repo root, github.com/BountyHunterCrypto/PitTool)
├─ server.py                 Python stdlib HTTP server: all /api/* endpoints, NBT parser, player
│                            conversion, SQLite cache, item tracking, price/enchant data tables,
│                            PitPal proxy, self-tests (`python server.py test` → 135 tests)
├─ static/                   THE frontend (served by every backend)
│  ├─ index.html             app shell: topbar nav, Display switch, global search, tooltip/modal roots
│  ├─ app.js                 vanilla JS SPA (~4k lines): hash router + every page/modal/component
│  ├─ style.css              all styling (dark theme, cards, tables, calculator, setup page…)
│  ├─ itemStyles.css         Minecraft item id/meta → sprite-atlas CSS classes (from PitPanda frontend)
│  ├─ imgs/                  blocks_items.png sprite atlas + potion/leather sprites
│  └─ static-api.js          browser API shim used ONLY by the GitHub Pages build (docs/index.html)
├─ build_pages.py            builds docs/ (Pages): copies static/ → docs/static/, bundles
│                            docs/static/prices.json + enchants.json, injects static-api.js
├─ docs/                     generated GitHub Pages output (index.html, static/*, .nojekyll)
├─ Dockerfile                Render/Railway/HF container: python:3.12-slim, honours $PORT
├─ render.yaml               Render Blueprint: free plan, Docker, health check /, autoDeploy
├─ worker/                   Cloudflare Worker backend (JavaScript ES modules)
│  ├─ index.js               entry: fetch() routes /api/* → api.js, else ASSETS; scheduled() = presence poller
│  ├─ api.js                 all API handlers (player, leaderboard, items, search, tracking, similar,
│  │                         prices, enchants, recent, random, pitpal proxy, images, card)
│  ├─ db.js                  D1 layer: savePlayer, logItemEvents, playerItemHistory, snapshots,
│  │                         positions, presence, importPitpalHistory, read helpers
│  ├─ pitpanda.js            PitPanda public API client + buildPlayerFromPitPanda + PitPal listings
│  ├─ images.js              avatar/body/skin proxies + skin/name history from 7 providers
│  ├─ data.js                bundled enchants/prices JSON imports + enchant index + lore parser
│  ├─ util.js                helpers (stripMc, uuid, json, base64, sha256, png size, hash)
│  ├─ schema.sql             D1 schema (players, items, snapshots, item_events, presence_*)
│  ├─ deploy.mjs             CI deploy script: find/create D1 DB → write wrangler.deploy.toml →
│  │                         apply schema remotely → `wrangler deploy`
│  └─ data/                  generated by build_worker_site.py: enchants.json + prices.json
├─ site/                     generated by build_worker_site.py: Worker static assets (index.html + static/)
├─ wrangler.toml             Worker config: name pittool, assets ./site, run_worker_first /api/*,
│                            cron */5 * * * *, D1 binding DB → pittool-db (placeholder database_id)
├─ build_worker_site.py      builds site/ + worker/data/*.json from static/ + server.py tables
├─ package.json / package-lock.json   devDependency wrangler; scripts worker:dev / worker:deploy /
│                                     worker:db:local / build:worker-site / pages:build
├─ SECURITY.md               step-by-step hardening guide (tokens, OAuth allowlist, Cloudflare Access, rotation)
├─ .github/workflows/
│  ├─ deploy-render.yml      on push to main → POST $RENDER_DEPLOY_HOOK (auto-deploy Render)
│  ├─ deploy-worker.yml      on push to main → build site/data → create D1 if missing → deploy Worker
│  └─ stackflow-setup.yml    dispatched by #/setup → Render API creates the free web service; cron-job.org API creates keep-alive
├─ data/
│  ├─ pitmaster.json         level/prestige tables, 154 mystic enchants, perks, killstreaks, renown, etc.
│  ├─ pitpanda.db            SQLite cache (created at runtime, gitignored)
│  ├─ config.json            saved Hypixel key (created by Settings, gitignored)
│  └─ skins/                 cached skin PNGs + history renders (gitignored)
├─ README.hf.md              Hugging Face Space README (HF Docker now needs PRO — optional)
├─ .dockerignore .gitignore
└─ README.md                 this file
```

---

## Features

### Players & profiles
- **Player search** — username or UUID; Mojang resolution; autocomplete (local cache + PitPal autocomplete on the Players hub); press `/` to focus the top search box.
- **Profile page** — rank/prefix, level + prestige badge, gold, playtime, online status, last seen, bounty (+bump count), prestige XP/gold/renown progress bars, highlights strip, full stats table, global ranks (PitPanda), scammer flag, Discord tag, UUID formats card (dashed / undashed / uppercase / Bukkit / NBT int-array, all copyable).
- **Inventories** — main (hotbar moved to bottom), armor, ender chest, stash, mystic well; **real Minecraft item textures** from the sprite atlas (swords, bows, armor, dyed leather, Tier III colored pants, potions, heads, blocks); hover tooltips with Minecraft `§` colors + **pricing line**; click any item for the item popup.
- **Loadout / Prestige / Recent Gains** — equipped perks, killstreaks, upgrades, renown unlocks; prestige timeline; "+X kills / +Y gold / +Z XP since last refresh" + sparklines from stored snapshots.
- **Compare Players** (`#/compare?a=&b=`) — 25 stats head-to-head.
- **Stat Card** (`/api/card/<name>.svg`) — shareable 900×430 SVG, view + download.
- **Export JSON** — download the processed player object.
- **Online sessions** — lookup-time presence + background poller (Python: `--poll-interval`, default 600 s; Worker: cron every 5 min); Sessions tab with start/end/duration/source/total tracked time. Hypixel exposes no login history, so only observed sessions exist.
- **Skin history tab** — Crafty.gg, Mineskin, MinecraftAPI.net, MCProfiles, names.amplitudes.me, PitPal (names), Mojang (current), NameMC attempt; merged by skin pixel hash; body/face renders, first seen, changed date, estimated time worn, sources, download; name history with dates. Python renders server-side; Worker sends raw skins and the frontend renders faces/bodies on canvas.

### Items, tracking & search
- **Mystic Item Search** (`#/items`) — cached items by enchant, name, nonce, owner; item-type + min-tier filters.
- **Find Similar Items** (`#/similar`) — exact same enchants & tiers (local cache + PitPanda global item index, owner names resolved); "same enchants, different tiers" close matches.
- **Item tracking for ALL items** — mystics per nonce (`item_events`: `first_seen`, `owner_change`, `state_change` with Before→After diff + plain-English explanation); regular items keyed `p:<itemId>:<meta>:<lowercase name>` per player (first/last seen, slot, count/lore changes, every cached player seen with it).
- **Item passport** (`#/item/<key>`) — current holder, owner chain with timestamps, timeline, multi-holder warnings, regular-item info box.
- **Item Tracking feed** (`#/tracking`) — recent events with type filter.
- **Global search** (`#/search`, top bar) — players, all cached items, enchants (smart parsing: `tier 3 exe` → Executioner III, slang aliases), **💰 price guide matches**, **📖 glossary matches**, **💱 currency rows**, leaderboard stats, pages. Filters: player, tier, min/max enchants, min/max tokens, item type, rare-only.
- **Enchant Guide** (`#/enchants`) — all 154 Pit enchants with per-tier descriptions, RARE! flag, type/pool, classes, slang; mechanics cards (tokens, Mystic Well costs, gemming, RARE! prefixes, re-enchanting, pools); search + type + rare filters. Item popup → **✨ Possible enchants** and **📈 Enchant history**.

### Pricing (everything priced, with sources)
- **Price Check & Pit Slang** (`#/prices`) — 38 price items / 97 quotes cross-referenced from 15 sources; every quote shows price, speaker, source, date, note, "Open source ↗"; newest quote tagged latest; 23-term glossary; IRL-trading warning; live PitPal trade listings.
- **Search is name-first** — `vile` → only Chunk of Vile (+ Vile glossary); `exe 3` → Executioner III (plain); `sweaty cf` → Sweaty + CF combo; `bread` → Bread; quote text only searched when no name matches.
- **Currency comparison table** — 28 rows comparing gold / vile / fresh pants / PB / water (USD) for vile, fresh pants, PB, stack, water, fresh sword/bow, sewer/aqua/dark/rage pants, aqua/dark/rage PBs, feathers, funky feather, gems, cactus, ghelm, mini cake, hidden jewel pants/sword, archangel, armageddon, bread, sewer rubbish, fish, milk/worm/aegis — with notes + source links.
- **🧮 Price calculator** — default **1 vile**, editable **Amount** box + **searchable Unit picker** (type `rage`, `dark`, `pb`, `gold`, `water`, `fresh`, `aqua`, `sewer`, `stack`, `gems`…), quick-example buttons, instant results: Gold, Water (USD), Pure/fresh pants, Vile, PB, Stack, Rage pants, Dark pants, Aqua pants, Sewer pants, Fresh sword, Fresh bow, Cactus, Feathers, Gems, Ghelm + "All units" table, each with typical value, low–high range and the math shown.
- **🔁 Quick conversions** — auto-generated cards: `1 Fresh pants = 2–4 vile ≈ 0.1–0.22 PB ≈ $0.13–0.36`, `1 vile buys 0.25–0.5 fresh pants`, `$1 buys 11–16 vile · 2.75–8 fresh pants · 0.55–0.89 PB`, `1 rage pants = 17 vile`, `1 dark pants = 4–5 vile`, etc.
- **Item pricing everywhere** — hover tooltip price line; item popup **💰 Pricing** section (currency table for the base item + latest quote per matched enchant + source links + "View all quotes →") and **💰 View prices** button; item cards (similar/search/items) show price line + **💰 View prices** link. Matches base item type + enchant entries (single and combos).
- **Fixed NPC prices** — Mystic Well table, 28 perks, 32 killstreaks, 64 renown upgrades (gold/renown costs).

### Players hub & Year in the Pit (PitPal-style, improved)
- **Players hub** (`#/players`, nav "Players") — search with PitPal autocomplete, **⭐ Favorites** + **🕘 Recent searches** (local browser storage, no login, covered by privacy opt-out), **🟢 Active Players** (random high-XP PitPal players with face/level/pure + Shuffle), recently looked up on this site, **📅 The Pit this year** (players this year, total players, wipes, resources lost, latest wipe).
- **Year in the Pit** (`#/wrapped?q=<player>`) — global yearly stats + per-player recap (playtime, kills, K/D, K+A/D, XP, lifetime gold, best streak, renown, contracts, Tier III mystics, mystic items held, tokens, RARE! enchants, sessions/time, bounty), favourite enchants, PitPal year rankings (#rank of players this year).
- Profile buttons: **☆ Favorite**, **📅 Year in the Pit**, **🔫 Quakecraft stats**.

### Game selector: every Hypixel game (keyless via Crafty.gg)
- **Choose your game** — top-bar dropdown (`#gameSelect`, saved as `pt_game`) lists **Pit, Quakecraft + 23 more Hypixel games/scopes**: Bed Wars, SkyWars, Duels, Murder Mystery, Build Battle, UHC Champions, Speed UHC, Mega Walls, Blitz Survival Games, TNT Games, Cops and Crims, Smash Heroes, Warlords, Wool Wars, Arcade, Arena Brawl, Paintball, Turbo Kart Racers, VampireZ, The Walls, Crazy Walls, SkyClash and **Network (all games)**. Home has big **Pit** + **Quakecraft** cards and a **Browse all 25 Hypixel games →** button (`#/games`, nav **Games**). The top-bar search, hero search, autocomplete and player links follow the selected game; switching while on a player carries the player across between `#/players/<player>`, `#/quake/<player>` and `#/game/<slug>/<player>`. Nav has **Quakecraft** and **Games** links.
- **Generic game tracker** (`#/game/<slug>`, `#/game/<slug>/<name-or-uuid>`) — works for **all 25 games keylessly** using [Crafty.gg](https://crafty.gg/hypixel)'s public API (`/players/{ident}`, `/players/{uuid}/hypixel/games/{slug}`, `/players/{uuid}/hypixel`, `/players/{uuid}/hypixel/status`, `/players/{uuid}/hypixel/leaderboards`, `/hypixel/boards`, `/hypixel/boards/{scope.stat}?page=N`):
  - **Keyless stats** — renders whatever Crafty returns per game: top-level stats, every mode (`modes` array: solo/doubles/threes/fours, SkyWars modes, Duels modes + counters, Murder Mystery roles, etc.), counters, nested sections/maps (Arcade Zombies maps, TNT sub-modes, UHC, etc.), and an **ALL stats** view with every field + raw Hypixel JSON when a key is present.
  - **Leaderboards** — all available Crafty boards per game (e.g. Bed Wars 34 boards: star, wins, final kills, FKDR, WLR, beds, mode wins; SkyWars 25; Duels 28; Murder Mystery 22; Arcade 29; etc.), 50 players per page, Prev/Next, guild + network level, click any player to open their stats + tracking.
  - **Global rankings card** — `#position of out_of`, value and gap to the player ahead for every board in that game's scope.
  - **Tracking for every numeric stat** — flattens Crafty's stats recursively (e.g. `modes.solo.kills`, `modes.doubles.counters.blocks_placed`, `zombies.maps.dead_end.downs`) and stores snapshots per game (`game_snapshots` in SQLite / D1; `pt_game_snaps` in localStorage on static Pages). Pick any stat to chart, first → latest, change, last change, snapshot table + every-stat-over-time table. Tracked players (`pt_game_watch`), recent lookups (`pt_game_recent`), JSON export.
  - **Optional Hypixel API key** — adds the raw Hypixel `stats.<GameType>` object for the selected game (and raw network stats for `network`). If the key fails, the page falls back to keyless Crafty.gg data with a warning.
  - **Demo mode** (`--demo`) still seeds Pit + Quakecraft demo players; all other games use live Crafty.gg keyless data.
  - **Known limits needing a Hypixel API key:** SkyBlock profiles/stats, guild lookup, boosters, player counts, watchdog/punishment stats, official Hypixel leaderboards, and the complete raw `stats` object for each game (Crafty's keyless subset covers all game pages + leaderboards/rankings). See the blockers list in the final report.
- **Quakecraft tracker** (`#/quake`, `#/quake/<name-or-uuid>`) — **keyless by default via [Crafty.gg](https://crafty.gg/hypixel/quakecraft)** (their public API, the same data their Quakecraft site shows), with an **optional Hypixel API key** for the complete raw `stats.Quake` object:
  - **Keyless Crafty.gg data (no key needed on any backend):** solo/teams wins, kills, deaths, headshots, killstreaks, K/D, kills/shot, headshot %, coins, godlikes, dash cooldown, trigger seconds, highest killstreak, kill prefix — mapped onto Hypixel `stats.Quake` field names (`wins`, `kills`, `deaths`, `headshots`, `killstreaks`, `kills_per_shot`, `wins_teams`, …, `godlikes`, `dash_cooldown`, `trigger_seconds`, `highest_killstreak`, `kill_prefix`). Stats that need a Hypixel key show `—` with a note explaining how to unlock them.
  - **Quakecraft leaderboards (keyless, Crafty.gg):** 8 boards — **Kills, Wins, Headshots, Killstreaks, Highest Killstreak, Godlikes, Coins, Deaths** — top 50 per page with Prev/Next, guild, rank, network level; click a player to open their stats + tracking. **Global Quakecraft rankings** card on every player: `#position of out_of`, value, gap to the player ahead, for every board they rank on (e.g. Govo: Wins #1 of 46,978 · Kills #2 of 135,905 · Headshots #3 of 78,226 · Coins #9 of 298,135).
  - **Optional Hypixel key — full raw `stats.Quake`:** Solo / Teams / Solo Tournament cards with wins, kills, deaths, K/D, killstreaks, headshots, headshot % of kills, shots fired, accuracy, distance travelled, deathmatch kills; **map votes** (`votes_Apex` … `votes_Sero`), **cosmetics & settings** (barrel/case/killsound/muzzle/sight/trigger/beam/hat/armor/boots/leggings/packages/instantRespawn/…), messages, weekly/monthly kills, time attack kills, and any other raw field Hypixel adds. If a key is present but fails, the page falls back to Crafty.gg keyless data with a warning.
  - **Derived stats:** overall wins/kills/deaths/K/D, solo/teams/tournament K/D, overall + per-mode accuracy (from `kills_per_shot` when shots fired is unavailable), headshot % of kills and of shots, overall killstreaks, highest killstreak, godlikes, distance, coins, weekly/monthly kills (A+B), time attack kills — unavailable values show `—`.
  - **Stat tracking for every numeric stat** — every lookup / Refresh stores a snapshot (`quake_snapshots` in SQLite / D1; `pt_quake_snaps` in localStorage on static GitHub Pages). Pick **any** stat to chart over time; see first snapshot → latest, change since first, last change, a sparkline, snapshot history table (kills/wins/headshots/coins/K/D + per-snapshot deltas) and a table of **every stat over time**. Tracked players list (`pt_quake_watch`), recent Quakecraft lookups (`pt_quake_recent`), demo Quakecraft players in `--demo` (`PitPandaFan`, `DemoKnight`, `MysticCollector`).
  - **Key sources:** keyless Crafty.gg works everywhere (local server, Render, Worker, static Pages — Crafty allows browser CORS). Optional Hypixel key: local server/Render → Settings (`data/config.json`) or `HYPIXEL_API_KEY` env; Cloudflare Worker → `HYPIXEL_API_KEY` secret; static GitHub Pages → browser-only key (`pt_hypixel_key`, sent only to `api.hypixel.net`). Pit data stays keyless via PitPanda.

### Other
- **Leaderboards (infinite / lazy-loaded)** — local cache + **live global leaderboard from PitPanda, paginated 100 players per page via `?page=N`** (page 0 = ranks 1–100, page 120 = ranks ~11,901–12,000, page 2000+ works → hundreds of thousands of players). Prev/Next, **Jump to page #** box, 25/50/100 rows per page, 47 stats grouped; pages are cached 10 min (Python) / 5 min (Worker edge cache) and 429s fall back to stale cache or a Retry button. **🔎 Find a player's rank** looks up ANY player (IGN/UUID) for the selected stat: PitPal `leaderboard-positions` gives the exact global rank + all ~56 tracked stat ranks, with a PitPanda page binary-search fallback for stats PitPal doesn't index (e.g. Tier III mystics) — verified: ElReyCurro = Kills #3,833 (71,764) · Playtime #3,687 · Tier III Mystics #1,054. Home mini leaderboards have per-slot stat dropdowns (saved `pt_home_lbs`).
- **Display modes: Names / Tags / Obscure** — global top-bar switch (persisted) + per-item 👁 button; explainer bar under header.
- **Button help tooltips** — every button/select/input gets a hover explanation automatically (`annotateHelp` + `HELP_TEXT`).
- **Privacy & browser storage** — Settings discloses all localStorage keys (`pt_display_mode`, `pt_tools`, `pt_prefs_enabled`, `pt_home_lbs`, `pt_favorites`, `pt_recent_players`, …), opt-out checkbox (deletes stored values), clear button.
- **Seed Tools** (`#/tools`) — 39 Chunkbase apps with seed pre-filled (open in new tab; X-Frame-Options deny), backups (MCSeedMap.net, Seedmap.app, MCSeedMap.com, Cubiomes Viewer, Amidst), **offline Java slime-chunk finder** (BigInt Random) with 17×17 grid + nearest list.
- **🚀 Stackflow Setup** (`#/setup`) — see [below](#stackflow-setup-page-setup--automate-the-whole-stack).

---

## Data sources

| Source | Key? | Used for |
|---|---|---|
| **Hypixel API** | free key (optional) | Live stats, inventories (gzipped NBT), loadout, online status — Python server only |
| **PitPanda public API** | no | `/api/bot/profile` (inventories, perks, killstreaks, upgrades, renown, stats, progress, rankings, online), `/api/chattriggers` (prestige history, flags, last logout), `/api/playerDoc`, `/api/leaderboard/<stat>`, `/api/itemsearch/<key><tier>,…`, `/api/randomplayers` |
| **PitPal public API** | no (browser CORS blocked → proxied) | `/api/ign/random-high-xp` (active players), `/api/ign/autocomplete`, `/api/ign/wrapped-stats`, `/api/ign/latest-wipe`, `/api/ign/wrapped-year-positions/<uuid>`, `/api/ign/name-history/<uuid>`, `/api/ign/playtime-history/<uuid>`, `/api/ign/face/<id>`, `/api/listings` |
| **Crafty.gg** | no | Skin history (embedded PNGs + dates), username history (CORS-enabled → also works on Pages) |
| **Mojang** | no | Username → UUID, session profile (current skin/name), name→UUID lookups |
| **names.amplitudes.me, Mineskin, MinecraftAPI.net, MCProfiles** | no | Extra skin + name history providers (Worker / Python server) |
| **mc-heads, Minotar, Crafatar, Visage, Crafthead, Mineatar, Laby** | no | Avatar / body / skin image fallbacks (server chain + browser fallback chain) |
| **cron-job.org** | free account | Optional keep-alive ping for Render free (every 10 min) |
| **GitHub / Render / Cloudflare APIs** | user tokens (Setup page only) | Stackflow Setup: Pages, secrets, workflow dispatch, Worker URL |

Blocked / not usable automatically: NameMC (Cloudflare challenge), Plancke (403), namet.ag / PitMart (403), mcprofile.io (503), r3born.gay (unreachable), 25karma (needs server-side Hypixel key), Laby history API (challenge token), PitPal player lookup (client token). No bypass attempted.

---

## Leaderboards, rate limits & where the data really comes from

- **Where PitPanda's data comes from:** PitPanda is open source (`PitPanda/PitPandaProduction`). Its backend keeps a MongoDB of players indexed from the **Hypixel API** (their `indexer/` polls `/v2/player` for tracked players, respecting Hypixel's rate limits) and stores every leaderboard as **Redis sorted sets** (`apiTools/leaderboardGrabber.js` reads `ZRANGE`). So the original source is the official Hypixel API, but the *leaderboard* is PitPanda's own aggregated index — Hypixel's `/v2/leaderboards` needs an API key and does not expose deep Pit stat leaderboards. There is no free public API other than PitPanda that serves ranks beyond the top 100.
- **How PitTool avoids 429s:**
  - **Python server:** every PitPanda leaderboard page (`<stat>:<page>`, 100 rows) is cached in SQLite `lb_cache` for **6 hours**; stale copies (up to 14 days) are served instantly when PitPanda returns 429; a 20 s cooldown stops hammering; requests retry up to 3× with backoff. If a top-100 page can't be fetched at all, the server falls back to **PitPal's leaderboard** for the 5 stats it really supports (kills, deaths, assists, xp, playtime).
  - **Cloudflare Worker:** same logic with D1 `lb_cache` + Cloudflare edge cache (30 min) for PitPanda leaderboard URLs + PitPal fallback.
  - **GitHub Pages:** leaderboard pages are cached in `localStorage` (`pt_lb_v1_<stat>_<page>`, 6 h fresh / 14 days stale, respects the privacy opt-out) so repeat views never hit PitPanda.
  - **Rank lookup** (`/api/leaderboard/player`) uses PitPal `leaderboard-positions` first (one request) and only binary-searches PitPanda pages for stats PitPal doesn't index.
- **Advice:** normal browsing (Next / Jump to page / switching stats) stays well under PitPanda's limits; if you script bulk crawling of thousands of pages, slow it down — or run your own indexer with a Hypixel API key (not included; Hypixel policy forbids proxying/continuous polling at scale).

---

## Storage, scaling & backups

| Store | Free limit | Good for |
|---|---|---|
| **Cloudflare D1** (current Worker DB) | **5 GB**, 5M rows read/day, 100k rows written/day | Players (~10 KB JSON each → tens of thousands of players fit easily), items, item events, snapshots, presence. No realistic limit for a personal/friends Pit tool. |
| **SQLite on Render** | ephemeral (resets on restart/sleep) | Cache only; Render Starter $7/mo + persistent disk $0.25/GB/mo for persistence |
| **Cloudflare R2** | 10 GB storage + free egress (needs card on file) | Skin PNGs / image cache / DB backups (S3-compatible API) |
| **Cloudflare KV** | 1 GB, 100k reads/day, 1k writes/day | Small config/cache blobs |
| **Turso (libSQL)** | 9 GB, 500 databases | SQLite-compatible hosted DB if you outgrow D1 |
| **Neon / Supabase Postgres** | 0.5 GB / 500 MB DB (+1 GB files) | Relational DB if porting the Python server to Postgres |
| **GitHub Releases / repo** | repo 1 GB recommended, release assets 2 GB/file | Downloadable **backups** (e.g. export D1/SQLite dump) and `docs/` Pages hosting |
| **MediaFire / Google Drive / Dropbox** | 10 GB / 15 GB / 2 GB | **Not usable as a live backend**: no server-side API for dynamic app reads/writes (MediaFire has no official public API; Drive/Dropbox need OAuth tokens + CORS-hostile downloads), file-sharing ToS not meant for app databases. Only suitable for manually storing exported backup files. |

- **Where the data lives now:** Worker → D1 `pittool-db`; Render/local → `data/pitpanda.db`; Pages → none (static). Skins/history images are cached in `data/skins/` on the Python server, fetched on demand on the Worker (no image storage used).
- **Multiple accounts:** don't stack free tiers across work/personal accounts to dodge limits (against provider ToS and fragile). Use the free tier of the project you actually deploy, or one paid upgrade if you ever need more. For this app the 5 GB D1 free tier is already far more than enough (50k players × ~10 KB ≈ 500 MB).
- **Backups:** export from D1 with `npx wrangler d1 export pittool-db --remote --output=pittool-backup.sql` (and `sqlite3 data/pitpanda.db .dump` locally), then store the file in a private GitHub repo/Release, R2, or any file host you like (MediaFire is fine for this manual backup use).

---

## Zero-API-key setup (no tokens at all — OAuth + Blueprint only)

You do **not** need any API key/token for a full deployment:

| Piece | Key needed? | Keyless method |
|---|---|---|
| Copy of this repo | No | **Use this template** / Fork on GitHub |
| Static site (GitHub Pages) | No | Settings → Pages → branch `main`, folder `/docs` |
| Full backend + DB (Cloudflare Worker + D1) | **No — zero secrets** | `npx wrangler login` (browser OAuth) → `python build_worker_site.py` → `node worker/deploy.mjs` (creates D1 `pittool-db`, applies schema, deploys) |
| Render Python backend (optional) | No | Blueprint button: `https://render.com/deploy?repo=https://github.com/<you>/<repo>` → **Deploy Blueprint** (rename the `name:` in `render.yaml` first so the globally-unique onrender.com name doesn't collide; Render generates `PITTOOL_ADMIN_TOKEN` itself via `generateValue: true`) |
| Keep Render awake (optional) | No | `keepalive/` Worker with a Cron Trigger: `cd keepalive && npx wrangler deploy` (same OAuth session) — or the cron-job.org dashboard |
| Hypixel live data (optional) | No | Worker backend uses PitPanda's public API; add a free key only for the Python/Render path |

**One command (after `git clone` + `npm ci`, needs Node 22+, Python 3.12+, free Cloudflare account):**

```powershell
# Windows
powershell -ExecutionPolicy Bypass -File .\setup-keyless.ps1 [worker-name]
# macOS / Linux
bash setup-keyless.sh [worker-name]
```

It runs `npm ci` → `python build_worker_site.py` → `npx wrangler login` (if needed) → sets your Worker name in `wrangler.toml` → `node worker/deploy.mjs` and prints your `https://<name>.<subdomain>.workers.dev` URL. No env vars, no tokens. CI auto-deploy can stay keyless too via Cloudflare's Git integration (Workers & Pages → Create → Connect to Git, build `npm ci && npx wrangler deploy` — commit `site/` + `worker/data/` first, or use the `CLOUDFLARE_API_TOKEN` secret from `wrangler login` if you prefer GitHub Actions).

## One-command deploy from `provisioned.json` (`deploy.sh` / `deploy.ps1`)

If you'd rather paste your own keys into a file and run one command (instead of the website):

```powershell
copy provisioned.example.json provisioned.json   # then fill in YOUR keys (never commit this file — gitignored)
powershell -ExecutionPolicy Bypass -File .\deploy.ps1        # Windows
bash deploy.sh                                               # macOS / Linux
```

What the script does, in order:
1. **Verifies tokens before deploying** — Cloudflare token (`/user/tokens/verify`) **and** D1 permission (`/accounts/{id}/d1/database`), plus optional Render (`/v1/owners`) and cron-job.org (`/jobs`) keys; stops with a clear message if invalid.
2. `npm ci` (if needed) → `python build_worker_site.py` → `node worker/deploy.mjs` (creates/reuses D1 `pittool-db`, applies `worker/schema.sql`, deploys the Worker).
3. Sets GitHub Actions secrets (`CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, optional `RENDER_API_KEY`, `CRONJOB_API_KEY`, `HYPIXEL_API_KEY`) when `gh` is logged in → pushes auto-deploy.
4. When `RENDER_URL` is set: deploys the `keepalive/` Worker (`npx wrangler deploy --var TARGET:…`) and creates the cron-job.org keep-alive job if that key exists.

`provisioned.example.json` lists every field: `CLOUDFLARE_API_TOKEN` (required), `CLOUDFLARE_ACCOUNT_ID` (required), optional `RENDER_API_KEY`, `CRONJOB_API_KEY`, `HYPIXEL_API_KEY`, `RENDER_URL`, `WORKERS_SUBDOMAIN`. All accounts/tokens are created by you (free sign-up links in the Stackflow site / README); nothing here auto-creates accounts or uses disposable inboxes.

## Hosting target 1 — GitHub Pages (static)

- Output folder: `docs/` — built by `python build_pages.py` (copies `static/` → `docs/static/`, writes `docs/static/prices.json` + `docs/static/enchants.json`, injects `window.PITTOOL_STATIC = true` + `static/static-api.js` into `docs/index.html`, adds `.nojekyll`).
- `static-api.js` overrides `window.fetch` for `/api/*` and serves: bundled prices/enchants JSON, live PitPanda player builder, global leaderboards, similar items, global search (+ price/glossary/currency matches), price filter, skin history via Crafty.gg (client-side canvas face/body renders). Local-only endpoints return helpful "needs the full backend" errors.
- Enable: repo **Settings → Pages → Build and deployment → Source: Deploy from a branch → Branch: `main`, folder `/docs`** (or let `#/setup` enable it via API).
- Every push to `main` triggers the built-in `pages build and deployment` workflow automatically.
- Custom domain: add in Pages settings (2 free custom domains per Render workspace irrelevant here; Pages custom domains are free).

---

## Hosting target 2 — Render (full Python backend)

- Files: `Dockerfile` (`python:3.12-slim`, `CMD sh -c "python server.py --host 0.0.0.0 --port ${PORT:-7860}"`), `render.yaml` (Blueprint: `type: web`, `runtime: docker`, `plan: free`, `region: oregon`, `healthCheckPath: /`, `autoDeploy: true`, env `HYPIXEL_API_KEY` with `sync: false`).
- **First-time setup (3 clicks):** Render dashboard → **New → Blueprint** → pick the repo → **Apply** → (optional) paste `HYPIXEL_API_KEY` → **Deploy Blueprint**. Service name must be globally unique (`pittool-bountyhuntercrypto`).
- Result URL: `https://pittool-bountyhuntercrypto.onrender.com`.
- Free tier facts: **750 instance hours per calendar month** (resets on the 1st; unused don't roll over; 750 h covers one always-on service: 720 h in a 30-day month, 744 h in a 31-day month), **sleeps after 15 min idle** (wake ≈ 50 s), **ephemeral disk** (SQLite `data/pitpanda.db` + `data/config.json` reset on restart/spin-down; env vars survive), 512 MB RAM, 5 GB bandwidth/month, 500 build minutes/month. Exceeding 750 h suspends free services until next month.
- **Auto-deploy (both options work, pick one or both):**
  - **A — Render native:** service → **Settings → Deploy → Auto-Deploy = `On Commit`** (this is Render's current name for auto-deploy; there is no "Build & Deploy" section anymore — it's split into **Build** and **Deploy** in the right sidebar). Also ensure Render's GitHub app can access the repo (Account Settings → GitHub).
  - **B — Deploy Hook + GitHub Action (works even if A doesn't fire):** Render → service → **Settings → Deploy → Deploy Hook** → copy `https://api.render.com/deploy/srv-…?key=…` → GitHub repo → Settings → Secrets and variables → Actions → secret **`RENDER_DEPLOY_HOOK`** = that URL. `.github/workflows/deploy-render.yml` then POSTs the hook on every push to `main`. (Skips gracefully if the secret is missing.)
- **Keep-alive (optional, Render only):** cron-job.org free account → Create cronjob → URL `https://<your-service>.onrender.com/` → **Every 10 minutes** (`*/10 * * * *`) → GET → no auth/headers/body → timeout 60 s if allowed else 30 s → Save. Uses ~720–744 of the 750 free hours/month. Settings: Notifications all off (keep "job disabled due to failures" on), Advanced defaults, "Treat redirects 3xx as success" off.
- Updating data without restart: nothing to do; push to `main` → Auto-Deploy/hook rebuilds the Docker image (~20–40 s).
- Reset/redeploy: `Manual Deploy ▾ → Deploy latest commit` (service page, top-right) — only needed if you want to force it.

---

## Hosting target 3 — Cloudflare Worker + D1 (always-on full backend)

- Free plan: **100,000 Worker requests/day** (static asset requests are free & unlimited and don't count), **D1**: 5 GB storage, 5M rows read/day, 100k rows written/day, **Cron Triggers** included (used every 5 min for presence polling), **no credit card, no sleeping, no cold starts**.
- Files: `worker/*` (see repo map), `wrangler.toml`, `worker/schema.sql`, `worker/deploy.mjs`, `build_worker_site.py`, `.github/workflows/deploy-worker.yml`.
- **What works:** everything the Python server does except direct Hypixel-API-key lookups (Worker uses PitPanda's public API for players; `POST /api/config` returns a friendly explanation). All D1-backed features work: item tracking/passports/enchant history, snapshots, local leaderboards, positions, presence sessions (+ cron), recent lookups, global search (D1 + PitPanda global index), similar items, prices (bundled + live PitPal listings), enchants, PitPal proxy, images (proxied), skin/name history (7 providers; canvas renders client-side), stat card SVG.
- **One-time setup (or use `#/setup`):**
  1. Create a Cloudflare account → Workers & Pages.
  2. Create an API token: My Profile → API Tokens → Create Token → template **Edit Cloudflare Workers** + permission **Account → D1 → Edit**.
  3. Copy your **Account ID** (Workers & Pages overview, right sidebar).
  4. GitHub repo → Settings → Secrets and variables → Actions → secrets `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` (optional variable `D1_DATABASE_ID` if you created the DB yourself).
  5. Push to `main` or run **Actions → Deploy Cloudflare Worker (PitTool) → Run workflow**.
- What the workflow does: `npm ci` → `python build_worker_site.py` (writes `site/` + `worker/data/*.json`) → `node worker/deploy.mjs` → `wrangler d1 list --json`; creates `pittool-db` if missing; writes `wrangler.deploy.toml` with the real `database_id`; `wrangler d1 execute pittool-db --remote --file=worker/schema.sql --yes`; `wrangler deploy`.
- URL: `https://pittool.<your-subdomain>.workers.dev` (printed in the workflow log; shown on `#/setup` if the Cloudflare API is reachable from the browser).
- **Local Worker dev:** `npm install` → `npx wrangler d1 execute pittool-db --local --file=worker/schema.sql` → `python build_worker_site.py` → `npm run worker:dev` (http://127.0.0.1:8788). `wrangler.toml`'s placeholder `database_id` is fine for local dev.
- **Worker cron:** `[triggers] crons = ["*/5 * * * *"]` → `scheduled()` in `worker/index.js` polls up to 10 recently tracked players via PitPanda `bot/profile` and records presence.

---

## Secrets, variables & GitHub Actions workflows

| Name | Type | Where it goes | Purpose |
|---|---|---|---|
| `RENDER_DEPLOY_HOOK` | secret | GitHub Actions | `deploy-render.yml` POSTs it on push → Render redeploys |
| `RENDER_API_KEY` | secret | GitHub Actions | `stackflow-setup.yml` uses the Render API to **create** (or reuse) the free Render web service |
| `CRONJOB_API_KEY` | secret | GitHub Actions | `stackflow-setup.yml` creates the cron-job.org keep-alive job for the Render URL |
| `CLOUDFLARE_API_TOKEN` | secret | GitHub Actions | Worker deploy + D1 create/apply (token needs Workers Scripts:Edit, D1:Edit) |
| `CLOUDFLARE_ACCOUNT_ID` | secret | GitHub Actions | Cloudflare account for wrangler |
| `D1_DATABASE_ID` | variable (optional) | GitHub Actions | Skip auto-create: use this existing D1 database id |
| `HYPIXEL_API_KEY` | secret or Render env var | GitHub Actions → Render? (Render needs it as an **env var** in the service's Environment tab; the secret is only for reference/local) | Live Hypixel data on Render/local Python server |
| `HYPIXEL_API_KEY` | env / `data/config.json` / `--key` | Python server | Same as above |

**Where to manage each secret (direct links for this repo):** [GitHub Actions secrets](https://github.com/BountyHunterCrypto/PitTool/settings/secrets/actions) · [GitHub Actions variables](https://github.com/BountyHunterCrypto/PitTool/settings/variables/actions) · [Render → service → Environment](https://dashboard.render.com/web/srv-dcn3jekipgvc73b6vt8g/env) · [Render API keys](https://dashboard.render.com/u/settings/api-keys) · [Cloudflare API tokens](https://dash.cloudflare.com/profile/api-tokens) · [cron-job.org settings / API key](https://console.cron-job.org/settings) · [Hypixel developer dashboard](https://developer.hypixel.net/). Full hardening steps with links: [SECURITY.md](SECURITY.md).

| Workflow | Trigger | What it does |
|---|---|---|
| Pages `pages build and deployment` (built-in) | push to `main` | Publishes `docs/` to https://bountyhuntercrypto.github.io/PitTool/ |
| `Deploy Render (PitTool)` (`.github/workflows/deploy-render.yml`) | push to `main` + manual | `curl -X POST $RENDER_DEPLOY_HOOK`; skips with a notice if secret missing |
| `Deploy Cloudflare Worker (PitTool)` (`.github/workflows/deploy-worker.yml`) | push to `main` (paths: worker/**, static/**, build_worker_site.py, wrangler.toml, server.py, package*.json, the workflow) + manual | `npm ci` → build `site/`+data → create D1 if missing → apply schema → `wrangler deploy`; skips with a notice if secrets missing |
| `Stackflow Setup (PitTool)` (`.github/workflows/stackflow-setup.yml`) | dispatched by `#/setup` (or manual) with inputs `create_render`, `render_service_name`, `render_region`, `render_url`, `create_cron` | Render API: reuse/create a free Docker web service (auto-deploy on commit, optional `HYPIXEL_API_KEY` env var) and print its URL; cron-job.org API: create the 10-minute keep-alive job (skips duplicates) |

---

## Stackflow Setup page (`#/setup`) — automate the whole stack

A page **in the site itself** (nav **Setup**, also linked from Settings) that configures the entire stack from the browser using each provider's own API. Fill in fields → press **🚀 Run full setup**.

**What “🚀 Run full setup” does (fill in fields → BAM, whole stack done):**
1. **GitHub:** verifies the token (`GET /user`), checks the repo. If the repo doesn’t exist or your token can’t push to it, it **auto-forks `BountyHunterCrypto/PitTool`** to your account (and renames it if you typed a different repo name), waits for GitHub to finish, and updates the Owner/Repository fields.
2. **GitHub Pages:** enables Pages (`POST /repos/{owner}/{repo}/pages` → branch, folder `/docs`; 409 = already enabled) and triggers a build.
3. **Secrets:** saves (encrypted in-browser with a libsodium sealed box via tweetnacl) only the ones you filled in: `RENDER_API_KEY`, `RENDER_DEPLOY_HOOK`, `CRONJOB_API_KEY`, `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `HYPIXEL_API_KEY` — into **your** repo’s Actions secrets.
4. **Render service (new):** with a Render API key it dispatches **`stackflow-setup.yml`**, which calls the Render API server-side to find your workspace and **reuse or create a free Docker web service** from your repo (`plan: free`, `runtime: docker`, Dockerfile `./Dockerfile`, health check `/`, auto-deploy on commit, optional `HYPIXEL_API_KEY` env var), then prints the final `https://<name>.onrender.com` URL.
5. **Keep-alive cron (new):** with a cron-job.org API key the same workflow **creates a cron-job.org job** (every 10 min, GET, no auth, title “PitTool keep-alive”) for the Render URL (auto-detected when the service was just created, or from the URL field) and skips duplicates.
6. **Cloudflare Worker + D1:** saves the Cloudflare token + account id, reads your `workers.dev` subdomain (best-effort) and dispatches **`deploy-worker.yml`** — that workflow creates the `pittool-db` D1 database if missing, applies `worker/schema.sql` and deploys the Worker.
7. **Existing Render service:** if you pasted a Deploy Hook instead of a Render API key, it saves `RENDER_DEPLOY_HOOK` and dispatches `deploy-render.yml` so pushes auto-deploy.
8. Shows result cards: Pages URL, Render URL, Worker URL, Stackflow/Actions runs, cron-job console link.

**Extra buttons:** 🍴 **Fork this repo to my account** (manual fork) · 🔍 **Verify tokens** (read-only checks: GitHub user/repo, hook format, Cloudflare token) · 🧹 **Clear secrets from this page** · 📋 **Copy URL** (keep-alive) · links to create every token (GitHub PAT with `repo,workflow` pre-selected, Render dashboard, Cloudflare tokens, cron-job.org API key, Hypixel developer portal).

**Tokens you need (only what you want to automate):**
| Token | Where to create | Unlocks |
|---|---|---|
| GitHub classic PAT (`repo` + `workflow`) | link on the page (pre-filled scopes) | required: fork, Pages, secrets, workflow dispatch |
| Render API key | Render → Account Settings → API Keys | auto-create the free Render web service (also connect GitHub in Render → Account Settings → GitHub first) |
| Render Deploy Hook | Render → service → Settings → Deploy → Deploy Hook | alternative for existing Render services: push-to-deploy workflow |
| Cloudflare API token + Account ID | Cloudflare → My Profile → API Tokens (Edit Cloudflare Workers + Account D1 Edit) + Workers & Pages overview | Worker + D1 auto-create & deploy |
| cron-job.org API key | cron-job.org Console → Settings → API key | auto-create the Render keep-alive job |
| Hypixel API key (optional) | developer.hypixel.net | live Hypixel data on Render/local |

**Security model:** tokens live only in the input fields/page memory; they are **never** written to localStorage, never sent to this site’s server, and only sent to `api.github.com` / `api.cloudflare.com` when you click a button. Provider actions that can’t be done from a browser (Render API, cron-job.org API, D1 creation) run **inside your own GitHub repo’s Actions workflows** using GitHub-encrypted secrets — no third-party server ever sees them. Reload = fields cleared. Full hardening guide (OAuth allowlist, Cloudflare Access, rotation, locking `/api/config`): **[SECURITY.md](SECURITY.md)**.

**Still manual (one-time, unavoidable):** creating the free accounts and tokens above (links provided); connecting GitHub to Render once (Render → Account Settings → GitHub).

---

## Rebuild the whole stack from scratch (checklist)

1. **Fork** `BountyHunterCrypto/PitTool` (or use `#/setup` → Fork button). Keep the folder structure as-is (`server.py`, `static/`, `worker/`, `docs/`, `site/`, workflows).
2. **GitHub Pages:** Settings → Pages → Deploy from branch → `main` / `/docs` (or `#/setup` does it). Site: `https://<you>.github.io/<repo>/`.
3. **Render (optional, full Python backend):** dashboard.render.com → New → Blueprint → pick repo → Apply. Service `pittool-<something>` (globally unique). Optional env var `HYPIXEL_API_KEY`.
4. **Render auto-deploy:** Settings → Deploy → **Auto-Deploy = On Commit**; and/or copy the **Deploy Hook** into GitHub secret `RENDER_DEPLOY_HOOK` (`.github/workflows/deploy-render.yml` calls it on push). Both = double insurance.
5. **Keep Render awake (optional):** cron-job.org job → Render URL, every 10 min, GET, no auth, timeout 60/30. (750 free hours/month covers one always-on service.)
6. **Cloudflare Worker (optional, always-on):** account → API token (Edit Cloudflare Workers + D1:Edit) + Account ID → GitHub secrets `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` → run `Deploy Cloudflare Worker (PitTool)` workflow (or push). It creates D1 `pittool-db`, applies `worker/schema.sql`, deploys → `https://pittool.<subdomain>.workers.dev`.
7. **Or skip 2–6 and use the Setup page:** open `https://<your-site>/#/setup`, paste GitHub token + Render hook + Cloudflare creds, press **🚀 Run full setup** — it does steps 2, 4, 6 for you and prints all links.
8. **Verify:** open Pages URL (nav has Home, Players, Leaderboards, Item Search, Item Tracking, Price Check, Enchant Guide, Seed Tools, Setup, Settings); search `vile` in top bar → price/glossary/currency sections; Price Check → calculator shows `1 vile → 5,000g`; `#/players` loads Active Players; `#/players/ElReyCurro` loads a profile; Actions tab shows green runs.

---

## Local development

```powershell
cd pitpanda-local
python server.py                 # http://localhost:8777 — works immediately, no API key needed
python server.py --demo          # + 3 sample players with fake history
python server.py --port 9000
python server.py --poll-interval 600 --poll-limit 20   # presence poller (0 disables)
python server.py test            # 135 offline self-tests
```

Hypixel API key (optional): Settings → paste → Save (stored in `data/config.json`), or `python server.py --key YOUR_KEY`, or env `HYPIXEL_API_KEY`. Free key: https://developer.hypixel.net/.

```powershell
# rebuild static outputs
python build_pages.py            # docs/ (GitHub Pages)
python build_worker_site.py      # site/ + worker/data/{prices,enchants}.json (Worker)
node --check static\app.js       # JS syntax checks
node --check static\static-api.js
node --check worker\api.js

# Cloudflare Worker locally (after `npm install`)
npx wrangler d1 execute pittool-db --local --file=worker/schema.sql
npm run worker:dev               # http://127.0.0.1:8788 (local D1 in .wrangler/state)
npm run worker:deploy            # node worker/deploy.mjs (needs CLOUDFLARE_API_TOKEN + CLOUDFLARE_ACCOUNT_ID)
```

---

## API reference

Implemented by `server.py` and `worker/api.js` (same response shapes); `static-api.js` implements the subset marked ✅ for Pages.

| Endpoint | Notes | Pages |
|---|---|---|
| `GET /api/info` | key/demo status, cached players/items, `serverless` flag on Worker | ✅ |
| `GET /api/player/<name-or-uuid>[?refresh=1]` | processed player + `history`, `positions`, `itemHistory`, `presence` | ✅ (PitPanda live; history/positions empty) |
| `GET /api/quake` | recent Quakecraft-tracked players (`quake_snapshots`) + demo player names in `--demo` + board list | ✅ (localStorage recent) |
| `GET /api/quake/<name-or-uuid>[?refresh=1]` | Quakecraft stats + player meta + global Crafty rankings + snapshot `history`; stores a snapshot per lookup. **Keyless via Crafty.gg**; full raw `stats.Quake` when a Hypixel API key is configured (falls back to Crafty.gg on key failure) | ✅ (keyless Crafty.gg + optional browser key direct to Hypixel; localStorage snapshots) |
| `GET /api/quake/leaderboard?board=quake.kills&page=1` | Crafty.gg Quakecraft leaderboards - 8 boards (`quake.kills`, `quake.wins`, `quake.headshots`, `quake.killstreaks`, `quake.highest_killstreak`, `quake.godlikes`, `quake.coins`, `quake.deaths`), 50 per page | ✅ (keyless Crafty.gg) |
| `GET /api/games` | registry of all 25 game scopes with their available Crafty.gg boards + default board | ✅ (keyless Crafty.gg) |
| `GET /api/game/<slug>` | recent tracked players for a game + boards + default board | ✅ (localStorage recent) |
| `GET /api/game/<slug>/<name-or-uuid>[?refresh=1]` | generic game stats + player meta (rank, network level, karma, guild, online/last seen) + global rankings + snapshot `history`; stores a flattened snapshot per lookup. Keyless Crafty.gg; optional Hypixel key adds raw `stats.<GameType>` | ✅ (keyless Crafty.gg + optional browser key; localStorage snapshots) |
| `GET /api/game/<slug>/leaderboard?board=<scope.stat>&page=N` | any Crafty.gg board for that game (50 players/page, pagination, guild, network level) | ✅ (keyless Crafty.gg) |
| `GET /api/leaderboard?stat=kills&page=1&per_page=25[&scope=global]` | local cache, or **paginated global leaderboard** (100 rows/PitPanda page; `page` deep into hundreds of thousands; returns `rank`, `startRank`, `hasMore`) | global ✅ (deep pages too) / local ❌ |
| `GET /api/leaderboard/player?ident=<name-or-uuid>&stat=<stat>` | any player's global rank for a stat (PitPal positions + PitPanda page binary-search fallback) + all tracked ranks | value only ❌ rank |
| `GET /api/items?q=&type=sword|bow|pants|other&tier=3&limit=60` | cached item search | ❌ |
| `GET /api/search?q=pit` | cached player autocomplete | ❌ |
| `GET /api/search/global?q=&player=&tier=&min_ench=&max_ench=&type=&rare=&min_tokens=&max_tokens=&limit=` | items + players + enchant suggestions + stats + pages + **prices / glossary / currencies** | ✅ (PitPanda items + price sections) |
| `GET /api/similar?e=key:tier,key:tier&nonce=` | local + close + PitPanda global external | ✅ external |
| `GET /api/item/<key>` | item passport (events, owners, holders, current) | ❌ |
| `GET /api/tracking?type=first_seen|owner_change|state_change&limit=50` | recent item events | ❌ |
| `GET /api/recent?limit=12` | recently cached players | ❌ (empty) |
| `GET /api/random` | random cached player or PitPanda random | ✅ |
| `GET /api/prices?q=` | items + quotes (with dateKey/latest), glossary, sources, disclaimer, currencies, **units**, calc, fixed NPC prices, live PitPal listings | ✅ (no listings) |
| `GET /api/enchants` | 154 enchants + tiers + mechanics | ✅ |
| `GET /api/card/<name>.svg` | stat card | ❌ |
| `GET /api/face/<id>.png`, `/api/body/<id>.png`, `/api/skin/<id>.png`, `/api/skininfo/<id>` | images (Python renders; Worker proxies providers) | ❌ (browser fallbacks) |
| `GET /api/skinhistory/<uuid-or-name>[?refresh=1]` | skins + names + providers | ✅ Crafty only |
| `GET /api/skinhash|facehash|bodyhash/<hash>.png` | Python-rendered history skins | ❌ |
| `GET /api/pitpal/active?limit=8` | random high-XP players (+pure) | ❌ (CORS notice) |
| `GET /api/pitpal/autocomplete?q=&limit=8` | player suggestions | ❌ |
| `GET /api/pitpal/wrapped-stats` | yearly global stats | ❌ |
| `GET /api/pitpal/latest-wipe` | latest wipe info | ❌ |
| `GET /api/pitpal/wrapped?uuid=` | year positions/ranks | ❌ |
| `POST /api/config` `{"api_key":"…"}` | save Hypixel key (Python only) | ❌ |

---

## Data model & pricing rates (how to update)

**SQLite / D1 tables** (`worker/schema.sql` = `SCHEMA_SQL` in `server.py`): `players` (uuid, name, name_lower, data JSON, updated_at), `items` (per-player current items: uuid, player_name, location, item_id, meta, name, lore, enchants, nonce, item_key, updated_at), `item_events` (nonce/key, ts, last_seen_ts, event, uuid, player_name, prev_*, state, prev_state, state_hash), `snapshots` (uuid, ts, data JSON; 60 kept), `presence_sessions`, `presence_state`, plus `skin_history`, `name_history`, `known_names` in Python.

**Pricing data in `server.py`:**
- `PRICE_ITEMS` — 38 entries, each `{name, aliases, category, quotes:[{price, source, speaker, url, date, note}]}`. Add a quote → it automatically appears in Price Check, global search, item pricing and the "latest" logic (sorted by parsed date).
- `PRICE_SOURCES` — 15 source links shown on Price Check.
- `GLOSSARY` — 23 slang terms.
- `CURRENCY_ROWS` — 28-row comparison table (strings, notes + sources).
- `CURRENCY_UNITS` — numeric rates used by the calculator + quick conversions, expressed in **vile**: `{id, name, kind, vileLow, vileHigh, vileMid, aliases}`. Gold: `1/7000 … 1/3000` vile (mid `1/5000`); water: `11–16` vile (mid 13.5); fresh pants `2–4` (mid 3); PB `18–20` (mid 19); stack `64`; rage `17`; dark `4–5`; aqua `0.3–0.8`; sewer `4–9`; dark PB `40–50`; rage PB `170`; sword `6–8`; bow `3–4`; feathers `10`; funky `40`; gems `45–60`; cactus `2.5–3`; ghelm `27–32`; mini cake `4–6`; hidden jewel pants `13–17` / sword `60–75`; archangel `62–64`; armageddon `64`; bread `1`; sewer rubbish `0.1–0.2`. **Change a rate → rebuild `docs/` + `site/`/`worker/data/`** (`python build_pages.py` + `python build_worker_site.py`).
- `CURRENCY_ROWS`, `CURRENCY_UNITS`, `PRICE_ITEMS` are served through `api_prices_full()` → `/api/prices`, `docs/static/prices.json`, `worker/data/prices.json`.
- Enchant data comes from `data/pitmaster.json` (`Pit.Mystics`, 154 entries) → `api_enchants()` → `/api/enchants` + bundled `enchants.json`.

---

## Updating the site after code changes

1. Edit `static/app.js` / `static/style.css` / `static/index.html` (frontend) and/or `server.py` (Python backend/data) and/or `worker/*.js` (Worker backend).
2. Run checks: `node --check static\app.js`, `node --check worker\api.js`, `python server.py test`.
3. Rebuild outputs: `python build_pages.py` and `python build_worker_site.py` (always do both if you touched `static/` or pricing/enchant tables; this keeps `docs/`, `site/`, `worker/data/` in sync).
4. Commit + push to `main` → Pages rebuilds, `Deploy Render` hook fires, `Deploy Cloudflare Worker` fires (if secrets set).
5. Verify on live sites (hard-refresh **Ctrl+F5**).

> Note: GitHub Pages serves `docs/` (built), the Worker serves `site/` (built), so **editing `static/` alone is not enough** — rebuild first.

---

## Troubleshooting

| Symptom | Cause / fix |
|---|---|
| Render still shows old UI after a push | Auto-Deploy or the hook wasn't set at that time. Service → **Manual Deploy ▾ → Deploy latest commit** once; then ensure Settings → Deploy → Auto-Deploy = On Commit and/or `RENDER_DEPLOY_HOOK` secret exists (run `#/setup`). |
| "Deploy Render (PitTool)" run is green but nothing deployed | That run skipped because `RENDER_DEPLOY_HOOK` was missing (see its notice). Add the secret (or use `#/setup`). |
| "Deploy Cloudflare Worker" green but skipped | `CLOUDFLARE_API_TOKEN` / `CLOUDFLARE_ACCOUNT_ID` missing. Add them or use `#/setup`. |
| Render takes ~1 min on first visit | Free instance was asleep (15 min idle). Add the cron-job keep-alive. |
| Render data resets | Free disk is ephemeral (SQLite resets on restart/spin-down); use the Cloudflare Worker (D1) or Render Starter + disk for persistence. |
| GitHub Pages doesn't show a change | `docs/` wasn't rebuilt (`python build_pages.py`) or Pages deploy still running (~30 s); hard-refresh. |
| Calculator shows wrong numbers / zeros | Hard-refresh (old JS cached); `/api/prices` must include `units` (rebuild `docs/`/`worker/data` after editing `CURRENCY_UNITS`). |
| Worker "fetchJson is not defined" / 500 | Make sure `worker/api.js` imports `fetchJson` from `./pitpanda.js`; redeploy. |
| `wrangler deploy` fails on D1 | Run the workflow again (it creates the DB) or set variable `D1_DATABASE_ID`. |
| Setup page: "Could not load tweetnacl" | Ad-blocker/offline blocked jsDelivr; allow `cdn.jsdelivr.net` or add the secrets manually in GitHub → Settings → Secrets → Actions. |
| Setup page: Cloudflare "Could not verify token from browser" | CORS/network blocked the Cloudflare API call; secrets are still saved — the workflow creates D1 and deploys; check Actions log for the Worker URL. |
| PitPal features say "need the full backend" | You're on the static GitHub Pages site (PitPal blocks browser CORS); use Render or the Worker. |
| `python server.py test` fails after data edits | The tests check pitmaster tables + helpers; run `python server.py test` and read the assertion. |

---

## Privacy & security

- **Browser storage:** only `pt_*` keys in localStorage (display mode, selected game `pt_game`, seed tools, home leaderboard choices, favorites, recent players, Quakecraft watchlist/recents/snapshots `pt_quake_watch`/`pt_quake_recent`/`pt_quake_snaps`, generic game watchlist/recents/snapshots `pt_game_watch`/`pt_game_recent`/`pt_game_snaps`, optional browser-only Hypixel key `pt_hypixel_key`, prefs-enabled flag). Settings discloses them, lets you turn storage off (deletes values), clear them, or remove the browser-only Hypixel key. Footer links to Settings.
- **Browser-only Hypixel key (`pt_hypixel_key`)** is used only on the static GitHub Pages version for optional full raw Hypixel stats for any game: it stays in that browser, is sent only to `api.hypixel.net`, and can be cleared in Settings.
- **Setup page tokens:** memory-only, never stored/sent to our servers; only sent to `api.github.com` / `api.cloudflare.com` on button click. Reload clears them.
- **Render deploy hook URL** is a write-only trigger secret: keep it in GitHub Actions secrets, not in code. If leaked, regenerate it in Render → Settings → Deploy → Deploy Hook → Regenerate, then update the secret (`gh secret set RENDER_DEPLOY_HOOK` or `#/setup`).
- **Hypixel key** (Python server): stored in `data/config.json` or env var; only sent to `api.hypixel.net`. Never commit `data/config.json`, `data/pitpanda.db`, `data/skins/` (all gitignored).
- **No passwords are collected anywhere.** Setup uses API tokens / hook URLs only.
- **IRL trading ("water")** is against Hypixel rules and bannable; the price pages warn about it and only aggregate public community price guides.

---

## Limitations / HAVE-NOT

- **Hypixel API key on the Cloudflare Worker** — not ported (no direct Hypixel NBT/inventory parsing in JS); Worker uses PitPanda's cache. Python server/Render support the key.
- **PitPal login-only features** (synced favorites, wipe-statistics admin charts, incognito/index toggles, profile viewers) — need PitPal accounts/tokens; our favorites/recents are local, no login.
- **PitPal-driven features on static GitHub Pages** (active players, autocomplete, year stats, latest wipe) — PitPal blocks cross-origin browser requests; works on Render/Worker/local, Pages shows a notice + recently looked-up players.
- **NameMC / Laby history / Plancke / namet.ag / PitMart / mcprofile.io / r3born / 25karma** — blocked or key-required (see Data sources); no bypass attempted.
- **Skin creators, trade logs, login history** — not exposed by any API; sessions only from observed lookups + poller; item history is observation-based, not a trade log.
- **Chunkbase embedding** — `X-Frame-Options: deny`; apps open in a new tab with seed pre-filled.
- **Render free tier** — sleeps after 15 min idle unless the cron-job pings it; ephemeral disk; 750 h/month.
- **Piracy-site finder / killaura-cheat mod requests** — refused (harmful/illegal); not part of this project.
- **cron-job.org API** — not automated from the Setup page (values + link + copy button provided); create the job in their UI once.

---

## Credits & disclaimer

- Pitmaster data (`data/pitmaster.json`) and item sprite atlas/styles come from the open-source [PitPanda](https://github.com/PitPanda/PitPandaFrontend) project.
- Data from Hypixel API, PitPanda public API, PitPal public API, Crafty.gg, Mojang, names.amplitudes.me, Mineskin, MinecraftAPI.net, MCProfiles, mc-heads, Minotar, Crafatar, Visage, Crafthead, Mineatar, Laby, cron-job.org, GitHub, Render, Cloudflare.
- Not affiliated with Hypixel, Mojang, PitPanda or PitPal. Use at your own risk; respect Hypixel's rules (no IRL trading, no cheating mods).
