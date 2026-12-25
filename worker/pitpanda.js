/* PitPanda public API access + player/inventory conversion (same shape as the local Python server). */
import { USER_AGENT, PITPANDA_BASE, stripMc, dashUuid, isUuid, parseIsoMs } from './util.js';
import { parseEnchantsFromLore } from './data.js';

export async function fetchJson(url, opts = {}, timeoutMs = 15000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const r = await fetch(url, {
      signal: ctrl.signal,
      headers: Object.assign({ 'User-Agent': USER_AGENT, Accept: 'application/json' }, opts.headers || {}),
      method: opts.method || 'GET',
      body: opts.body,
    });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const text = await r.text();
    try { return JSON.parse(text); } catch (e) { throw new Error('Invalid JSON from ' + new URL(url).host); }
  } finally {
    clearTimeout(timer);
  }
}

export async function ppGet(path, timeoutMs = 15000) {
  const url = PITPANDA_BASE + path;
  // Edge-cache leaderboard pages for 5 minutes (they are read-heavy and PitPanda rate-limits bursts).
  const cacheable = path.indexOf('/api/leaderboard/') === 0;
  let cache = null;
  let cacheKey = null;
  if (cacheable) {
    try {
      cache = caches.default;
      cacheKey = new Request(url, { method: 'GET' });
      const hit = await cache.match(cacheKey);
      if (hit) return await hit.json();
    } catch (e) { cache = null; }
  }
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const r = await fetch(url, { signal: ctrl.signal, headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' } });
    if (r.status === 429) throw new Error('PitPanda rate limit reached (429) — wait a few seconds and try again.');
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const text = await r.text();
    let data;
    try { data = JSON.parse(text); } catch (e) { throw new Error('Invalid JSON from pitpanda.rocks'); }
    if (cache && cacheKey) {
      try {
        await cache.put(cacheKey, new Response(JSON.stringify(data), {
          headers: { 'Content-Type': 'application/json', 'Cache-Control': 'public, max-age=300' },
        }));
      } catch (e) { /* ignore cache write failures */ }
    }
    return data;
  } finally {
    clearTimeout(timer);
  }
}

/* Resolve a username or UUID to a dashed UUID via Mojang. */
export async function resolveUuid(ident) {
  ident = String(ident || '').trim();
  if (!ident) throw new Error('No player given.');
  if (isUuid(ident)) return dashUuid(ident);
  const enc = encodeURIComponent(ident);
  const urls = [
    'https://api.minecraftservices.com/minecraft/profile/lookup/name/' + enc,
    'https://api.mojang.com/users/profiles/minecraft/' + enc,
  ];
  for (const u of urls) {
    try {
      const d = await fetchJson(u, {}, 8000);
      if (d && d.id) return dashUuid(d.id);
    } catch (e) { /* try next */ }
  }
  throw new Error('Could not resolve player ' + ident);
}

/* Resolve up to `max` unknown UUIDs to usernames (Mojang session server), best effort. */
export async function resolveNames(uuids, max = 12) {
  const out = {};
  const list = Array.from(new Set((uuids || []).filter(Boolean))).slice(0, max);
  await Promise.all(list.map(async (u) => {
    try {
      const d = await fetchJson('https://sessionserver.mojang.com/session/minecraft/profile/' + String(u).replace(/-/g, ''), {}, 6000);
      if (d && d.name) out[u] = d.name;
    } catch (e) { /* ignore */ }
  }));
  return out;
}

export async function ppItemToOurs(it, slot, location) {
  if (!it || !it.name || !it.id) return null;
  const lore = (it.desc || []).map(String);
  let enchants = (it.mysticEnchants || []).map((e) => ({ key: String(e.key), tier: e.tier }));
  if (!enchants.length) enchants = parseEnchantsFromLore(lore);
  const out = {
    slot, location, id: it.id, count: it.count || 1,
    damage: it.meta != null ? it.meta : 0,
    name: String(it.name), lore,
    enchants,
    vanilla_enchants: (it.vanillaEnchants || []).map(String),
    nonce: it.nonce != null ? it.nonce : null,
  };
  const hay = (out.name + ' ' + lore.join(' ')).toLowerCase();
  out.mystic = !!enchants.length || out.nonce != null || hay.indexOf('mystic') !== -1;
  return out;
}

function calcPrestigeLevel(fl, ct) {
  let prestige = 0;
  let level = 0;
  let m = String(fl || '').match(/\[([IVXLCDM]+)-(\d+)\]/);
  if (m) {
    const rv = { I: 1, V: 5, X: 10, L: 50, C: 100, D: 500, M: 1000 };
    let tot = 0;
    let prev = 0;
    for (let i = m[1].length - 1; i >= 0; i--) {
      const v = rv[m[1][i]] || 0;
      if (v < prev) tot -= v; else { tot += v; prev = v; }
    }
    prestige = tot;
    level = Number(m[2]);
  } else {
    m = String(fl || '').match(/\[(\d+)\]/);
    if (m) level = Number(m[1]);
    else if (ct && ct.prestige != null) prestige = Number(ct.prestige) || 0;
    if (ct && ct.level != null) level = Number(ct.level) || 0;
  }
  return { prestige, level };
}

/* Fetch a player from PitPanda's public API and convert it into PitTool's player shape. */
export async function buildPlayerFromPitPanda(ident) {
  ident = String(ident || '').trim();
  if (!ident) throw new Error('Enter a player name or UUID.');
  const enc = encodeURIComponent(ident);
  const [botR, ctR] = await Promise.allSettled([
    ppGet('/api/bot/profile/' + enc),
    ppGet('/api/chattriggers/' + enc),
  ]);
  const bot = botR.status === 'fulfilled' && botR.value && botR.value.success ? botR.value.data : null;
  const ct = ctR.status === 'fulfilled' && ctR.value && ctR.value.success ? ctR.value.data : null;
  const doc = (bot && bot.doc) || (ct && ct.doc) || null;
  if (!doc) {
    const why = [];
    if (botR.status === 'rejected') why.push('bot profile: ' + (botR.reason && botR.reason.message || botR.reason));
    if (ctR.status === 'rejected') why.push('chattriggers: ' + (ctR.reason && ctR.reason.message || ctR.reason));
    throw new Error(
      "Player '" + ident + "' was not found in PitPanda's public cache" +
      (why.length ? ' (' + why.join('; ') + ')' : '') + '.'
    );
  }

  const n = (k) => { const x = Number(doc[k]); return isFinite(x) ? x : 0; };
  const kills = n('kills');
  const deaths = n('deaths');
  const assists = n('assists');
  const damageDealt = n('damageDealt');
  const damageReceived = n('damageReceived');
  const meleeDealt = n('meleeDamageDealt');
  const meleeRecv = n('meleeDamageReceived');
  const bowDealt = n('bowDamageDealt');
  const bowRecv = n('bowDamageReceived');
  const arrowsFired = n('arrowShots');
  const arrowHits = n('arrowHits');
  const playtime = n('playtime');
  const lifetimeGold = n('lifetimeGold');
  const hours = Math.max(playtime / 60, 1e-9);
  const darkPants = n('darkPants');
  const renown = n('renown');
  const r3 = (v) => Math.round(v * 1000) / 1000;

  const stats = {
    kills, assists, deaths,
    kdr: r3(doc.kdr != null ? Number(doc.kdr) : kills / Math.max(deaths, 1)),
    kadr: r3(doc.kadr != null ? Number(doc.kadr) : (kills + assists) / Math.max(deaths, 1)),
    damageDealt, damageReceived,
    damageRatio: r3(doc.damageRatio != null ? Number(doc.damageRatio) : damageDealt / Math.max(damageReceived, 1)),
    highestStreak: n('highestStreak'), xp: n('xp'),
    gold: Math.round(n('gold') * 100) / 100,
    lifetimeGold: Math.round(lifetimeGold * 100) / 100,
    playtime, contracts: n('contracts'), contractsStarted: n('contractsStarted'),
    contractsRatio: r3(doc.contractsRatio != null ? Number(doc.contractsRatio) : n('contracts') / Math.max(n('contractsStarted'), 1)),
    gapples: n('gapples'), gheads: n('gheads'), lavaBuckets: n('lavaBuckets'), soups: n('soups'),
    tierOnes: n('tierOnes'), tierTwos: n('tierTwos'), tierThrees: n('tierThrees'),
    darkPants, darkPantsT2: n('darkPantsT2'), leftClicks: n('leftClicks'), chatMessages: n('chatMessages'),
    wheatFarmed: n('wheatFarmed'), fishedAnything: n('fishedAnything'), fishedFish: n('fishedFish'),
    blocksBroken: n('blocksBroken'), blocksPlaced: n('blocksPlaced'), kingsQuests: n('kingsQuests'),
    sewerTreasures: n('sewerTreasures'), nightQuests: n('nightQuests'), renown,
    lifetimeRenown: n('lifetimeRenown') || (renown + 2 * darkPants),
    arrowShots: arrowsFired, arrowHits,
    bowAccuracy: r3(doc.bowAccuracy != null ? Number(doc.bowAccuracy) : arrowHits / Math.max(arrowsFired, 1)),
    swordHits: n('swordHits'), meleeDamageDealt: meleeDealt, meleeDamageReceived: meleeRecv,
    meleeDamageRatio: r3(doc.meleeDamageRatio != null ? Number(doc.meleeDamageRatio) : meleeDealt / Math.max(meleeRecv, 1)),
    bowDamageDealt: bowDealt, bowDamageReceived: bowRecv,
    bowDamageRatio: r3(doc.bowDamageRatio != null ? Number(doc.bowDamageRatio) : bowDealt / Math.max(bowRecv, 1)),
    jumpsIntoPit: n('jumpsIntoPit'), launcherLaunches: n('launcherLaunches'),
    totalJumps: n('totalJumps') || (n('jumpsIntoPit') + n('launcherLaunches')),
    joins: n('joins'), enderchestOpened: n('enderchestOpened'), diamondItemsPurchased: n('diamondItemsPurchased'),
    hiddenJewelsTriggered: n('hiddenJewelsTriggered'), fishingRodCasts: n('fishingRodCasts'), bountiesClaimed: n('bountiesClaimed'),
    ragePotatoesEaten: n('ragePotatoesEaten'), obsidianBroken: n('obsidianBroken'), ingotsPickedUp: n('ingotsPickedUp'),
    ingotsGold: Math.round(n('ingotsGold') * 100) / 100, vampireHealedHp: n('vampireHealedHp'), genesisPoints: n('genesisPoints'),
    xpHourly: Math.round((doc.xpHourly != null ? Number(doc.xpHourly) : n('xp') / hours) * 10) / 10,
    goldHourly: Math.round((doc.goldHourly != null ? Number(doc.goldHourly) : lifetimeGold / hours) * 10) / 10,
    killsHourly: Math.round((doc.killsHourly != null ? Number(doc.killsHourly) : kills / hours) * 10) / 10,
    killAssistHourly: Math.round((doc.killAssistHourly != null ? Number(doc.killAssistHourly) : (kills + assists) / hours) * 10) / 10,
  };

  const fl = stripMc((ct && ct.formattedLevel) || doc.formattedLevel || '');
  const { prestige, level } = calcPrestigeLevel(fl, ct);
  const formattedRank = doc.formattedRank || '\u00a77';
  const colouredName = doc.colouredName || ('\u00a7a' + (doc.name || '?'));
  const formattedName = (ct && ct.formattedName) || ((doc.rank && doc.rank !== 'NON') ? formattedRank + ' ' + colouredName : colouredName);

  const inv = (bot && bot.inventories) || {};
  const conv = async (items, loc) => {
    const out = [];
    for (let i = 0; i < (items || []).length; i++) out.push(await ppItemToOurs(items[i], i, loc));
    return out;
  };
  const inventories = {
    main: await conv(inv.main, 'main'),
    armor: await conv(inv.armor, 'armor'),
    enderchest: await conv(inv.enderchest, 'enderchest'),
    stash: await conv(inv.stash, 'stash'),
    well: await conv(inv.well, 'well'),
  };
  const mystics = [];
  for (const loc of Object.keys(inventories)) for (const it of inventories[loc]) if (it && it.mystic) mystics.push(it);

  const built = (items) => (items || []).filter((x) => x && x.name).map((x) => ({
    key: '', name: stripMc(x.name), description: (x.desc || []).map(String),
  }));
  const killstreaks = (inv.killstreaks || []).filter((x) => x && x.name).map((x) => {
    const desc = (x.desc || []).map(String);
    let interval = null;
    desc.forEach((l) => {
      const p = stripMc(l);
      if (p.indexOf('Triggers on:') !== -1) {
        const mm = p.match(/(\d+)\s*kills/);
        if (mm) interval = Number(mm[1]);
      }
    });
    return { key: '', name: stripMc(x.name), description: desc, interval };
  });
  const renownUnlocks = (inv.renownShop || []).filter((x) => x && x.name && (x.count || 0) > 0)
    .map((x) => ({ key: null, name: stripMc(x.name).trim(), tier: null, acquireDate: null }));
  const prestigeHistory = ((ct && ct.prestiges) || []).map((p, i) => ({
    prestige: i, timestamp: p.timestamp || null, gold: Number(p.gold || 0),
    unlocks: (p.unlocks || []).map((u) => ({ key: u.key, name: u.displayName || u.key, tier: u.tier, acquireDate: u.timestamp, type: u.type })),
  }));

  const prog = (p, fb) => (p && p.displayGoal) ? { value: p.displayCurrent || 0, max: p.displayGoal || 1 } : fb;
  const xpProgress = prog(bot && bot.xpProgress, { value: 0, max: 1 });
  const goldProgress = prog(bot && bot.goldProgress, { value: 0, max: 1 });
  const renownProgress = prog(bot && bot.renownProgress, null);
  const globalPositions = {};
  Object.keys((bot && bot.rankings) || {}).forEach((k) => {
    if (typeof bot.rankings[k] === 'number') globalPositions[k] = bot.rankings[k];
  });
  let flag = null;
  ((ct && ct.displays) || []).forEach((d) => {
    if (d && d.display_type === 'flag' && !flag) flag = { type: d.type, notes: d.notes };
  });
  if (!flag && doc.flag) flag = { type: doc.flag.type, notes: doc.flag.notes };

  const uuid = dashUuid(doc._id || (bot && bot.uuid) || (ct && ct.uuid) || '');
  const ts = Date.now();

  return {
    uuid, name: doc.name || '?', rank: doc.rank || 'NON', prefix: formattedRank,
    formattedName, level, prestige,
    formattedLevel: (ct && ct.formattedLevel) || doc.formattedLevel || '',
    xp: n('xp'), gold: stats.gold, playtime, bounty: n('bounty'), renown, bounties: [],
    xpProgress, goldProgress, renownProgress,
    online: !!(bot && bot.online), gameType: null,
    lastLogin: null,
    lastLogout: (ct && ct.lastLogout) || null,
    lastSave: (bot && bot.lastSave) || (ct && ct.lastSave) || parseIsoMs(doc.lastsave),
    lastInPit: parseIsoMs(doc.lastinpit),
    prestigeTimes: (doc.prestigeTimes || []).map(parseIsoMs).filter(Boolean),
    pitSupporter: !!doc.pitSupporter,
    discord: doc.discord || null, flag, allegiance: doc.allegiance || null,
    stats, inventories, mystics,
    perks: built(inv.perks), killstreaks, upgrades: built(inv.upgrades), renownUnlocks,
    prestigeHistory, globalPositions,
    source: 'pitpanda', sources: ['pitpanda'], updatedAt: ts, providerVersion: 5,
  };
}

/* Live PitPal trade listings (no prices exposed by their API; shown as recent offers). */
export async function fetchPitPalListings(limit = 30) {
  let data = [];
  try {
    const j = await fetchJson('https://pitpal.rocks/api/listings', {}, 12000);
    data = j && j.data ? j.data : [];
  } catch (e) {
    return [];
  }
  const out = [];
  for (const l of data.slice(0, limit)) {
    if (!l || typeof l !== 'object') continue;
    const has = [];
    for (const it of l.has || []) {
      if (it && typeof it === 'object') {
        has.push({
          name: it.name,
          nonce: it.nonce,
          enchants: (it.enchpit || []).filter((e) => e && typeof e === 'object').map((e) => ({ key: e.Key, tier: e.Level })),
        });
      }
    }
    out.push({
      id: l._id,
      user: ((l.user || {}).username) || 'unknown',
      createdAt: parseIsoMs(l.createdAt),
      updatedAt: parseIsoMs(l.updatedAt),
      description: String(l.description || '').slice(0, 200),
      has,
      url: 'https://pitpal.rocks/trades/browse',
    });
  }
  return out;
}
