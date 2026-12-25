/* PitTool Cloudflare Worker API router — full backend on Workers + D1. */
import { json, stripMc, dashUuid, escapeXml, fmtInt, fmtPlaytime, parseIsoMs, PITPANDA_BASE } from './util.js';
import { ENCHANTS, PRICES, enchantIndex, parseEnchantsFromLore } from './data.js';
import { fetchJson, ppGet, buildPlayerFromPitPanda, fetchPitPalListings, resolveNames, resolveUuid } from './pitpanda.js';
import * as DB from './db.js';
import { handleImage, handleSkinInfo, handleSkinHistory } from './images.js';

const ITEM_TYPE_MAP = {
  sword: [276, 267, 272, 268, 283],
  bow: [261],
  pants: [300],
};

const STAT_LABELS = {
  kills: 'Kills', assists: 'Assists', deaths: 'Deaths', kdr: 'K/D Ratio', kadr: 'K+A/D Ratio',
  highestStreak: 'Highest Streak', damageDealt: 'Damage Dealt', damageReceived: 'Damage Received',
  damageRatio: 'Damage Ratio', xp: 'XP', gold: 'Gold', lifetimeGold: 'Lifetime Gold',
  playtime: 'Playtime', contracts: 'Contracts Completed', gapples: 'Golden Apples Eaten',
  gheads: 'Gheads Eaten', soups: 'Soups Drank', tierThrees: 'Tier III Mystics',
  darkPants: 'Dark Pants Created', leftClicks: 'Left Clicks', chatMessages: 'Chat Messages',
  wheatFarmed: 'Wheat Farmed', fishedAnything: 'Things Fished', blocksBroken: 'Blocks Broken',
  blocksPlaced: 'Blocks Placed', kingsQuests: 'Kings Quests', sewerTreasures: 'Sewer Treasures',
  nightQuests: 'Night Quests', renown: 'Renown', lifetimeRenown: 'Lifetime Renown',
  arrowShots: 'Arrows Fired', arrowHits: 'Arrow Hits', swordHits: 'Sword Hits',
  bountiesClaimed: 'Bounties Claimed', joins: 'Joins', enderchestOpened: 'Ender Chests Opened',
  diamondItemsPurchased: 'Diamond Items Purchased', fishingRodCasts: 'Fishing Rod Casts',
  vampireHealedHp: 'Vampire HP Healed', obsidianBroken: 'Obsidian Broken', ingotsPickedUp: 'Ingots Picked Up',
  level: 'Level', prestige: 'Prestige', bounty: 'Bounty', tierOnes: 'Tier I Mystics', tierTwos: 'Tier II Mystics',
};

const SEARCH_PAGES = [
  { title: 'Home', href: '#/', desc: 'Search players, recent lookups, top killers and item activity.' },
  { title: 'Quakecraft', href: '#/quake', desc: 'Quakecraft tracker: all Quakecraft stats (solo, teams, tournament, headshots, accuracy, votes, cosmetics) plus tracked snapshot history.' },
  { title: 'All Hypixel Games', href: '#/games', desc: 'Every Hypixel game tracker (Bed Wars, SkyWars, Duels, Murder Mystery, Build Battle, UHC, Mega Walls, Blitz, TNT, Arcade, Warlords, Wool Wars, Paintball, Turbo Kart Racers and more) keyless via Crafty.gg.' },
  { title: 'Leaderboards', href: '#/leaderboard', desc: 'Local-cache and global top-100 leaderboards across 47 stats.' },
  { title: 'Item Search', href: '#/items', desc: 'Search cached mystic items by enchant, name, nonce or owner.' },
  { title: 'Item Tracking', href: '#/tracking', desc: 'First sightings, ownership changes and item modifications.' },
  { title: 'Price Check & Pit Slang', href: '#/prices', desc: 'Community item prices with sources, dates and links; slang glossary (water, pure, tokens, gemmed...).' },
  { title: 'Enchant Guide', href: '#/enchants', desc: 'Every Pit enchant with what each tier does, tokens, Mystic Well costs and gemming rules.' },
  { title: 'Seed Tools (Chunkbase)', href: '#/tools', desc: 'Launch all 39 Chunkbase apps with your seed, backups, offline slime finder.' },
  { title: 'Compare Players', href: '#/compare', desc: 'Head-to-head comparison across 25 stats.' },
  { title: 'Settings & Privacy', href: '#/settings', desc: 'Hypixel API key, browser-storage preferences and data sources.' },
];

const SEARCH_TEXT_STOPWORDS = new Set([
  'diamond', 'gold', 'iron', 'wood', 'wooden', 'stone', 'leather', 'chainmail', 'netherite',
  'emerald', 'red', 'green', 'blue', 'yellow', 'orange', 'aqua', 'dark', 'fresh', 'sword',
  'bow', 'pants', 'helmet', 'chestplate', 'leggings', 'boots', 'tier', 'item', 'items',
  'bread', 'vile', 'cactus', 'feather', 'feathers', 'gem', 'gems', 'potion', 'apple',
]);

function intParam(qs, name, def = 0) {
  const v = parseInt(qs.get(name) || '', 10);
  return isFinite(v) ? v : def;
}

/* ---------------- /api/info ---------------- */

async function apiInfo(env) {
  let players = 0;
  let items = 0;
  try {
    const p = await env.DB.prepare('SELECT COUNT(*) AS c FROM players').first();
    const i = await env.DB.prepare('SELECT COUNT(*) AS c FROM items').first();
    players = Number((p && p.c) || 0);
    items = Number((i && i.c) || 0);
  } catch (e) { /* DB not ready yet */ }
  const hypixelKey = String(env.HYPIXEL_API_KEY || '').trim();
  return {
    success: true,
    hasKey: !!hypixelKey,
    demo: false,
    demoPlayers: 0,
    cachedPlayers: players,
    itemCount: items,
    static: false,
    serverless: true,
    runtime: 'cloudflare-worker',
    quake: { hasKey: !!hypixelKey, demo: false, keyless: true, source: 'crafty.gg' },
    games: { keyless: true, source: 'crafty.gg', count: Object.keys(GAME_DEFAULT_BOARDS).length },
    sources: { hypixel: !!hypixelKey, pitpanda: true, crafty: true, mojang: true, skins: true },
    avatarProviders: [],
    skinProviders: ['pitpal.rocks', 'mc-heads.net', 'minotar.net', 'crafatar.com', 'crafty.gg', 'mineskin.eu', 'minecraftapi.net', 'mcprofiles.me', 'names.amplitudes.me', 'mojang'],
  };
}

/* ---------------- /api/player/<ident> ---------------- */

async function apiPlayer(env, ident) {
  const db = env.DB;
  let data = null;
  let fetchErr = null;
  try {
    data = await buildPlayerFromPitPanda(ident);
  } catch (e) {
    fetchErr = e;
  }
  if (data) {
    const now = Date.now();
    try {
      await DB.savePlayer(db, data);
      await DB.saveSnapshot(db, data, now);
      await DB.recordPresence(db, data.uuid, !!data.online, now, 'pitpanda', data.lastLogout);
      await DB.importPitpalHistory(db, data.uuid, data.name);
    } catch (e) { /* keep the lookup working even if a D1 write fails */ }
    let history = [];
    let itemHistory = {};
    let positions = {};
    let presence = null;
    try {
      [history, itemHistory, positions, presence] = await Promise.all([
        DB.getHistory(db, data.uuid), DB.playerItemHistory(db, data),
        DB.computePositions(db, data), DB.getPresence(db, data.uuid),
      ]);
    } catch (e) { /* ignore */ }
    return {
      success: true, data, history, positions, itemHistory,
      presence: presence || { online: !!data.online, tracked: false, sessions: [], sessionCount: 0, totalTrackedMs: 0 },
    };
  }
  // fall back to the D1 cache when PitPanda is unreachable / missing the player
  let cached = null;
  try { cached = await DB.getCachedPlayer(db, ident); } catch (e) { cached = null; }
  if (cached) {
    let d = null;
    try { d = JSON.parse(cached.data); } catch (e) { d = null; }
    if (d) {
      let history = [];
      let itemHistory = {};
      let positions = {};
      let presence = null;
      try {
        [history, itemHistory, positions, presence] = await Promise.all([
          DB.getHistory(db, d.uuid), DB.playerItemHistory(db, d), DB.computePositions(db, d), DB.getPresence(db, d.uuid),
        ]);
      } catch (e) { /* ignore */ }
      return {
        success: true, data: d, history, positions, itemHistory,
        presence: presence || { online: false, tracked: false, sessions: [], sessionCount: 0, totalTrackedMs: 0 },
        stale: true, warning: fetchErr ? String(fetchErr.message || fetchErr) : null,
      };
    }
  }
  return {
    success: false,
    error: (fetchErr && fetchErr.message) ? fetchErr.message
      : "Player '" + ident + "' was not found in PitPanda's public cache.",
  };
}

/* ---------------- /api/quake and /api/quake/<ident> ---------------- */

const CRAFTY_BASE = 'https://api.crafty.gg/api/v2';
const CRAFTY_QUAKE_BOARDS = [
  { id: 'quake.kills', label: 'Kills' },
  { id: 'quake.wins', label: 'Wins' },
  { id: 'quake.headshots', label: 'Headshots' },
  { id: 'quake.killstreaks', label: 'Killstreaks' },
  { id: 'quake.highest_killstreak', label: 'Highest Killstreak' },
  { id: 'quake.godlikes', label: 'Godlikes' },
  { id: 'quake.coins', label: 'Coins' },
  { id: 'quake.deaths', label: 'Deaths' },
];

function craftyGet(path) {
  return fetchJson(CRAFTY_BASE + path, {}, 18000);
}

/* Crafty.gg /hypixel/games/quake -> Hypixel-like stats.Quake field names (keyless subset). */
function mapCraftyQuakeStats(cs) {
  const out = {};
  if (!cs || typeof cs !== 'object') return out;
  if (cs.coins !== undefined && cs.coins !== null) out.coins = cs.coins;
  for (const mode of cs.modes || []) {
    if (!mode || typeof mode !== 'object') continue;
    const mid = String(mode.id || '');
    const suffix = mid === 'solo' ? '' : (mid === 'teams' ? '_teams' : '_' + mid);
    for (const key of ['wins', 'kills', 'deaths', 'headshots', 'killstreaks', 'kills_per_shot', 'headshots_per_kill', 'kd']) {
      if (mode[key] !== undefined && mode[key] !== null) out[key + suffix] = mode[key];
    }
  }
  for (const key of ['godlikes', 'dash_cooldown', 'trigger_seconds', 'highest_killstreak']) {
    if (cs[key] !== undefined && cs[key] !== null) out[key] = cs[key];
  }
  const prefix = cs.prefix;
  if (prefix && typeof prefix === 'object') {
    out.prefix = prefix;
    const text = (prefix.runs || []).map((r) => (r && r.text) || '').join('');
    if (text) out.kill_prefix = text;
  }
  return out;
}

async function craftyQuakeRankings(uuid) {
  try {
    const resp = await craftyGet('/players/' + encodeURIComponent(uuid) + '/hypixel/leaderboards');
    const boards = (resp && resp.data && resp.data.boards) || [];
    const out = [];
    for (const row of boards) {
      const board = (row && row.board) || {};
      if (board.scope !== 'quake' || row.value === null || row.value === undefined) continue;
      out.push({ id: board.id, stat: board.stat, value: row.value, position: row.position, out_of: row.out_of, ahead: row.ahead });
    }
    return out;
  } catch (e) { return []; }
}

async function fetchQuakeCrafty(ident) {
  let prof;
  try {
    prof = await craftyGet('/players/' + encodeURIComponent(ident));
  } catch (e) {
    const msg = String((e && e.message) || e);
    if (/HTTP (400|404)/.test(msg)) throw new Error('Player ' + ident + ' was not found on Crafty.gg.');
    throw new Error('Could not reach Crafty.gg (' + msg + ').');
  }
  const pd = (prof && prof.data) || {};
  if (!pd.uuid) throw new Error('Player ' + ident + ' was not found on Crafty.gg.');
  const uuid = dashUuid(pd.uuid);
  const name = pd.username || ident;
  let game;
  try { game = await craftyGet('/players/' + encodeURIComponent(uuid) + '/hypixel/games/quake'); }
  catch (e) { throw new Error('Crafty.gg Quakecraft lookup failed: ' + String((e && e.message) || e)); }
  const gd = (game && game.data) || {};
  const cs = (gd.stats && typeof gd.stats === 'object') ? gd.stats : {};
  const stats = mapCraftyQuakeStats(cs);
  let hd = {};
  try { const hyp = await craftyGet('/players/' + encodeURIComponent(uuid) + '/hypixel'); hd = (hyp && hyp.data) || {}; } catch (e) { hd = {}; }
  const rank = (hd.rank && typeof hd.rank === 'object') ? hd.rank : {};
  const rankings = await craftyQuakeRankings(uuid);
  const now = Date.now();
  return {
    uuid, name, displayname: name, formattedName: name,
    rank: rank.label || rank.id || '',
    online: false, gameType: '', lastLogin: null, lastLogout: null,
    mostRecentGameType: gd.played ? 'QUAKECRAFT' : null,
    networkExp: null, achievementPoints: hd.achievement_points, karma: hd.karma,
    networkLevel: hd.network_level, firstLogin: hd.first_login, guild: hd.guild,
    stats, hasPlayed: !!(gd.played || Object.keys(stats).length),
    source: 'crafty', sources: ['crafty'], partial: true, rankings,
    craftyUrl: 'https://crafty.gg/@' + encodeURIComponent(name) + '/hypixel?game=quake',
    crafty: { quake: cs, fetchedAt: gd.fetched_at, cached: gd.cached },
    updatedAt: now,
  };
}

async function apiQuakeLeaderboard(qs) {
  let board = (qs.get('board') || 'quake.kills').trim();
  if (!CRAFTY_QUAKE_BOARDS.some((b) => b.id === board)) board = 'quake.kills';
  const page = Math.max(1, Math.min(500, intParam(qs, 'page', 1) || 1));
  try {
    const j = await craftyGet('/hypixel/boards/' + encodeURIComponent(board) + '?page=' + page);
    const d = (j && j.data) || {};
    const players = (d.players || []).map((p) => ({
      uuid: dashUuid(p.uuid || ''), name: p.username || '?', position: p.position, value: p.value,
      rank: (p.rank && p.rank.label) || '', guild: (p.guild && p.guild.name) || '', networkLevel: p.network_level,
    }));
    return {
      success: true, board, boardLabel: (CRAFTY_QUAKE_BOARDS.find((b) => b.id === board) || {}).label || board,
      boards: CRAFTY_QUAKE_BOARDS, page: d.page || page, total: d.total, players, source: 'crafty.gg',
    };
  } catch (e) {
    return { success: false, error: 'Crafty.gg leaderboard error: ' + String((e && e.message) || e) };
  }
}

async function apiQuake(env, ident) {
  const db = env.DB;
  ident = String(ident || '').trim();
  if (!ident) {
    let recent = [];
    try { recent = await DB.recentQuakePlayers(db, 12); } catch (e) { /* table may not exist yet */ }
    return { success: true, recent, demo: false, demoPlayers: [], boards: CRAFTY_QUAKE_BOARDS, source: 'crafty.gg' };
  }
  const key = String(env.HYPIXEL_API_KEY || '').trim();
  let data = null;
  const errors = [];
  if (key) {
    try {
      const uuid = await resolveUuid(ident);
      const resp = await fetchJson('https://api.hypixel.net/v2/player?uuid=' + encodeURIComponent(uuid), { headers: { 'API-Key': key } }, 20000);
      if (!resp || !resp.success) throw new Error((resp && resp.cause) || 'Hypixel API request failed.');
      const player = resp.player;
      if (!player) throw new Error('Player not found on Hypixel.');
      let status = null;
      try { status = await fetchJson('https://api.hypixel.net/v2/status?uuid=' + encodeURIComponent(uuid), { headers: { 'API-Key': key } }, 10000); } catch (e) { status = null; }
      const rawStats = player.stats && player.stats.Quake;
      const stats = rawStats && typeof rawStats === 'object' ? rawStats : {};
      const session = (status && status.session) || {};
      const now = Date.now();
      data = {
        uuid: player.uuid ? dashUuid(player.uuid) : uuid,
        name: player.displayname || ident,
        displayname: player.displayname || ident,
        formattedName: player.displayname || ident,
        rank: player.newPackageRank || player.packageRank || player.rank || '',
        online: !!session.online,
        gameType: session.gameType || '',
        lastLogin: player.lastLogin,
        lastLogout: player.lastLogout,
        mostRecentGameType: player.mostRecentGameType,
        networkExp: player.networkExp,
        achievementPoints: player.achievementPoints,
        karma: player.karma,
        stats,
        hasPlayed: Object.keys(stats).length > 0,
        source: 'hypixel',
        sources: ['hypixel', 'mojang'],
        updatedAt: now,
      };
      data.rankings = await craftyQuakeRankings(data.uuid);
      data.craftyUrl = 'https://crafty.gg/@' + encodeURIComponent(data.name) + '/hypixel?game=quake';
    } catch (e) {
      const msg = String((e && e.message) || e);
      let he = msg;
      if (msg.indexOf('HTTP 403') !== -1) he = 'Hypixel API rejected the key (403).';
      else if (msg.indexOf('HTTP 429') !== -1) he = 'Hypixel API rate limit reached (429).';
      else if (/Could not resolve player/i.test(msg)) he = 'Could not find a Minecraft account named ' + ident + '.';
      errors.push('Hypixel: ' + he);
      data = null;
    }
  }
  if (!data) {
    try { data = await fetchQuakeCrafty(ident); }
    catch (e) { errors.push('Crafty.gg: ' + String((e && e.message) || e)); }
  }
  if (!data) return { success: false, error: errors.join('; ') || 'Could not load Quakecraft stats.' };
  const now = Date.now();
  try { await DB.saveQuakeSnapshot(db, data.uuid, data.name, data.stats, now); } catch (e) { /* keep lookup working */ }
  let history = [];
  try { history = await DB.getQuakeHistory(db, data.uuid); } catch (e) { history = []; }
  return { success: true, data, history, keyless: data.source === 'crafty' };
}

/* ---------------- Generic Hypixel games (keyless Crafty.gg) ---------------- */

const GAME_TYPE_MAP = {
  bedwars: 'Bedwars', skywars: 'SkyWars', duels: 'Duels', murder_mystery: 'MurderMystery',
  build_battle: 'BuildBattle', uhc: 'UHC', speed_uhc: 'SpeedUHC', mega_walls: 'Walls3',
  blitz: 'HungerGames', tnt: 'TNTGames', cops_and_crims: 'MCGO', smash: 'SuperSmash',
  warlords: 'Battleground', wool: 'WoolGames', pit: 'Pit', arcade: 'Arcade',
  arena: 'Arena', paintball: 'Paintball', quake: 'Quake', tkr: 'GingerBread',
  vampirez: 'VampireZ', walls: 'Walls', crazy_walls: 'TrueCombat', skyclash: 'SkyClash',
  network: null,
};
const GAME_DEFAULT_BOARDS = {
  bedwars: 'bedwars.star', skywars: 'skywars.level', duels: 'duels.wins',
  murder_mystery: 'murder_mystery.wins', build_battle: 'build_battle.score', uhc: 'uhc.score',
  speed_uhc: 'speed_uhc.score', mega_walls: 'mega_walls.wins', blitz: 'blitz.kills',
  tnt: 'tnt.wins', cops_and_crims: 'cops_and_crims.score', smash: 'smash.level',
  warlords: 'warlords.wins', wool: 'wool.level', pit: 'pit.prestige', arcade: 'arcade.wins',
  arena: 'arena.wins', paintball: 'paintball.kills', quake: 'quake.kills',
  tkr: 'tkr.gold_trophies', vampirez: 'vampirez.wins', walls: 'walls.wins',
  crazy_walls: 'crazy_walls.wins', skyclash: 'skyclash.wins', network: 'network.network_level',
};
const CRAFTY_TTL_CACHE = new Map();
let CRAFTY_SCOPES = null;
let CRAFTY_SCOPES_TS = 0;

async function craftyGetCached(path, ttlMs = 300000) {
  const now = Date.now();
  const hit = CRAFTY_TTL_CACHE.get(path);
  if (hit && now - hit.ts < ttlMs) return hit.data;
  try {
    const data = await craftyGet(path);
    CRAFTY_TTL_CACHE.set(path, { ts: now, data });
    if (CRAFTY_TTL_CACHE.size > 200) {
      const keys = Array.from(CRAFTY_TTL_CACHE.keys()).slice(0, 50);
      for (const k of keys) CRAFTY_TTL_CACHE.delete(k);
    }
    return data;
  } catch (e) {
    if (hit) return hit.data;
    const msg = String((e && e.message) || e);
    if (msg.indexOf('HTTP 429') !== -1) throw new Error('Crafty.gg rate limit reached (429) — wait a minute and try again.');
    throw e;
  }
}

function flattenGameStats(obj, prefix = '', out = null, depth = 0) {
  if (!out) out = {};
  if (depth > 7) return out;
  if (Array.isArray(obj)) {
    for (let i = 0; i < obj.length; i++) {
      const item = obj[i];
      if (typeof item === 'number' && isFinite(item)) out[prefix ? prefix + '.' + i : String(i)] = item;
      else if (item && typeof item === 'object') flattenGameStats(item, prefix ? prefix + '.' + i : String(i), out, depth + 1);
    }
    return out;
  }
  if (!obj || typeof obj !== 'object') return out;
  for (const k of Object.keys(obj)) {
    const v = obj[k];
    const key = prefix ? prefix + '.' + k : k;
    if (v === null || v === undefined || typeof v === 'boolean') continue;
    if (typeof v === 'number') { if (isFinite(v)) out[key] = v; }
    else if (Array.isArray(v)) {
      if (!v.length) continue;
      if (v.every((x) => x && typeof x === 'object' && !Array.isArray(x))) {
        for (let i = 0; i < v.length; i++) {
          const item = v[i];
          const ident = item.id !== undefined && item.id !== null ? String(item.id) : String(i);
          const keys = Object.keys(item);
          if (item.id !== undefined && keys.every((kk) => kk === 'id' || kk === 'value')) {
            if (typeof item.value === 'number' && isFinite(item.value)) out[key + '.' + ident] = item.value;
          } else {
            const inner = {};
            for (const kk of keys) if (kk !== 'id') inner[kk] = item[kk];
            flattenGameStats(inner, key + '.' + ident, out, depth + 1);
          }
        }
      } else {
        for (let i = 0; i < v.length; i++) {
          if (typeof v[i] === 'number' && isFinite(v[i])) out[key + '.' + i] = v[i];
        }
      }
    } else if (typeof v === 'object') flattenGameStats(v, key, out, depth + 1);
  }
  return out;
}

async function getCraftyScopes() {
  const now = Date.now();
  if (CRAFTY_SCOPES && now - CRAFTY_SCOPES_TS < 6 * 3600 * 1000) return CRAFTY_SCOPES;
  try {
    const j = await craftyGetCached('/hypixel/boards', 6 * 3600 * 1000);
    const scopes = (j && j.data && j.data.scopes) || [];
    if (scopes.length) { CRAFTY_SCOPES = scopes; CRAFTY_SCOPES_TS = now; return scopes; }
  } catch (e) { /* fall back */ }
  const fallback = Object.keys(GAME_DEFAULT_BOARDS).map((slug) => {
    const def = GAME_DEFAULT_BOARDS[slug];
    const stat = def.indexOf('.') !== -1 ? def.split('.').slice(1).join('.') : def;
    return { scope: slug, default_board: def, boards: [{ id: def, scope: slug, stat, kind: 'count', source: 'crafty', has_value: true }] };
  });
  return fallback;
}

async function apiGames() {
  const scopes = await getCraftyScopes();
  const out = [];
  const seen = new Set();
  for (const s of scopes) {
    const slug = s.scope;
    if (!GAME_DEFAULT_BOARDS[slug]) continue;
    const boards = (s.boards || []).filter((b) => b && b.has_value).map((b) => ({
      id: b.id, stat: b.stat, kind: b.kind, source: b.source, hypixelTitle: b.hypixel_title, hasValue: true,
    }));
    if (!boards.length) {
      const def = GAME_DEFAULT_BOARDS[slug];
      boards.push({ id: def, stat: def.split('.').slice(1).join('.'), kind: 'count', source: 'crafty', hypixelTitle: null, hasValue: true });
    }
    const defaultBoard = boards.some((b) => b.id === s.default_board) ? s.default_board : boards[0].id;
    out.push({ slug, scope: slug, defaultBoard, boards });
    seen.add(slug);
  }
  for (const slug of Object.keys(GAME_DEFAULT_BOARDS)) {
    if (seen.has(slug)) continue;
    const def = GAME_DEFAULT_BOARDS[slug];
    out.push({ slug, scope: slug, defaultBoard: def, boards: [{ id: def, stat: def.split('.').slice(1).join('.'), kind: 'count', source: 'crafty', hypixelTitle: null, hasValue: true }] });
  }
  return { success: true, games: out, source: 'crafty.gg' };
}

async function craftyGameRankings(uuid, scope) {
  try {
    const resp = await craftyGetCached('/players/' + encodeURIComponent(uuid) + '/hypixel/leaderboards', 300000);
    const boards = (resp && resp.data && resp.data.boards) || [];
    const out = [];
    for (const row of boards) {
      const board = (row && row.board) || {};
      if (board.scope !== scope || row.value === null || row.value === undefined) continue;
      out.push({ id: board.id, stat: board.stat, value: row.value, position: row.position, out_of: row.out_of, ahead: row.ahead });
    }
    return out;
  } catch (e) { return []; }
}

function prettifyStatLabel(stat) {
  return String(stat || '').replace(/_/g, ' ').trim().replace(/\b\w/g, (c) => c.toUpperCase());
}

async function fetchGameCrafty(env, slug, ident) {
  ident = String(ident || '').trim();
  if (!ident) throw new Error('Enter a player name or UUID.');
  let prof;
  try { prof = await craftyGetCached('/players/' + encodeURIComponent(ident), 300000); }
  catch (e) {
    const msg = String((e && e.message) || e);
    if (/HTTP (400|404)/.test(msg)) throw new Error('Player ' + ident + ' was not found on Crafty.gg.');
    throw new Error('Could not reach Crafty.gg (' + msg + ').');
  }
  const pd = (prof && prof.data) || {};
  if (!pd.uuid) throw new Error('Player ' + ident + ' was not found on Crafty.gg.');
  const uuid = dashUuid(pd.uuid);
  const name = pd.username || ident;
  let gd = {};
  let hd = {};
  let stats = {};
  if (slug === 'network') {
    try {
      const hyp = await craftyGetCached('/players/' + encodeURIComponent(uuid) + '/hypixel', 300000);
      hd = (hyp && hyp.data) || {};
    } catch (e) { throw new Error('Crafty.gg Hypixel profile lookup failed: ' + String((e && e.message) || e)); }
    stats = hd;
  } else {
    try {
      const game = await craftyGetCached('/players/' + encodeURIComponent(uuid) + '/hypixel/games/' + encodeURIComponent(slug), 300000);
      gd = (game && game.data) || {};
    } catch (e) {
      const msg = String((e && e.message) || e);
      if (/HTTP 404/.test(msg)) throw new Error('Crafty.gg has no ' + slug + ' stats for this player.');
      throw new Error('Crafty.gg ' + slug + ' lookup failed (' + msg + ').');
    }
    stats = (gd.stats && typeof gd.stats === 'object') ? gd.stats : {};
    try {
      const hyp = await craftyGetCached('/players/' + encodeURIComponent(uuid) + '/hypixel', 300000);
      hd = (hyp && hyp.data) || {};
    } catch (e) { hd = {}; }
  }
  let sd = {};
  try {
    const st = await craftyGetCached('/players/' + encodeURIComponent(uuid) + '/hypixel/status', 60000);
    sd = (st && st.data) || {};
  } catch (e) { sd = {}; }
  const rankings = await craftyGameRankings(uuid, slug);
  const key = String(env.HYPIXEL_API_KEY || '').trim();
  let rawStats = null;
  let warning = null;
  if (key && GAME_TYPE_MAP[slug]) {
    try {
      const hp = await fetchJson('https://api.hypixel.net/v2/player?uuid=' + encodeURIComponent(uuid), { headers: { 'API-Key': key } }, 20000);
      const player = (hp && hp.player) || {};
      const st = (player.stats && player.stats[GAME_TYPE_MAP[slug]]) || {};
      rawStats = (st && typeof st === 'object') ? st : {};
    } catch (e) {
      warning = 'Hypixel key lookup failed (' + String((e && e.message) || e) + ') — showing keyless Crafty.gg data.';
    }
  }
  const rank = (hd.rank && typeof hd.rank === 'object') ? hd.rank : {};
  const session = (sd.session && typeof sd.session === 'object') ? sd.session : {};
  const now = Date.now();
  return {
    uuid, name, displayname: name, formattedName: name, game: slug,
    rank: rank.label || rank.id || '',
    online: !!sd.online, gameType: session.gameType || '',
    lastLogin: sd.last_login ? parseIsoMs(sd.last_login) : null,
    lastLogout: sd.last_logout ? parseIsoMs(sd.last_logout) : null,
    lastSeen: sd.last_seen ? parseIsoMs(sd.last_seen) : null,
    mostRecentGameType: session.gameType || null,
    networkLevel: hd.network_level, networkExp: null,
    achievementPoints: hd.achievement_points, karma: hd.karma, firstLogin: hd.first_login, guild: hd.guild,
    stats, hasPlayed: slug === 'network' ? true : !!(gd.played || Object.keys(stats).length),
    source: rawStats !== null ? 'crafty+hypixel' : 'crafty', sources: rawStats !== null ? ['crafty', 'hypixel'] : ['crafty'],
    partial: rawStats === null, hypixelRaw: rawStats, warning, rankings,
    craftyUrl: 'https://crafty.gg/@' + encodeURIComponent(name) + '/hypixel' + (slug === 'network' ? '' : '?game=' + slug),
    updatedAt: now, fetchedAt: gd.fetched_at || hd.fetched_at || null,
  };
}

async function apiGame(env, slug, ident) {
  slug = String(slug || '').trim().toLowerCase();
  if (!GAME_DEFAULT_BOARDS[slug]) return { success: false, error: 'Unknown Hypixel game ' + slug + '.' };
  ident = String(ident || '').trim();
  const gamesRes = await apiGames();
  const info = gamesRes.games.find((g) => g.slug === slug) || { slug, defaultBoard: GAME_DEFAULT_BOARDS[slug], boards: [] };
  if (!ident) {
    let recent = [];
    try { recent = await DB.recentGamePlayers(env.DB, slug, 12); } catch (e) { /* table may not exist */ }
    return { success: true, game: slug, recent, boards: info.boards, defaultBoard: info.defaultBoard, source: 'crafty.gg' };
  }
  let data;
  try { data = await fetchGameCrafty(env, slug, ident); }
  catch (e) { return { success: false, error: String((e && e.message) || e) }; }
  const now = Date.now();
  try { await DB.saveGameSnapshot(env.DB, slug, data.uuid, data.name, flattenGameStats(data.stats), now); } catch (e) { /* ignore */ }
  let history = [];
  try { history = await DB.getGameHistory(env.DB, slug, data.uuid); } catch (e) { history = []; }
  return { success: true, game: slug, data, history, keyless: data.source === 'crafty' };
}

async function apiGameLeaderboard(env, slug, qs) {
  slug = String(slug || '').trim().toLowerCase();
  if (!GAME_DEFAULT_BOARDS[slug]) return { success: false, error: 'Unknown Hypixel game ' + slug + '.' };
  const defaultBoard = GAME_DEFAULT_BOARDS[slug];
  let board = (qs.get('board') || '').trim();
  if (!board.startsWith(slug + '.')) board = defaultBoard;
  const page = Math.max(1, Math.min(500, intParam(qs, 'page', 1) || 1));
  let j;
  try { j = await craftyGetCached('/hypixel/boards/' + encodeURIComponent(board) + '?page=' + page, 120000); }
  catch (e) { return { success: false, error: 'Crafty.gg leaderboard error: ' + String((e && e.message) || e) }; }
  const d = (j && j.data) || {};
  const players = (d.players || []).map((p) => ({
    uuid: dashUuid(p.uuid || ''), name: p.username || '?', position: p.position, value: p.value,
    rank: (p.rank && p.rank.label) || '', guild: (p.guild && p.guild.name) || '', networkLevel: p.network_level,
  }));
  const gamesRes = await apiGames();
  const info = gamesRes.games.find((g) => g.slug === slug) || { boards: [], defaultBoard };
  const binfo = info.boards.find((b) => b.id === board);
  return {
    success: true, game: slug, board, boardLabel: (binfo && (binfo.hypixelTitle || prettifyStatLabel(binfo.stat))) || prettifyStatLabel(board.split('.').slice(1).join('.')),
    boards: info.boards, defaultBoard: info.defaultBoard, page: d.page || page, total: d.total, players, source: 'crafty.gg',
  };
}

/* ---------------- leaderboards ---------------- */

async function apiLeaderboard(env, qs) {
  const scope = (qs.get('scope') || 'local').trim().toLowerCase();
  const page = Math.max(1, intParam(qs, 'page', 1) || 1);
  const perPage = Math.max(1, Math.min(100, intParam(qs, 'per_page', 25) || 25));
  let stat = (qs.get('stat') || 'kills').trim();

  if (scope === 'global') {
    // PitPanda's leaderboard is paginated 100 rows per page via ?page=N. Pages are cached in D1 (lb_cache)
    // for 6 hours; stale copies (up to 14 days) are served when PitPanda rate-limits (429); top-100 pages
    // fall back to PitPal for the 5 stats its public leaderboard supports. PitPanda's own leaderboards are
    // built from its Hypixel-API indexer (Redis sorted sets) — there is no other public deep leaderboard API.
    const offset = (page - 1) * perPage;
    const ppPage = Math.floor(offset / 100);
    const inPage = offset % 100;
    const pagesNeeded = Math.ceil((inPage + perPage) / 100);
    const now = Date.now();
    const freshMs = 6 * 3600 * 1000;
    const staleMs = 14 * 24 * 3600 * 1000;
    const rows = [];
    let lastFull = false;
    let staleUsed = false;
    let cachedAt = null;
    let fallback = null;
    for (let k = 0; k < pagesNeeded; k++) {
      const pg = ppPage + k;
      const key = stat + ':' + pg;
      let batch = null;
      let row = null;
      try { row = await env.DB.prepare('SELECT ts, data FROM lb_cache WHERE key = ?').bind(key).first(); } catch (e) { row = null; }
      if (row && now - Number(row.ts) < freshMs) {
        try { batch = JSON.parse(row.data); cachedAt = Number(row.ts); } catch (e) { batch = null; }
      }
      if (batch === null) {
        let err = null;
        try {
          const resp = await ppGet('/api/leaderboard/' + encodeURIComponent(stat) + '?page=' + pg, 15000);
          batch = resp.leaderboard || [];
          try {
            await env.DB.prepare(
              'INSERT INTO lb_cache (key, ts, data) VALUES (?, ?, ?) ON CONFLICT(key) DO UPDATE SET ts = excluded.ts, data = excluded.data'
            ).bind(key, now, JSON.stringify(batch)).run();
          } catch (e) { /* cache write failures are non-fatal */ }
          cachedAt = now;
        } catch (e) {
          err = e;
          if (row && now - Number(row.ts) < staleMs) {
            try { batch = JSON.parse(row.data); staleUsed = true; cachedAt = Number(row.ts); } catch (e2) { batch = null; }
          }
          if (batch === null && pg === 0 && PITPAL_LB_FALLBACK[stat]) {
            const fb = await pitpalLbRows(stat);
            if (fb.length) { batch = fb; fallback = 'pitpal.rocks'; }
          }
          if (batch === null) {
            return { success: false, error: String((err && err.message) || err || 'Leaderboard source unavailable.'), retryAfter: 6 };
          }
        }
      }
      lastFull = batch.length >= 100;
      for (let i = 0; i < batch.length; i++) {
        const r = batch[i];
        rows.push({
          rank: pg * 100 + i + 1,
          uuid: dashUuid(String(r.uuid || '')),
          name: stripMc(r.name || ''),
          formattedName: r.name || '',
          value: r.score,
        });
      }
      if (!lastFull) break;
    }
    const sliced = rows.slice(inPage, inPage + perPage);
    const hasMore = (rows.length > inPage + perPage) || (rows.length === inPage + perPage && lastFull);
    return {
      success: true, stat, requestedStat: (qs.get('stat') || 'kills'), scope: 'global', source: fallback || 'pitpanda',
      total: null, page, perPage, startRank: offset + 1, hasMore, stale: staleUsed, cachedAt, fallback, rows: sliced,
    };
  }

  if (!STAT_LABELS[stat]) stat = 'kills';
  let res;
  try {
    res = await env.DB.prepare('SELECT uuid, name, data FROM players LIMIT 5000').all();
  } catch (e) {
    return { success: false, error: String(e.message || e) };
  }
  const rows = [];
  for (const r of res.results || []) {
    let d;
    try { d = JSON.parse(r.data); } catch (e) { continue; }
    let val;
    if (stat === 'level' || stat === 'prestige' || stat === 'bounty') val = d[stat];
    else val = (d.stats || {})[stat];
    if (typeof val !== 'number' || !isFinite(val)) continue;
    rows.push({ uuid: r.uuid, name: r.name, formattedName: d.formattedName || r.name, value: val });
  }
  rows.sort((a, b) => b.value - a.value);
  const start = (page - 1) * perPage;
  return { success: true, stat, scope: 'local', source: 'local', total: rows.length, page, perPage, rows: rows.slice(start, start + perPage) };
}

/* ---------------- global rank lookup for any player ---------------- */

const PITPAL_STAT_MAP = {
  kills: 'kills', deaths: 'deaths', assists: 'assists', highestStreak: 'max_streak',
  damageDealt: 'damage_dealt', damageReceived: 'damage_received', xp: 'total_xp',
  gold: 'current_gold', lifetimeGold: 'lifetime_gold', playtime: 'playtime',
  contracts: 'contracts_completed', gapples: 'golden_apples_eaten', gheads: 'golden_heads_eaten',
  tierThrees: 'tier_3_enchantments', darkPants: 'dark_pants_crafted', leftClicks: 'left_clicks',
  chatMessages: 'chat_messages', wheatFarmed: 'wheat_farmed', fishedAnything: 'fished_anything',
  blocksBroken: 'blocks_broken', blocksPlaced: 'blocks_placed', kingsQuests: 'kings_quest_completions',
  sewerTreasures: 'sewer_treasures', nightQuests: 'night_quests', renown: 'renown',
  lifetimeRenown: 'lifetime_renown', arrowShots: 'arrows_shot', arrowHits: 'arrow_hits',
  bountiesClaimed: 'bounties_claimed', joins: 'joins', enderchestOpened: 'enderchests_opened',
  diamondItemsPurchased: 'diamond_items_purchased', fishingRodCasts: 'fishing_rod_casts',
  vampireHealedHp: 'vampire_healing', obsidianBroken: 'obsidian_broken', ingotsPickedUp: 'ingots_gathered',
  lavaBuckets: 'lava_buckets_emptied', jumpsIntoPit: 'jumps_into_mid', launcherLaunches: 'launcher_launches',
  hiddenJewelsTriggered: 'hidden_jewels_triggered', ragePotatoesEaten: 'rage_potatoes_eaten',
  tierOnes: 'tier_1_enchantments', tierTwos: 'tier_2_enchantments',
  meleeDamageDealt: 'melee_damage_dealt', meleeDamageReceived: 'melee_damage_received',
  bowDamageDealt: 'bow_damage_dealt', bowDamageReceived: 'bow_damage_received',
};

const PITPAL_POSITION_LABELS = {
  arrow_hits: 'Arrow Hits', arrows_shot: 'Arrows Fired', assists: 'Assists',
  blocks_broken: 'Blocks Broken', blocks_placed: 'Blocks Placed', bow_damage_dealt: 'Bow Damage Dealt',
  bow_damage_received: 'Bow Damage Received', chat_messages: 'Chat Messages',
  contracts_completed: 'Contracts Completed', contracts_started: 'Contracts Started',
  current_gold: 'Gold (current)', damage_dealt: 'Damage Dealt', damage_received: 'Damage Received',
  dark_pants_crafted: 'Dark Pants Crafted', deaths: 'Deaths', diamond_items_purchased: 'Diamond Items Purchased',
  enderchests_opened: 'Ender Chests Opened', endless_quiver_arrows: 'Endless Quiver Arrows',
  extra_gold_from_trickle_down: 'Extra Gold from Trickle Down', fished_anything: 'Things Fished',
  fishing_rod_casts: 'Fishing Rod Casts', gold_from_farming: 'Gold from Farming', gold_from_ingots: 'Gold from Ingots',
  golden_apples_eaten: 'Golden Apples Eaten', golden_heads_eaten: 'Gheads Eaten',
  hidden_jewels_triggered: 'Hidden Jewels Triggered', ingots_gathered: 'Ingots Picked Up', joins: 'Joins',
  jumps_into_mid: 'Jumps into the Pit', kills: 'Kills', kings_quest_completions: 'Kings Quests',
  launched_by_angel_spawn: 'Launched by Angel Spawn', launcher_launches: 'Launcher Launches',
  lava_buckets_emptied: 'Lava Buckets Emptied', left_clicks: 'Left Clicks', lifetime_gold: 'Lifetime Gold',
  max_streak: 'Highest Streak', melee_damage_dealt: 'Melee Damage Dealt',
  melee_damage_received: 'Melee Damage Received', mystics_enchanted: 'Mystics Enchanted',
  night_quests: 'Night Quests', obsidian_broken: 'Obsidian Broken', playtime: 'Playtime',
  rage_pants_crafted: 'Rage Pants Crafted', rage_potatoes_eaten: 'Rage Potatoes Eaten',
  sewer_treasures: 'Sewer Treasures', tier_1_enchantments: 'Tier I Mystics',
  tier_2_enchantments: 'Tier II Mystics', total_xp: 'XP', vampire_healing: 'Vampire HP Healed',
  wheat_farmed: 'Wheat Farmed', vile: 'Vile', profile_views_monthly: 'Profile Views (monthly)',
  profile_views_total: 'Profile Views (total)', playtime_weekly: 'Playtime (weekly)',
  playtime_weekly_prestige5: 'Playtime (weekly, pres 5+)',
};

async function ppLbPage(ppStat, page) {
  const resp = await ppGet('/api/leaderboard/' + encodeURIComponent(ppStat) + '?page=' + page, 15000);
  return resp.leaderboard || [];
}

/* Top-100 fallback rows from PitPal for the few stats its public leaderboard really supports. */
const PITPAL_LB_FALLBACK = { kills: 'kills', deaths: 'deaths', assists: 'assists', xp: 'xp', playtime: 'playtime' };

async function pitpalLbRows(stat) {
  const pp = PITPAL_LB_FALLBACK[stat];
  if (!pp) return [];
  try {
    const d = await fetchJson('https://pitpal.rocks/api/ign/leaderboard/' + pp, {}, 12000);
    const out = [];
    for (const r of d.data || []) {
      if (!r || typeof r !== 'object') continue;
      out.push({ name: r.name || r.ign, uuid: r.uuid, score: r.value });
    }
    return out;
  } catch (e) {
    return [];
  }
}

async function pitPandaRankOf(uuid, ppStat, value) {
  uuid = dashUuid(uuid);
  const first = await ppLbPage(ppStat, 0);
  for (let i = 0; i < first.length; i++) {
    if (dashUuid(String(first[i].uuid || '')) === uuid) return { rank: i + 1, value: first[i].score };
  }
  if (first.length < 100 || value === null || value === undefined || !isFinite(Number(value))) return null;
  let lo = 1;
  let hi = 2;
  let foundPage = null;
  while (hi <= 20000) {
    const batch = await ppLbPage(ppStat, hi);
    if (!batch.length) { foundPage = hi; break; }
    for (let i = 0; i < batch.length; i++) {
      if (dashUuid(String(batch[i].uuid || '')) === uuid) return { rank: hi * 100 + i + 1, value: batch[i].score };
    }
    if (Number(value) > Number(batch[0].score || 0)) { foundPage = hi; break; }
    if (batch.length < 100) return null;
    lo = hi + 1;
    hi *= 2;
  }
  hi = foundPage !== null ? foundPage - 1 : 20000;
  while (lo <= hi) {
    const mid = Math.floor((lo + hi) / 2);
    const batch = await ppLbPage(ppStat, mid);
    if (!batch.length) { hi = mid - 1; continue; }
    for (let i = 0; i < batch.length; i++) {
      if (dashUuid(String(batch[i].uuid || '')) === uuid) return { rank: mid * 100 + i + 1, value: batch[i].score };
    }
    if (Number(value) > Number(batch[0].score || 0)) hi = mid - 1;
    else if (Number(value) < Number(batch[batch.length - 1].score || 0)) lo = mid + 1;
    else return null;
  }
  return null;
}

async function apiLeaderboardPlayer(env, qs) {
  const ident = (qs.get('ident') || '').trim();
  if (!ident) return { success: false, error: 'Enter a player name or UUID.' };
  let stat = (qs.get('stat') || 'kills').trim();
  if (!STAT_LABELS[stat]) stat = 'kills';
  let data = null;
  try {
    data = await buildPlayerFromPitPanda(ident);
  } catch (e) {
    try {
      const uuid = await resolveUuid(ident);
      data = { uuid, name: ident, formattedName: ident, stats: {} };
    } catch (e2) {
      return { success: false, error: String((e && e.message) || e) };
    }
  }
  const uuid = data.uuid;
  let value = null;
  if (stat === 'level' || stat === 'prestige' || stat === 'bounty') value = data[stat];
  else value = (data.stats || {})[stat];
  const ppType = PITPAL_STAT_MAP[stat];
  const positions = [];
  let rankInfo = null;
  try {
    const pj = await fetchJson('https://pitpal.rocks/api/ign/leaderboard-positions/' + encodeURIComponent(uuid), {}, 15000);
    const raw = pj.data || [];
    for (const p of raw) {
      if (!p || typeof p !== 'object' || !p.type) continue;
      positions.push({ type: p.type, label: PITPAL_POSITION_LABELS[p.type] || p.type, rank: p.rank, value: p.value });
    }
    if (ppType) {
      const hit = raw.find((p) => p && p.type === ppType);
      if (hit && hit.rank) rankInfo = { rank: hit.rank, value: hit.value, source: 'pitpal.rocks' };
    }
  } catch (e) { /* ignore */ }
  if (!rankInfo && PITPAL_STAT_MAP[stat]) {
    try {
      const found = await pitPandaRankOf(uuid, stat, value);
      if (found) rankInfo = { rank: found.rank, value: found.value, source: 'pitpanda.rocks' };
    } catch (e) { /* ignore */ }
  }
  const ranks = positions.map((p) => p.rank).filter((r) => typeof r === 'number' && r > 0);
  return {
    success: true, uuid, name: data.name, formattedName: data.formattedName || data.name,
    level: data.level, prestige: data.prestige,
    stat, label: STAT_LABELS[stat] || stat, value, rank: rankInfo, positions,
    trackedPlayers: ranks.length ? Math.max(...ranks) : null,
  };
}

/* ---------------- Pit achievements catalogue (Hypixel public resources, keyless) ---------------- */

function transformPitAchievements(resp) {
  const games = (resp && resp.achievements) || {};
  const pit = games.pit || {};
  const one = [];
  for (const key of Object.keys(pit.one_time || {})) {
    const a = pit.one_time[key] || {};
    one.push({
      key, name: a.name || key.replace(/_/g, ' '), description: a.description || '',
      points: Number(a.points) || 0, gamePercentUnlocked: a.gamePercentUnlocked, globalPercentUnlocked: a.globalPercentUnlocked,
    });
  }
  const tiered = [];
  for (const key of Object.keys(pit.tiered || {})) {
    const a = pit.tiered[key] || {};
    const tiers = (a.tiers || []).filter((t) => t && typeof t === 'object')
      .map((t) => ({ tier: Number(t.tier) || 0, points: Number(t.points) || 0, amount: t.amount }))
      .sort((x, y) => x.tier - y.tier);
    tiered.push({
      key, name: a.name || key.replace(/_/g, ' '), description: a.description || '', tiers,
      maxPoints: tiers.reduce((s, t) => s + t.points, 0),
    });
  }
  one.sort((a, b) => (b.points - a.points) || String(a.name).localeCompare(String(b.name)));
  tiered.sort((a, b) => String(a.name).localeCompare(String(b.name)));
  return {
    success: true, source: 'api.hypixel.net /v2/resources/achievements',
    lastUpdated: resp ? resp.lastUpdated : null, oneTime: one, tiered,
    totalPoints: one.reduce((s, a) => s + a.points, 0) + tiered.reduce((s, t) => s + t.maxPoints, 0),
  };
}

async function apiAchievements() {
  const url = 'https://api.hypixel.net/v2/resources/achievements';
  try {
    let data = null;
    let cache = null;
    let cacheKey = null;
    try {
      cache = caches.default;
      cacheKey = new Request(url, { method: 'GET' });
      const hit = await cache.match(cacheKey);
      if (hit) data = await hit.json();
    } catch (e) { cache = null; }
    if (!data) {
      data = await fetchJson(url, {}, 20000);
      if (cache && cacheKey) {
        try {
          await cache.put(cacheKey, new Response(JSON.stringify(data), {
            headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=43200' },
          }));
        } catch (e) { /* ignore */ }
      }
    }
    return transformPitAchievements(data);
  } catch (e) {
    return { success: false, error: String((e && e.message) || e) };
  }
}

/* ---------------- items / search / tracking ---------------- */

async function apiItems(env, qs) {
  const q = (qs.get('q') || '').trim();
  const limit = Math.max(1, Math.min(200, intParam(qs, 'limit', 60) || 60));
  const itemType = (qs.get('type') || '').trim().toLowerCase();
  const tier = intParam(qs, 'tier', 0);
  let rows;
  try {
    rows = await env.DB.prepare(
      `SELECT uuid, player_name, location, item_id, meta, name, lore, enchants, nonce, item_key, updated_at FROM items ORDER BY updated_at DESC`
    ).all();
  } catch (e) {
    return { success: false, error: String(e.message || e), query: q, count: 0, items: [] };
  }
  const ql = q.toLowerCase();
  const out = [];
  for (const r of rows.results || []) {
    const it = DB.itemRowToDict(r);
    if (ql) {
      const hay = ((it.name || '') + ' ' + (it.lore || []).join(' ') + ' ' + JSON.stringify(it.enchants || []) + ' ' + (it.player || '') + ' ' + (it.nonce || '')).toLowerCase();
      if (!hay.includes(ql)) continue;
    }
    if (itemType) {
      const ids = ITEM_TYPE_MAP[itemType];
      if (itemType === 'other') {
        if (Object.values(ITEM_TYPE_MAP).some((v) => v.includes(Number(it.itemId)))) continue;
      } else if (ids && !ids.includes(Number(it.itemId))) continue;
    }
    if (tier) {
      const ench = it.enchants || [];
      if (!ench.some((e) => e && Number(e.tier) >= tier)) continue;
    }
    out.push(it);
    if (out.length >= limit) break;
  }
  return { success: true, query: q, type: itemType, tier, count: out.length, items: out };
}

async function apiSearchPlayers(env, qs) {
  const q = (qs.get('q') || '').trim().toLowerCase();
  if (!q) return { success: true, players: [] };
  const limit = Math.max(1, Math.min(20, intParam(qs, 'limit', 8) || 8));
  let rows;
  try {
    rows = await env.DB.prepare('SELECT uuid, name, data FROM players WHERE name_lower LIKE ? ORDER BY name_lower LIMIT ?').bind(q + '%', limit).all();
  } catch (e) {
    return { success: true, players: [] };
  }
  const players = [];
  for (const r of rows.results || []) {
    let d = {};
    try { d = JSON.parse(r.data); } catch (e) { d = {}; }
    players.push({ uuid: r.uuid, name: r.name, formattedName: d.formattedName, isDemo: false });
  }
  return { success: true, players };
}

async function apiItemHistory(env, key) {
  key = String(key || '').trim();
  if (!key) return { success: false, error: 'No nonce given.' };
  let rows;
  let holders;
  try {
    rows = (await env.DB.prepare('SELECT * FROM item_events WHERE nonce = ? ORDER BY id ASC').bind(key).all()).results || [];
    holders = (await env.DB.prepare('SELECT DISTINCT uuid, player_name FROM items WHERE item_key = ? OR nonce = ?').bind(key, key).all()).results || [];
  } catch (e) {
    return { success: false, error: String(e.message || e) };
  }
  if (!rows.length) {
    return { success: false, error: `No item history recorded for ${key}. Look up a player holding it first.` };
  }
  const events = rows.map(DB.eventRowToDict);
  const owners = [];
  const ownerMap = {};
  const latest = events[events.length - 1];
  for (const ev of events) {
    const u = ev.uuid;
    if (!ownerMap[u]) {
      ownerMap[u] = { uuid: u, name: ev.playerName, firstSeen: ev.ts, lastSeen: ev.lastSeenTs, events: 0 };
      owners.push(ownerMap[u]);
    }
    const o = ownerMap[u];
    o.events += 1;
    o.lastSeen = Math.max(o.lastSeen, ev.lastSeenTs);
    o.name = ev.playerName || o.name;
  }
  for (const o of owners) o.current = (o.uuid === latest.uuid);
  return {
    success: true, nonce: key,
    kind: key.startsWith('p:') ? 'plain' : 'mystic',
    firstSeen: events[0].ts,
    lastSeen: Math.max(...events.map((ev) => ev.lastSeenTs)),
    current: latest, owners,
    holders: holders.map((h) => ({ uuid: h.uuid, name: h.player_name })),
    events,
  };
}

async function apiTracking(env, qs) {
  const type = (qs.get('type') || '').trim().toLowerCase();
  const limit = Math.max(1, Math.min(200, intParam(qs, 'limit', 50) || 50));
  let rows;
  try {
    if (['first_seen', 'owner_change', 'state_change'].includes(type)) {
      rows = (await env.DB.prepare('SELECT * FROM item_events WHERE event = ? ORDER BY ts DESC, id DESC LIMIT ?').bind(type, limit).all()).results || [];
    } else {
      rows = (await env.DB.prepare('SELECT * FROM item_events ORDER BY ts DESC, id DESC LIMIT ?').bind(limit).all()).results || [];
    }
  } catch (e) {
    return { success: false, error: String(e.message || e), type, count: 0, events: [] };
  }
  const events = rows.map(DB.eventRowToDict);
  return { success: true, type, count: events.length, events };
}

async function apiRecent(env, qs) {
  const limit = Math.max(1, Math.min(50, intParam(qs, 'limit', 12) || 12));
  let rows;
  try {
    rows = (await env.DB.prepare('SELECT uuid, name, data FROM players ORDER BY updated_at DESC LIMIT ?').bind(limit).all()).results || [];
  } catch (e) {
    return { success: true, players: [] };
  }
  const out = [];
  for (const r of rows) {
    let d;
    try { d = JSON.parse(r.data); } catch (e) { continue; }
    out.push({
      uuid: r.uuid, name: r.name, formattedName: d.formattedName, formattedLevel: d.formattedLevel,
      gold: d.gold, playtime: d.playtime, prestige: d.prestige, level: d.level, isDemo: false,
    });
  }
  return { success: true, players: out };
}

async function apiRandom(env) {
  try {
    const row = await env.DB.prepare('SELECT uuid, name FROM players ORDER BY RANDOM() LIMIT 1').first();
    if (row) return { success: true, uuid: row.uuid, name: row.name, source: 'local' };
  } catch (e) { /* fall through */ }
  try {
    const resp = await ppGet('/api/randomplayers', 12000);
    const players = resp.players || [];
    if (players.length) {
      const p = players[Math.floor(Math.random() * players.length)];
      return { success: true, uuid: dashUuid(String(p.uuid || '')), name: stripMc(p.name || ''), source: 'pitpanda' };
    }
  } catch (e) { /* ignore */ }
  return { success: false, error: 'No cached players yet.' };
}

/* ---------------- PitPal public API proxy (players hub) ---------------- */

async function apiPitpal(kind, qs) {
  const base = 'https://pitpal.rocks';
  try {
    if (kind === 'active') {
      const limit = Math.max(1, Math.min(24, intParam(qs, 'limit', 8) || 8));
      const j = await fetchJson(base + '/api/ign/random-high-xp?limit=' + limit, {}, 15000);
      const players = [];
      for (const p of j.data || []) {
        if (!p || typeof p !== 'object') continue;
        players.push({
          uuid: dashUuid(String(p.uuid || '')),
          ign: p.ign || stripMc(p.name || ''),
          name: p.name || p.ign || '?',
          level: p.level || '',
          feathers: Number(p.feathers) || 0, cactus: Number(p.cactus) || 0,
          vile: Number(p.vile) || 0, gems: Number(p.gems) || 0,
        });
      }
      return { success: true, source: 'pitpal.rocks', players };
    }
    if (kind === 'autocomplete') {
      const q = (qs.get('q') || '').trim();
      if (!q) return { success: true, source: 'pitpal.rocks', players: [] };
      const limit = Math.max(1, Math.min(20, intParam(qs, 'limit', 8) || 8));
      const j = await fetchJson(base + '/api/ign/autocomplete?q=' + encodeURIComponent(q) + '&limit=' + limit + '&searchBy=player', {}, 12000);
      const players = [];
      for (const p of j.data || []) {
        if (!p || typeof p !== 'object') continue;
        players.push({
          uuid: dashUuid(String(p.uuid || '')),
          ign: p.ign || stripMc(p.name || ''),
          name: p.name || p.ign || '?',
          level: p.level || '',
          xp: Number(p.xp) || 0,
        });
      }
      return { success: true, source: 'pitpal.rocks', players };
    }
    if (kind === 'wrapped-stats') {
      const j = await fetchJson(base + '/api/ign/wrapped-stats', {}, 15000);
      return { success: true, source: 'pitpal.rocks', stats: j.data || {} };
    }
    if (kind === 'latest-wipe') {
      const j = await fetchJson(base + '/api/ign/latest-wipe', {}, 15000);
      return { success: true, source: 'pitpal.rocks', wipe: j.data || {} };
    }
    if (kind === 'wrapped') {
      const ident = (qs.get('uuid') || '').trim();
      if (!ident) return { success: false, error: 'No player given.' };
      const j = await fetchJson(base + '/api/ign/wrapped-year-positions/' + encodeURIComponent(ident), {}, 20000);
      return { success: true, source: 'pitpal.rocks', positions: j.data || null };
    }
    return { success: false, error: 'Unknown pitpal endpoint: ' + kind };
  } catch (e) {
    return { success: false, error: String((e && e.message) || e) };
  }
}

/* ---------------- similar items ---------------- */

function parseEnchantParam(value) {
  const out = [];
  for (const part of String(value || '').split(',')) {
    const p = part.trim();
    if (!p || p.indexOf(':') === -1) continue;
    const i = p.lastIndexOf(':');
    const key = p.slice(0, i);
    const tier = parseInt(p.slice(i + 1), 10);
    if (key && isFinite(tier)) out.push({ key, tier });
  }
  return out;
}

async function cachedNameMap(env, uuids) {
  const map = {};
  try {
    const res = await env.DB.prepare('SELECT uuid, name FROM players LIMIT 5000').all();
    for (const r of res.results || []) map[r.uuid] = r.name;
  } catch (e) { /* ignore */ }
  const missing = [];
  for (const u of new Set(uuids.filter(Boolean))) if (!map[u] && missing.length < 12) missing.push(u);
  if (missing.length) {
    const resolved = await resolveNames(missing, 12);
    Object.assign(map, resolved);
  }
  return map;
}

async function mapPitPandaItems(resp, target, nameMap) {
  const out = [];
  for (const raw of resp.items || []) {
    const it = raw.item || {};
    const nonce = String(raw.nonce || it.nonce || '');
    const ownerUuid = dashUuid(String(raw.owner || ''));
    const lore = (it.desc || []).map(String);
    let ench = parseEnchantsFromLore(lore);
    if (!ench.length) ench = target || [];
    const lastSeen = raw.lastseen;
    out.push({
      uuid: ownerUuid,
      player: (nameMap && nameMap[ownerUuid]) || (ownerUuid ? ownerUuid.slice(0, 8) : 'unknown'),
      location: null, itemId: it.id, damage: it.meta, name: it.name || 'Mystic item', lore, enchants: ench,
      nonce, key: nonce,
      lastSeen: typeof lastSeen === 'number' ? lastSeen * 1000 : null,
      source: 'pitpanda',
    });
  }
  return out;
}

async function apiSimilar(env, qs) {
  const target = parseEnchantParam(qs.get('e') || '');
  if (!target.length) return { success: false, error: 'No enchants given.' };
  const limit = Math.max(1, Math.min(100, intParam(qs, 'limit', 40) || 40));
  const excludeNonce = (qs.get('nonce') || '').trim();
  const targetSet = new Set(target.map((e) => e.key + ':' + e.tier));
  const targetSig = Array.from(targetSet).sort().join(',');
  const targetKeys = new Set(target.map((e) => e.key));
  // PitPanda's itemsearch uses "<key><tier>" pairs (e.g. "regularity2,billy2")
  const externalQuery = target.slice()
    .sort((a, b) => (a.key === b.key ? a.tier - b.tier : (a.key < b.key ? -1 : 1)))
    .map((e) => e.key + e.tier).join(',');

  const local = [];
  const close = [];
  let all = [];
  try { all = await DB.queryAllItems(env.DB); } catch (e) { all = []; }
  for (const it of all) {
    const pairs = (it.enchants || []).filter((e) => e && e.key).map((e) => [String(e.key), Number(e.tier) || 0]);
    if (!pairs.length) continue;
    if (excludeNonce && String(it.nonce || '') === excludeNonce) continue;
    const sig = pairs.map((p) => p[0] + ':' + p[1]).sort().join(',');
    if (sig === targetSig) {
      local.push(it);
    } else {
      const keySet = new Set(pairs.map((p) => p[0]));
      if (keySet.size === targetKeys.size && Array.from(keySet).every((k) => targetKeys.has(k))) {
        it.matchNote = 'same enchants, different tiers';
        close.push(it);
      }
    }
  }

  let external = [];
  let externalError = null;
  try {
    const resp = await ppGet('/api/itemsearch/' + encodeURIComponent(externalQuery).replace(/%2C/g, ','), 15000);
    let items = await mapPitPandaItems(resp, target, {});
    if (excludeNonce) items = items.filter((x) => x.nonce !== excludeNonce);
    items = items.slice(0, limit);
    const names = await cachedNameMap(env, items.map((x) => x.uuid));
    for (const e of items) if (names[e.uuid]) e.player = names[e.uuid];
    external = items;
  } catch (e) {
    externalError = String(e.message || e);
  }

  return {
    success: true, enchants: target, query: externalQuery,
    local: local.slice(0, limit), close: close.slice(0, limit), external, externalError,
  };
}

/* ---------------- global search ---------------- */

function parseTierToken(tok) {
  tok = String(tok || '').trim().toLowerCase();
  if (/^[123]$/.test(tok)) return Number(tok);
  return { i: 1, ii: 2, iii: 3 }[tok] || 0;
}

function matchEnchantToken(token) {
  const idx = enchantIndex();
  const t = String(token || '').trim().toLowerCase();
  if (!t || SEARCH_TEXT_STOPWORDS.has(t)) return [];
  const mapped = idx.slang[t] || t;
  const hits = [];
  for (const name of Object.keys(idx.byName)) {
    if (name.startsWith(mapped)) {
      const key = idx.byName[name];
      const info = idx.byKey[key] || {};
      hits.push({ key, name: info.name || name, type: info.type, rare: !!info.rare });
    }
  }
  return hits;
}

function enrichItem(it, rareKeys) {
  const ench = (it.enchants || []).filter((e) => e && typeof e === 'object');
  it.enchCount = ench.length;
  it.tokens = ench.reduce((s, e) => s + (Number(e.tier) || 0), 0);
  it.rare = ench.some((e) => rareKeys.has(String(e.key)));
  return it;
}

async function apiGlobalSearch(env, qs) {
  const q = (qs.get('q') || '').trim();
  const player = (qs.get('player') || '').trim();
  let parsedTier = intParam(qs, 'tier', 0);
  let minEnch = intParam(qs, 'min_ench', 0);
  let maxEnch = intParam(qs, 'max_ench', 0);
  const itemType = (qs.get('type') || '').trim().toLowerCase();
  const rare = intParam(qs, 'rare', 0);
  let minTokens = intParam(qs, 'min_tokens', 0);
  let maxTokens = intParam(qs, 'max_tokens', 0);
  const limit = Math.max(1, Math.min(100, intParam(qs, 'limit', 40) || 40));

  const tokens = q.toLowerCase().split(/\s+/).filter(Boolean);
  const textTokens = [];
  const matched = [];
  let i = 0;
  while (i < tokens.length) {
    const tok = tokens[i];
    if ((tok === 'tier' || tok === 't') && i + 1 < tokens.length) {
      const tv = parseTierToken(tokens[i + 1]);
      if (tv) { parsedTier = tv; i += 2; continue; }
    }
    if (/^t[123]$/.test(tok)) { parsedTier = Number(tok[1]); i += 1; continue; }
    if ((tok === 'tokens' || tok === 'token') && i + 1 < tokens.length && /^\d+$/.test(tokens[i + 1])) {
      minTokens = Math.max(minTokens, Number(tokens[i + 1]));
      i += 2;
      continue;
    }
    const hits = matchEnchantToken(tok);
    if (hits.length) { matched.push(...hits); i += 1; continue; }
    textTokens.push(tok);
    i += 1;
  }
  const matchedKeys = [];
  for (const h of matched) if (!matchedKeys.includes(h.key)) matchedKeys.push(h.key);

  const rareKeys = enchantIndex().rareKeys;
  const playerLower = player.toLowerCase();
  const playerUndashed = playerLower.replace(/-/g, '');

  const passes = (it) => {
    const pairs = (it.enchants || []).filter((e) => e && e.key).map((e) => [String(e.key), Number(e.tier) || 0]);
    const hay = ((it.name || '') + ' ' + (it.lore || []).join(' ') + ' ' + String(it.nonce == null ? '' : it.nonce) + ' ' + String(it.key == null ? '' : it.key)).toLowerCase();
    if (playerLower) {
      const inName = String(it.player || '').toLowerCase().includes(playerLower);
      const inUuid = String(it.uuid || '').replace(/-/g, '').toLowerCase().includes(playerUndashed);
      if (!inName && !inUuid) return false;
    }
    if (textTokens.length && !textTokens.every((t) => hay.includes(t))) return false;
    if (matchedKeys.length) {
      for (const k of matchedKeys) {
        const tiers = pairs.filter((p) => p[0] === k).map((p) => p[1]);
        if (!tiers.length) return false;
        if (parsedTier && !tiers.includes(parsedTier)) return false;
      }
    } else if (parsedTier) {
      if (!pairs.some((p) => p[1] === parsedTier)) return false;
    }
    if (itemType) {
      const ids = ITEM_TYPE_MAP[itemType];
      if (itemType === 'other') {
        if (Object.values(ITEM_TYPE_MAP).some((v) => v.includes(Number(it.itemId)))) return false;
      } else if (ids && !ids.includes(Number(it.itemId))) return false;
    }
    if (minEnch && it.enchCount < minEnch) return false;
    if (maxEnch && it.enchCount > maxEnch) return false;
    if (minTokens && it.tokens < minTokens) return false;
    if (maxTokens && it.tokens > maxTokens) return false;
    if (rare && !it.rare) return false;
    return true;
  };

  let all = [];
  try { all = await DB.queryAllItems(env.DB); } catch (e) { all = []; }
  const localMatched = [];
  for (const it of all) {
    enrichItem(it, rareKeys);
    if (passes(it)) localMatched.push(it);
  }
  let total = localMatched.length;
  const items = localMatched.slice(0, limit);

  // Also search PitPanda's global item index when enchants were recognised.
  if (matchedKeys.length && items.length < limit) {
    const extQuery = matched.map((m) => m.key + (parsedTier || '')).join(',');
    try {
      const resp = await ppGet('/api/itemsearch/' + encodeURIComponent(extQuery).replace(/%2C/g, ','), 15000);
      const seenKeys = new Set(items.map((x) => x.key || x.nonce).filter(Boolean));
      let ext = await mapPitPandaItems(resp, matched.map((m) => ({ key: m.key, tier: parsedTier || 0 })), {});
      ext = ext.map((x) => enrichItem(x, rareKeys));
      const names = await cachedNameMap(env, ext.map((x) => x.uuid));
      for (const x of ext) {
        if (names[x.uuid]) x.player = names[x.uuid];
        if (seenKeys.has(x.key)) continue;
        if (!passes(x)) continue;
        seenKeys.add(x.key);
        total += 1;
        if (items.length < limit) items.push(x);
      }
    } catch (e) { /* external index unavailable — local results still shown */ }
  }

  let playersOut = [];
  if (q) {
    try {
      const res = await env.DB.prepare('SELECT uuid, name, data FROM players WHERE name_lower LIKE ? ORDER BY name_lower LIMIT 6').bind('%' + q.toLowerCase() + '%').all();
      for (const r of res.results || []) {
        let d = {};
        try { d = JSON.parse(r.data); } catch (e) { d = {}; }
        playersOut.push({ uuid: r.uuid, name: r.name, formattedName: d.formattedName, level: d.level, prestige: d.prestige, isDemo: false });
      }
    } catch (e) { playersOut = []; }
    // Also ask PitPal's autocomplete so ANY Pit player name is found, even ones never looked up here.
    if (playersOut.length < 10) {
      try {
        const ac = await fetchJson('https://pitpal.rocks/api/ign/autocomplete?q=' + encodeURIComponent(q) + '&limit=8&searchBy=player', {}, 8000);
        const seen = new Set(playersOut.map((p) => p.uuid));
        for (const p of ac.data || []) {
          if (!p || typeof p !== 'object') continue;
          const u = dashUuid(String(p.uuid || ''));
          if (!u || seen.has(u)) continue;
          seen.add(u);
          playersOut.push({
            uuid: u, name: p.ign || stripMc(p.name || ''), formattedName: p.name || p.ign,
            level: null, prestige: null, isDemo: false, source: 'pitpal.rocks', levelText: p.level || '',
          });
          if (playersOut.length >= 10) break;
        }
      } catch (e) { /* ignore */ }
    }
  }

  const enchantSuggestions = [];
  const seenKeys = new Set();
  for (const tok of tokens.concat([q])) {
    for (const h of matchEnchantToken(tok)) {
      if (!seenKeys.has(h.key)) { seenKeys.add(h.key); enchantSuggestions.push(h); }
    }
  }

  const statsOut = [];
  const ql = q.toLowerCase();
  if (ql) {
    for (const k of Object.keys(STAT_LABELS)) {
      if (k.toLowerCase().includes(ql) || STAT_LABELS[k].toLowerCase().includes(ql)) statsOut.push({ key: k, label: STAT_LABELS[k] });
      if (statsOut.length >= 8) break;
    }
  }

  const pagesOut = [];
  if (ql) {
    for (const pg of SEARCH_PAGES) {
      const hay = (pg.title + ' ' + pg.desc).toLowerCase();
      if (hay.includes(ql) || textTokens.some((t) => hay.includes(t))) pagesOut.push(pg);
    }
    if (tokens.some((t) => ['skin', 'skins', 'history', 'name'].includes(t))) {
      pagesOut.push({ title: 'Skin History (open any player → Skin History tab)', href: '#/', desc: 'Search a player, then open the Skin History tab.' });
    }
  }

  const pm = globalPriceMatches(q);

  return {
    success: true, query: q,
    parsed: {
      tier: parsedTier || null, enchants: matched, text: textTokens, player: player || null,
      minEnch, maxEnch, minTokens, maxTokens, rare: !!rare, type: itemType || null,
    },
    items, itemCount: total, players: playersOut,
    enchantSuggestions: enchantSuggestions.slice(0, 10), stats: statsOut, pages: pagesOut,
    prices: pm.prices, glossary: pm.glossary, currencies: pm.currencies,
  };
}

/* ---------------- prices ---------------- */

function priceTokens(q) {
  return String(q || '').toLowerCase().split(/\s+/).filter((t) => t.length >= 3 && !['the', 'and', 'for', 'with', 'stack', 'price', 'prices'].includes(t));
}

function priceItemHay(it) {
  return ((it.name || '') + ' ' + (it.aliases || []).join(' ') + ' ' + (it.category || '')).toLowerCase();
}

function priceItemQuoteMatch(it, q, toks) {
  return (it.quotes || []).some((qt) => {
    const qh = ((qt.price || '') + ' ' + (qt.source || '') + ' ' + (qt.speaker || '') + ' ' + (qt.note || '')).toLowerCase();
    return qh.includes(q) || toks.some((t) => qh.includes(t));
  });
}

/* Name/alias/category matches win (exact phrase first, then any token); quote text is only
   searched when no item name matched — so searching "vile" shows the Vile entry, not everything. */
function priceFilterItems(q, toks) {
  const all = PRICES.items || [];
  const exact = all.filter((it) => priceItemHay(it).includes(q));
  if (exact.length) return exact;
  const named = all.filter((it) => toks.some((t) => priceItemHay(it).includes(t)));
  if (named.length) return named;
  return all.filter((it) => priceItemQuoteMatch(it, q, toks));
}

function priceGlossaryMatch(glossary, q, toks) {
  const exact = glossary.filter((g) => String(g.term || '').toLowerCase().includes(q));
  if (exact.length) return exact;
  const named = glossary.filter((g) => toks.some((t) => String(g.term || '').toLowerCase().includes(t)));
  if (named.length) return named;
  return glossary.filter((g) => (g.term + ' ' + g.meaning + ' ' + (g.note || '')).toLowerCase().includes(q)
    || toks.some((t) => (g.term + ' ' + g.meaning).toLowerCase().includes(t)));
}

function priceLatestQuote(it) {
  const qs = (it.quotes || []).slice();
  if (!qs.length) return null;
  const marked = qs.find((x) => x.latest);
  if (marked) return marked;
  qs.sort((a, b) => (b.dateKey || 0) - (a.dateKey || 0));
  return qs[0];
}

function priceSummaryEntry(it) {
  const qt = priceLatestQuote(it) || {};
  return {
    name: it.name, category: it.category || '', aliases: it.aliases || [],
    price: qt.price || '', source: qt.source || '', speaker: qt.speaker || '',
    date: qt.date || '', url: qt.url || '', note: qt.note || '',
    quoteCount: (it.quotes || []).length, query: it.name,
  };
}

function globalPriceMatches(q, limit = 6) {
  const out = { prices: [], glossary: [], currencies: [] };
  q = String(q || '').trim().toLowerCase();
  if (!q) return out;
  const toks = priceTokens(q);
  out.prices = priceFilterItems(q, toks).slice(0, limit).map(priceSummaryEntry);
  out.glossary = priceGlossaryMatch(PRICES.glossary || [], q, toks).slice(0, limit)
    .map((g) => ({ term: g.term, meaning: g.meaning, note: g.note || '' }));
  const cur = [];
  for (const c of PRICES.currencies || []) {
    const hay = (c.name + ' ' + (c.kind || '')).toLowerCase();
    if (hay.includes(q) || toks.some((t) => hay.includes(t))) cur.push(c);
  }
  out.currencies = cur.slice(0, limit);
  return out;
}

async function apiPrices(env, qs) {
  const q = (qs.get('q') || '').trim().toLowerCase();
  const toks = priceTokens(q);
  let items = PRICES.items || [];
  let glossary = PRICES.glossary || [];
  let listings = [];
  try { listings = await fetchPitPalListings(40); } catch (e) { listings = PRICES.listings || []; }

  if (q) {
    items = priceFilterItems(q, toks);
    glossary = priceGlossaryMatch(glossary, q, toks);
    listings = listings.filter((l) => {
      const hay = (l.has || []).map((it) => (it.name || '') + ' ' + (it.enchants || []).map((e) => e.key || '').join(' ')).join(' ').toLowerCase();
      return hay.includes(q) || (l.description || '').toLowerCase().includes(q) || (l.user || '').toLowerCase().includes(q);
    });
  }
  let totalQuotes = 0;
  for (const it of items) totalQuotes += (it.quotes || []).length;

  return Object.assign({}, PRICES, {
    success: true, query: q, items, itemCount: items.length, quoteCount: totalQuotes,
    glossary, listings: listings.slice(0, 20),
  });
}

/* ---------------- stat card SVG ---------------- */

function buildCardSvg(d) {
  const st = d.stats || {};
  const name = escapeXml(stripMc(d.formattedName || d.name || '?'));
  const level = escapeXml(stripMc(d.formattedLevel || ''));
  const boxes = [
    ['Kills', fmtInt(st.kills || 0)],
    ['K/D', (Number(st.kdr) || 0).toFixed(2)],
    ['Best Streak', fmtInt(st.highestStreak || 0)],
    ['Lifetime Gold', fmtInt(st.lifetimeGold || 0) + 'g'],
    ['Playtime', fmtPlaytime(d.playtime)],
    ['Bounty', fmtInt(d.bounty || 0) + 'g'],
  ];
  const out = [
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 900 430" width="900" height="430" font-family="Segoe UI, Arial, sans-serif">',
    '<defs><linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#16251a"/><stop offset="1" stop-color="#0b100c"/></linearGradient></defs>',
    '<rect x="0" y="0" width="900" height="430" rx="26" fill="url(#bg)"/>',
    '<rect x="1" y="1" width="898" height="428" rx="25" fill="none" stroke="#2f4a38" stroke-width="2"/>',
    '<text x="42" y="92" font-size="58">\u{1F43C}</text>',
    '<text x="122" y="74" font-size="34" font-weight="700" fill="#e4efe6">' + name + '</text>',
    '<text x="122" y="108" font-size="20" fill="#6fe07d">' + level + '</text>',
  ];
  const coords = [[44, 150], [330, 150], [616, 150], [44, 258], [330, 258], [616, 258]];
  boxes.forEach(([label, value], idx) => {
    const [x, y] = coords[idx];
    out.push('<rect x="' + x + '" y="' + y + '" width="240" height="90" rx="16" fill="#16201a" stroke="#26382c" stroke-width="1.5"/>');
    out.push('<text x="' + (x + 20) + '" y="' + (y + 32) + '" font-size="13" fill="#8ea595" letter-spacing="1">' + escapeXml(label.toUpperCase()) + '</text>');
    out.push('<text x="' + (x + 20) + '" y="' + (y + 70) + '" font-size="29" font-weight="700" fill="#ffcc66">' + escapeXml(value) + '</text>');
  });
  out.push('<text x="44" y="398" font-size="13" fill="#5f7466">PitTool \u00b7 Hypixel Pit stats</text>');
  out.push('<text x="856" y="398" font-size="13" fill="#5f7466" text-anchor="end">cloudflare worker + d1</text>');
  out.push('</svg>');
  return out.join('\n');
}

async function handleCard(env, ident) {
  let data = null;
  try { data = await buildPlayerFromPitPanda(ident); } catch (e) { data = null; }
  if (!data) {
    try {
      const row = await DB.getCachedPlayer(env.DB, ident);
      if (row) data = JSON.parse(row.data);
    } catch (e) { /* ignore */ }
  }
  if (!data) return json({ success: false, error: 'Player not found.' });
  return new Response(buildCardSvg(data), {
    status: 200,
    headers: { 'Content-Type': 'image/svg+xml; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}

/* ---------------- router ---------------- */

export async function handleApi(request, env, url) {
  const path = url.pathname;
  const qs = url.searchParams;

  if (request.method === 'POST') {
    if (path === '/api/config') {
      return json({
        success: false,
        error: "This Cloudflare Worker version gets live player data from PitPanda's public API, so a Hypixel API key isn't needed or stored here. (Direct Hypixel lookups are supported by the local Python server.)",
      });
    }
    return json({ success: false, error: 'Not found' }, 404);
  }

  if (path === '/api/info') return json(await apiInfo(env));

  if (path === '/api/games') return json(await apiGames());
  if (path.startsWith('/api/game/')) {
    const rest = path.slice('/api/game/'.length);
    const slash = rest.indexOf('/');
    const slug = decodeURIComponent(slash === -1 ? rest : rest.slice(0, slash)).trim();
    const sub = slash === -1 ? '' : rest.slice(slash + 1);
    if (sub === 'leaderboard') return json(await apiGameLeaderboard(env, slug, qs));
    return json(await apiGame(env, slug, decodeURIComponent(sub).trim()));
  }

  if (path === '/api/quake') return json(await apiQuake(env, ''));
  if (path === '/api/quake/leaderboard') return json(await apiQuakeLeaderboard(qs));
  if (path.startsWith('/api/quake/')) {
    const ident = decodeURIComponent(path.slice('/api/quake/'.length)).trim();
    return json(await apiQuake(env, ident));
  }

  if (path.startsWith('/api/player/')) {
    const ident = decodeURIComponent(path.slice('/api/player/'.length)).trim();
    return json(await apiPlayer(env, ident));
  }

  if (path === '/api/leaderboard/player') return json(await apiLeaderboardPlayer(env, qs));
  if (path === '/api/leaderboard') return json(await apiLeaderboard(env, qs));
  if (path === '/api/items') return json(await apiItems(env, qs));
  if (path === '/api/search/global') return json(await apiGlobalSearch(env, qs));
  if (path === '/api/search') return json(await apiSearchPlayers(env, qs));
  if (path.startsWith('/api/item/')) {
    const key = decodeURIComponent(path.slice('/api/item/'.length)).trim();
    return json(await apiItemHistory(env, key));
  }
  if (path === '/api/tracking') return json(await apiTracking(env, qs));
  if (path === '/api/recent') return json(await apiRecent(env, qs));
  if (path === '/api/random') return json(await apiRandom(env));
  if (path.startsWith('/api/pitpal/')) return json(await apiPitpal(path.slice('/api/pitpal/'.length), qs));

  if (path.startsWith('/api/face/')) return handleImage(path.slice('/api/face/'.length), 'face');
  if (path.startsWith('/api/body/')) return handleImage(path.slice('/api/body/'.length), 'body');
  if (path.startsWith('/api/skin/')) return handleImage(path.slice('/api/skin/'.length), 'skin');
  if (path.startsWith('/api/skininfo/')) return handleSkinInfo(path.slice('/api/skininfo/'.length));
  if (path.startsWith('/api/skinhistory/')) {
    try {
      return await handleSkinHistory(path.slice('/api/skinhistory/'.length));
    } catch (e) {
      return json({ success: false, error: String((e && e.message) || e) });
    }
  }
  if (path.startsWith('/api/skinhash/') || path.startsWith('/api/facehash/') || path.startsWith('/api/bodyhash/')) {
    return json({ success: false, error: 'Unknown skin hash' }, 404);
  }

  if (path.startsWith('/api/card/') && path.endsWith('.svg')) {
    const ident = decodeURIComponent(path.slice('/api/card/'.length, -4)).trim();
    return handleCard(env, ident);
  }

  if (path === '/api/similar') return json(await apiSimilar(env, qs));
  if (path === '/api/prices') return json(await apiPrices(env, qs));
  if (path === '/api/enchants') return json(ENCHANTS);
  if (path === '/api/achievements') return json(await apiAchievements());

  return json({ success: false, error: 'Not found' }, 404);
}
