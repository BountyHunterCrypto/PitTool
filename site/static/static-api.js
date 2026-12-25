/* PitTool static (GitHub Pages) data layer.
 * Intercepts /api/* fetch calls and serves them from bundled JSON + public CORS-enabled APIs
 * (PitPanda public API, Crafty.gg). Local-only features (item tracking DB, Hypixel key, skin
 * provider chain) need the Python server. */
(function () {
  'use strict';
  if (!window.PITTOOL_STATIC) return;

  const origFetch = window.fetch.bind(window);
  const cache = {};
  const now = () => Date.now();

  async function getJSON(url) {
    const r = await origFetch(url, { headers: { 'Accept': 'application/json' } });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return r.json();
  }
  async function staticJson(name) {
    if (!cache[name]) cache[name] = await getJSON('static/' + name);
    return cache[name];
  }

  const stripMc = (s) => String(s || '').replace(/\u00a7./g, '');
  const dashUuid = (u) => {
    u = String(u || '').replace(/-/g, '').toLowerCase();
    if (u.length !== 32) return u;
    return u.slice(0, 8) + '-' + u.slice(8, 12) + '-' + u.slice(12, 16) + '-' + u.slice(16, 20) + '-' + u.slice(20);
  };
  const ROMAN = { I: 1, II: 2, III: 3, IV: 4, V: 5 };
  const ENCHANT_SLANG = { exe: 'executioner', perun: "perun's wrath", cf: 'critically funky', moct: 'moctezuma', rgm: 'retro-gravity microcosm', dag: 'david and goliath', mlb: 'mega longbow', pcts: 'punisher', pct: 'punisher', ls: 'lifesteal', gboost: 'gold boost', gbump: 'gold bump', booboo: 'boo-boo', sweat: 'sweaty' };
  const STOPWORDS = { diamond: 1, gold: 1, iron: 1, wood: 1, wooden: 1, stone: 1, leather: 1, chainmail: 1, emerald: 1, red: 1, green: 1, blue: 1, yellow: 1, orange: 1, aqua: 1, dark: 1, fresh: 1, sword: 1, bow: 1, pants: 1, helmet: 1, chestplate: 1, leggings: 1, boots: 1, tier: 1, bread: 1, vile: 1, cactus: 1, feather: 1, feathers: 1, gem: 1, gems: 1, potion: 1, apple: 1 };

  let enchantData = null;
  async function enchantInfo() {
    if (!enchantData) {
      const d = await staticJson('enchants.json');
      const byKey = {}; const byName = {};
      (d.enchants || []).forEach((e) => {
        byKey[e.key] = e;
        byName[e.name.toLowerCase()] = e.key;
      });
      enchantData = { raw: d, byKey: byKey, byName: byName };
    }
    return enchantData;
  }

  async function parseEnchantsFromLore(lore) {
    const info = await enchantInfo();
    const found = []; const seen = {};
    (lore || []).forEach((raw) => {
      const plain = stripMc(raw).trim();
      const m = plain.match(/^(.*?)\s+(III|II|IV|V|I)$/);
      if (!m) return;
      let name = m[1].replace(/RARE!\s*/i, '').replace(/!/g, '').trim().toLowerCase().replace(/\s+/g, ' ');
      let key = info.byName[name];
      if (!key && name.indexOf(' ') !== -1) {
        const words = name.split(' ');
        for (let cut = words.length - 1; cut > 0 && !key; cut--) {
          const cand = words.slice(0, cut).join(' ');
          if (info.byName[cand]) key = info.byName[cand];
        }
      }
      const tier = ROMAN[m[2]];
      if (key && tier && !seen[key + ':' + tier]) { seen[key + ':' + tier] = 1; found.push({ key: key, tier: tier }); }
    });
    return found;
  }

  async function ppItemToOurs(it, slot, location) {
    if (!it || !it.name || !it.id) return null;
    const lore = (it.desc || []).map(String);
    let enchants = (it.mysticEnchants || []).map((e) => ({ key: String(e.key), tier: e.tier }));
    if (!enchants.length) enchants = await parseEnchantsFromLore(lore);
    const out = { slot: slot, location: location, id: it.id, count: it.count || 1, damage: it.meta != null ? it.meta : 0, name: String(it.name), lore: lore, enchants: enchants, vanilla_enchants: (it.vanillaEnchants || []).map(String), nonce: it.nonce != null ? it.nonce : null };
    const hay = (out.name + ' ' + lore.join(' ')).toLowerCase();
    out.mystic = !!enchants.length || out.nonce != null || hay.indexOf('mystic') !== -1;
    return out;
  }

  function itemKeyFor(it) {
    if (it.nonce !== null && it.nonce !== undefined && it.nonce !== '') return String(it.nonce);
    const id = it.id != null ? it.id : (it.itemId != null ? it.itemId : 0);
    const meta = it.damage != null ? it.damage : (it.meta != null ? it.meta : 0);
    return 'p:' + id + ':' + meta + ':' + stripMc(it.name).trim().toLowerCase();
  }

  async function buildStaticPlayer(ident) {
    let bot = null, ct = null;
    const enc = encodeURIComponent(ident);
    try { const r = await getJSON('https://pitpanda.rocks/api/bot/profile/' + enc); if (r && r.success) bot = r.data; } catch (e) { /* ignore */ }
    try { const r = await getJSON('https://pitpanda.rocks/api/chattriggers/' + enc); if (r && r.success) ct = r.data; } catch (e) { /* ignore */ }
    const doc = (bot && bot.doc) || (ct && ct.doc);
    if (!doc) {
      return { success: false, error: 'Player not found in PitPanda\'s public cache. The GitHub Pages version only has PitPanda data — run the local Python server for live Hypixel lookups.' };
    }
    const n = (k) => { const x = Number(doc[k]); return isFinite(x) ? x : 0; };
    const kills = n('kills'), deaths = n('deaths'), assists = n('assists');
    const damageDealt = n('damageDealt'), damageReceived = n('damageReceived');
    const meleeDealt = n('meleeDamageDealt'), meleeRecv = n('meleeDamageReceived');
    const bowDealt = n('bowDamageDealt'), bowRecv = n('bowDamageReceived');
    const arrowsFired = n('arrowShots'), arrowHits = n('arrowHits');
    const playtime = n('playtime'), lifetimeGold = n('lifetimeGold'), hours = Math.max(playtime / 60, 1e-9);
    const darkPants = n('darkPants'), renown = n('renown');
    const stats = {
      kills: kills, assists: assists, deaths: deaths,
      kdr: Math.round((doc.kdr != null ? Number(doc.kdr) : kills / Math.max(deaths, 1)) * 1000) / 1000,
      kadr: Math.round((doc.kadr != null ? Number(doc.kadr) : (kills + assists) / Math.max(deaths, 1)) * 1000) / 1000,
      damageDealt: damageDealt, damageReceived: damageReceived,
      damageRatio: Math.round((doc.damageRatio != null ? Number(doc.damageRatio) : damageDealt / Math.max(damageReceived, 1)) * 1000) / 1000,
      highestStreak: n('highestStreak'), xp: n('xp'), gold: Math.round(n('gold') * 100) / 100, lifetimeGold: Math.round(lifetimeGold * 100) / 100,
      playtime: playtime, contracts: n('contracts'), contractsStarted: n('contractsStarted'),
      contractsRatio: Math.round((doc.contractsRatio != null ? Number(doc.contractsRatio) : n('contracts') / Math.max(n('contractsStarted'), 1)) * 1000) / 1000,
      gapples: n('gapples'), gheads: n('gheads'), lavaBuckets: n('lavaBuckets'), soups: n('soups'),
      tierOnes: n('tierOnes'), tierTwos: n('tierTwos'), tierThrees: n('tierThrees'),
      darkPants: darkPants, darkPantsT2: n('darkPantsT2'), leftClicks: n('leftClicks'), chatMessages: n('chatMessages'),
      wheatFarmed: n('wheatFarmed'), fishedAnything: n('fishedAnything'), fishedFish: n('fishedFish'),
      blocksBroken: n('blocksBroken'), blocksPlaced: n('blocksPlaced'), kingsQuests: n('kingsQuests'),
      sewerTreasures: n('sewerTreasures'), nightQuests: n('nightQuests'), renown: renown,
      lifetimeRenown: n('lifetimeRenown') || (renown + 2 * darkPants),
      arrowShots: arrowsFired, arrowHits: arrowHits,
      bowAccuracy: Math.round((doc.bowAccuracy != null ? Number(doc.bowAccuracy) : arrowHits / Math.max(arrowsFired, 1)) * 1000) / 1000,
      swordHits: n('swordHits'), meleeDamageDealt: meleeDealt, meleeDamageReceived: meleeRecv,
      meleeDamageRatio: Math.round((doc.meleeDamageRatio != null ? Number(doc.meleeDamageRatio) : meleeDealt / Math.max(meleeRecv, 1)) * 1000) / 1000,
      bowDamageDealt: bowDealt, bowDamageReceived: bowRecv,
      bowDamageRatio: Math.round((doc.bowDamageRatio != null ? Number(doc.bowDamageRatio) : bowDealt / Math.max(bowRecv, 1)) * 1000) / 1000,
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
    let prestige = 0, level = 0;
    let m = fl.match(/\[([IVXLCDM]+)-(\d+)\]/);
    if (m) {
      const rv = { I: 1, V: 5, X: 10, L: 50, C: 100, D: 500, M: 1000 };
      let tot = 0, prev = 0;
      for (let i = m[1].length - 1; i >= 0; i--) { const v = rv[m[1][i]] || 0; if (v < prev) tot -= v; else { tot += v; prev = v; } }
      prestige = tot; level = Number(m[2]);
    } else {
      m = fl.match(/\[(\d+)\]/);
      if (m) level = Number(m[1]);
      else if (ct && ct.prestige != null) prestige = ct.prestige;
      if (ct && ct.level != null) level = ct.level;
    }
    const formattedRank = doc.formattedRank || '\u00a77';
    const colouredName = doc.colouredName || ('\u00a7a' + (doc.name || '?'));
    const formattedName = (ct && ct.formattedName) || ((doc.rank && doc.rank !== 'NON') ? formattedRank + ' ' + colouredName : colouredName);

    const inv = (bot && bot.inventories) || {};
    const conv = async (items, loc) => { const out = []; for (let i = 0; i < (items || []).length; i++) out.push(await ppItemToOurs(items[i], i, loc)); return out; };
    const inventories = {
      main: await conv(inv.main, 'main'), armor: await conv(inv.armor, 'armor'),
      enderchest: await conv(inv.enderchest, 'enderchest'), stash: await conv(inv.stash, 'stash'), well: await conv(inv.well, 'well'),
    };
    const mystics = [];
    Object.keys(inventories).forEach((loc) => inventories[loc].forEach((it) => { if (it && it.mystic) mystics.push(it); }));

    const built = (items) => (items || []).filter((x) => x && x.name).map((x) => ({ key: '', name: stripMc(x.name), description: (x.desc || []).map(String) }));
    const killstreaks = (inv.killstreaks || []).filter((x) => x && x.name).map((x) => {
      const desc = (x.desc || []).map(String); let interval = null;
      desc.forEach((l) => { const p = stripMc(l); if (p.indexOf('Triggers on:') !== -1) { const mm = p.match(/(\d+)\s*kills/); if (mm) interval = Number(mm[1]); } });
      return { key: '', name: stripMc(x.name), description: desc, interval: interval };
    });
    const renownUnlocks = (inv.renownShop || []).filter((x) => x && x.name && (x.count || 0) > 0).map((x) => ({ key: null, name: stripMc(x.name).trim(), tier: null, acquireDate: null }));
    const prestigeHistory = ((ct && ct.prestiges) || []).map((p, i) => ({ prestige: i, timestamp: p.timestamp || null, gold: Number(p.gold || 0), unlocks: (p.unlocks || []).map((u) => ({ key: u.key, name: u.displayName || u.key, tier: u.tier, acquireDate: u.timestamp, type: u.type })) }));

    const prog = (p, fb) => (p && p.displayGoal) ? { value: p.displayCurrent || 0, max: p.displayGoal || 1 } : fb;
    const xpProgress = prog(bot && bot.xpProgress, { value: 0, max: 1 });
    const goldProgress = prog(bot && bot.goldProgress, { value: 0, max: 1 });
    const renownProgress = prog(bot && bot.renownProgress, null);
    const globalPositions = {};
    Object.keys((bot && bot.rankings) || {}).forEach((k) => { if (typeof bot.rankings[k] === 'number') globalPositions[k] = bot.rankings[k]; });
    let flag = null;
    ((ct && ct.displays) || []).forEach((d) => { if (d && d.display_type === 'flag' && !flag) flag = { type: d.type, notes: d.notes }; });
    if (!flag && doc.flag) flag = { type: doc.flag.type, notes: doc.flag.notes };

    const uuid = dashUuid(doc._id || (bot && bot.uuid) || (ct && ct.uuid) || '');
    const ts = now();
    const itemHistory = {};
    const seenKeys = {};
    Object.keys(inventories).forEach((loc) => inventories[loc].forEach((it) => {
      if (!it) return;
      const k = itemKeyFor(it);
      if (seenKeys[k]) return;
      seenKeys[k] = 1;
      itemHistory[k] = {
        plain: k.indexOf('p:') === 0, firstSeen: ts, lastSeen: ts,
        owners: [{ uuid: uuid, name: doc.name || '?', firstSeen: ts, lastSeen: ts, events: 1, current: true }],
        ownerHistory: [{ uuid: uuid, name: doc.name || '?', firstSeen: ts, lastSeen: ts, events: 1, current: true }],
        ownersCount: 1, events: 1, traded: false, changed: false, previousOwners: [],
      };
    }));

    const data = {
      uuid: uuid, name: doc.name || '?', rank: doc.rank || 'NON', prefix: formattedRank,
      formattedName: formattedName, level: level, prestige: prestige,
      formattedLevel: (ct && ct.formattedLevel) || doc.formattedLevel || '',
      xp: n('xp'), gold: stats.gold, playtime: playtime, bounty: n('bounty'), renown: renown, bounties: [],
      xpProgress: xpProgress, goldProgress: goldProgress, renownProgress: renownProgress,
      online: !!(bot && bot.online), gameType: null,
      lastLogin: null, lastLogout: (ct && ct.lastLogout) || null,
      lastSave: (bot && bot.lastSave) || (ct && ct.lastSave) || null,
      discord: doc.discord || null, flag: flag, allegiance: doc.allegiance || null,
      stats: stats, inventories: inventories, mystics: mystics,
      perks: built(inv.perks), killstreaks: killstreaks, upgrades: built(inv.upgrades), renownUnlocks: renownUnlocks,
      prestigeHistory: prestigeHistory, globalPositions: globalPositions,
      source: 'pitpanda', sources: ['pitpanda'], updatedAt: ts,
    };
    return {
      success: true, data: data, history: [], positions: {}, itemHistory: itemHistory,
      presence: { online: data.online, tracked: false, lastChecked: null, lastOnline: null, lastLogout: data.lastLogout, sessions: [], sessionCount: 0, totalTrackedMs: 0 },
    };
  }

  /* ---------- skin history via Crafty.gg (CORS-enabled) with canvas face/body renders ---------- */
  function drawFace(img) {
    const c = document.createElement('canvas'); c.width = 64; c.height = 64;
    const x = c.getContext('2d'); x.imageSmoothingEnabled = false;
    x.drawImage(img, 8, 8, 8, 8, 0, 0, 64, 64);
    if (img.width >= 64 && img.height >= 64) x.drawImage(img, 40, 8, 8, 8, 0, 0, 64, 64);
    return c.toDataURL('image/png');
  }
  function drawBody(img) {
    const S = 6, c = document.createElement('canvas'); c.width = 16 * S; c.height = 32 * S;
    const x = c.getContext('2d'); x.imageSmoothingEnabled = false;
    const legacy = img.height < 64;
    const part = (base, over, dx, dy) => {
      x.drawImage(img, base[0], base[1], base[2], base[3], dx * S, dy * S, base[2] * S, base[3] * S);
      if (!legacy && over) x.drawImage(img, over[0], over[1], over[2], over[3], dx * S, dy * S, over[2] * S, over[3] * S);
    };
    part([8, 8, 8, 8], [40, 8, 8, 8], 4, 0);
    part([20, 20, 8, 12], [20, 36, 8, 12], 4, 8);
    part([44, 20, 4, 12], [44, 36, 4, 12], 0, 8);
    if (legacy) { x.save(); x.translate(16 * S, 0); x.scale(-1, 1); part([44, 20, 4, 12], null, 0, 8); x.restore(); }
    else part([36, 52, 4, 12], [52, 52, 4, 12], 12, 8);
    part([4, 20, 4, 12], [4, 36, 4, 12], 4, 20);
    if (legacy) { x.save(); x.translate(16 * S, 0); x.scale(-1, 1); part([4, 20, 4, 12], null, 0, 20); x.restore(); }
    else part([20, 52, 4, 12], [4, 52, 4, 12], 8, 20);
    return c.toDataURL('image/png');
  }
  function skinImages(dataUrl) {
    return new Promise((resolve) => {
      const img = new Image();
      img.onload = () => { try { resolve({ face: drawFace(img), body: drawBody(img) }); } catch (e) { resolve({ face: dataUrl, body: dataUrl }); } };
      img.onerror = () => resolve({ face: dataUrl, body: dataUrl });
      img.src = dataUrl;
    });
  }
  async function staticSkinHistory(uuid) {
    let cj;
    try { cj = await getJSON('https://api.crafty.gg/api/v2/players/' + encodeURIComponent(uuid)); }
    catch (e) { return { success: false, error: 'Could not reach Crafty.gg from this static page (' + e.message + ').' }; }
    const d = (cj && cj.data) || {};
    const skins = [];
    for (const sk of (d.skins || [])) {
      if (!sk.texture) continue;
      const dataUrl = 'data:image/png;base64,' + sk.texture;
      const imgs = await skinImages(dataUrl);
      skins.push({
        hash: sk.hash || ('skin' + skins.length), textureId: sk.hash || null,
        model: sk.slim ? 'slim' : 'classic',
        firstSeen: sk.created_at ? Date.parse(sk.created_at) : null,
        changedAt: sk.changed_at ? Date.parse(sk.changed_at) : null,
        lastSeen: null, active: false, sources: ['crafty.gg'],
        skinUrl: dataUrl, faceUrl: imgs.face, bodyUrl: imgs.body,
      });
    }
    skins.sort((a, b) => (b.firstSeen || b.changedAt || 0) - (a.firstSeen || a.changedAt || 0));
    if (skins.length) skins[0].active = true;
    const names = (d.usernames || []).map((u) => ({ name: u.username, changedAt: u.changed_at ? Date.parse(u.changed_at) : null, sources: ['crafty.gg'] }))
      .sort((a, b) => (a.changedAt || 0) - (b.changedAt || 0));
    return { success: true, uuid: uuid, currentHash: null, skins: skins, names: names, providers: { used: ['crafty.gg'], failed: [] }, refreshed: true };
  }

  /* ---------- leaderboards / similar / search / prices / enchants ---------- */
  /* Leaderboard page cache in localStorage (respects the pt_prefs_enabled opt-out). */
  function lbCacheGet(key) {
    try {
      if (localStorage.getItem('pt_prefs_enabled') === '0') return null;
      const raw = localStorage.getItem(key);
      if (!raw) return null;
      const o = JSON.parse(raw);
      return (o && typeof o.ts === 'number' && Array.isArray(o.rows)) ? o : null;
    } catch (e) { return null; }
  }
  function lbCacheSet(key, rows) {
    try {
      if (localStorage.getItem('pt_prefs_enabled') === '0') return;
      localStorage.setItem(key, JSON.stringify({ ts: Date.now(), rows: rows }));
    } catch (e) { /* quota — ignore */ }
  }

  async function staticLeaderboard(params) {
    const scope = params.get('scope') === 'global' ? 'global' : 'local';
    const stat = params.get('stat') || 'kills';
    const page = Math.max(1, parseInt(params.get('page') || '1', 10) || 1);
    let perPage = parseInt(params.get('per_page') || '25', 10) || 25;
    if ([25, 50, 100].indexOf(perPage) === -1) perPage = 25;
    if (scope !== 'global') {
      return { success: true, stat: stat, scope: 'local', source: 'local', total: 0, page: page, perPage: perPage, rows: [], static: true };
    }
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
    let lastErr = '';
    try {
      for (let k = 0; k < pagesNeeded; k++) {
        const pg = ppPage + k;
        const cacheKey = 'pt_lb_v1_' + stat + '_' + pg;
        const cached = lbCacheGet(cacheKey);
        let batch = null;
        if (cached && now - cached.ts < freshMs) { batch = cached.rows; cachedAt = cached.ts; }
        if (batch === null) {
          try {
            const resp = await getJSON('https://pitpanda.rocks/api/leaderboard/' + encodeURIComponent(stat) + '?page=' + pg);
            batch = resp.leaderboard || [];
            lbCacheSet(cacheKey, batch);
            cachedAt = now;
          } catch (e) {
            lastErr = e.message || String(e);
            if (cached && now - cached.ts < staleMs) { batch = cached.rows; staleUsed = true; cachedAt = cached.ts; }
            else throw e;
          }
        }
        lastFull = batch.length >= 100;
        for (let i = 0; i < batch.length; i++) {
          const r = batch[i];
          rows.push({ rank: pg * 100 + i + 1, uuid: dashUuid(r.uuid), name: stripMc(r.name), formattedName: r.name, value: r.score });
        }
        if (!lastFull) break;
      }
      const sliced = rows.slice(inPage, inPage + perPage);
      const hasMore = (rows.length > inPage + perPage) || (rows.length === inPage + perPage && lastFull);
      return { success: true, stat: stat, requestedStat: (params.get('stat') || 'kills'), scope: 'global', source: 'pitpanda', total: null, page: page, perPage: perPage, startRank: offset + 1, hasMore: hasMore, stale: staleUsed, cachedAt: cachedAt, rows: sliced };
    } catch (e) {
      return { success: false, error: 'PitPanda leaderboard failed (' + (lastErr || e.message || e) + '). PitPanda rate-limits bursts — wait a few seconds and press Retry; pages you already viewed are cached in this browser for 6 hours.' };
    }
  }

  async function staticLeaderboardPlayer(params) {
    const ident = (params.get('ident') || '').trim();
    const stat = params.get('stat') || 'kills';
    if (!ident) return { success: false, error: 'Enter a player name or UUID.' };
    try {
      const res = await buildStaticPlayer(ident);
      if (!res || !res.success) return { success: false, error: (res && res.error) || 'Player not found.' };
      const d = res.data;
      const value = (stat === 'level' || stat === 'prestige' || stat === 'bounty') ? d[stat] : ((d.stats || {})[stat]);
      return {
        success: true, uuid: d.uuid, name: d.name, formattedName: d.formattedName, level: d.level, prestige: d.prestige,
        stat: stat, value: value, rank: null, positions: [],
        note: 'Exact global rank needs the full backend (Render / Cloudflare Worker / local server) — on this static page only the stat value is shown.',
      };
    } catch (e) {
      return { success: false, error: String(e && e.message ? e.message : e) };
    }
  }

  async function mapPitPandaItems(resp, target) {
    const out = [];
    for (const raw of (resp.items || [])) {
      const it = raw.item || {};
      const lore = (it.desc || []).map(String);
      const ench = await parseEnchantsFromLore(lore);
      const lastSeen = raw.lastseen;
      out.push({
        uuid: dashUuid(String(raw.owner || '')), player: dashUuid(String(raw.owner || '')).slice(0, 8),
        location: null, itemId: it.id, damage: it.meta, name: it.name || 'Mystic item', lore: lore,
        enchants: ench.length ? ench : (target || []), nonce: String(raw.nonce || ''),
        key: String(raw.nonce || ''),
        lastSeen: typeof lastSeen === 'number' ? lastSeen * 1000 : null, source: 'pitpanda',
        tokens: ench.reduce((s, e) => s + (Number(e.tier) || 0), 0), enchCount: ench.length,
        rare: false,
      });
    }
    return out;
  }

  async function staticSimilar(params) {
    const e = params.get('e') || '';
    const nonce = params.get('nonce') || '';
    const target = e.split(',').map((s) => s.trim()).filter(Boolean).map((s) => { const i = s.lastIndexOf(':'); return i > 0 ? { key: s.slice(0, i), tier: Number(s.slice(i + 1)) } : null; }).filter(Boolean);
    if (!target.length) return { success: false, error: 'No enchants given.' };
    const query = target.map((x) => x.key + x.tier).join(',');
    try {
      const resp = await getJSON('https://pitpanda.rocks/api/itemsearch/' + encodeURIComponent(query));
      let ext = await mapPitPandaItems(resp, target);
      if (nonce) ext = ext.filter((x) => x.nonce !== String(nonce));
      return { success: true, enchants: target, query: query, local: [], close: [], external: ext, externalError: null };
    } catch (err) {
      return { success: true, enchants: target, query: query, local: [], close: [], external: [], externalError: err.message };
    }
  }

  async function staticGlobalSearch(params) {
    const q = (params.get('q') || '').trim();
    const tokens = q.toLowerCase().split(/\s+/).filter(Boolean);
    let tier = parseInt(params.get('tier') || '0', 10) || 0;
    const text = []; const matched = [];
    const info = await enchantInfo();
    let i = 0;
    while (i < tokens.length) {
      const tok = tokens[i];
      if ((tok === 'tier' || tok === 't') && i + 1 < tokens.length) {
        const tv = /^[123]$/.test(tokens[i + 1]) ? Number(tokens[i + 1]) : ({ i: 1, ii: 2, iii: 3 })[tokens[i + 1]];
        if (tv) { tier = tv; i += 2; continue; }
      }
      if (/^t[123]$/.test(tok)) { tier = Number(tok[1]); i++; continue; }
      if (STOPWORDS[tok]) { text.push(tok); i++; continue; }
      const t = ENCHANT_SLANG[tok] || tok;
      const hits = Object.keys(info.byName).filter((nm) => nm.indexOf(t) === 0 || nm === t);
      if (hits.length) { hits.forEach((nm) => { const key = info.byName[nm]; if (!matched.some((x) => x.key === key)) matched.push({ key: key, name: nm.replace(/\b\w/g, (c) => c.toUpperCase()), rare: false }); }); i++; continue; }
      text.push(tok); i++;
    }
    let items = []; let itemCount = 0; let externalError = null;
    if (matched.length) {
      const query = matched.map((m) => m.key + (tier || '')).join(',');
      try {
        const resp = await getJSON('https://pitpanda.rocks/api/itemsearch/' + encodeURIComponent(query));
        items = await mapPitPandaItems(resp, matched.map((m) => ({ key: m.key, tier: tier || 0 })));
        itemCount = items.length;
      } catch (e) { externalError = e.message; }
    }
    let players = [];
    if (q && !matched.length) {
      try {
        const r = await getJSON('https://pitpanda.rocks/api/playerDoc/' + encodeURIComponent(q));
        const d = r && r.Doc;
        if (d) players.push({ uuid: dashUuid(d._id), name: d.name, formattedName: (d.formattedRank || '') + ' ' + (d.colouredName || d.name), level: 0, prestige: 0 });
      } catch (e) { /* ignore */ }
    }
    const pages = [
      { title: 'Leaderboards (global)', href: '#/leaderboard?scope=global', desc: 'Global top-100 leaderboards via PitPanda.' },
      { title: 'Price Check & Currency table', href: '#/prices', desc: 'Community prices, currency comparison, slang glossary.' },
      { title: 'Enchant Guide', href: '#/enchants', desc: 'Every enchant, tier descriptions, tokens, enchanting rules.' },
      { title: 'Seed Tools', href: '#/tools', desc: 'Chunkbase launcher, backups, offline slime finder.' },
    ].filter((p) => !q || (p.title + ' ' + p.desc).toLowerCase().indexOf(q.toLowerCase()) !== -1);
    let pm = { prices: [], glossary: [], currencies: [] };
    try { pm = priceSummary(await staticJson('prices.json'), q); } catch (e) { /* ignore */ }
    return {
      success: true, query: q,
      parsed: { tier: tier || null, enchants: matched, text: text, player: params.get('player') || null, rare: false, minEnch: 0, maxEnch: 0, minTokens: 0, maxTokens: 0 },
      items: items, itemCount: itemCount, players: players,
      enchantSuggestions: matched.map((m) => ({ key: m.key, name: m.name, rare: false, type: 'any' })),
      stats: [], pages: pages, externalError: externalError,
      prices: pm.prices, glossary: pm.glossary, currencies: pm.currencies,
    };
  }

  /* Name-first price filtering: "vile" -> the Vile entry, not every item whose quotes mention vile. */
  function priceToks(q) {
    return String(q || '').toLowerCase().split(/\s+/).filter((t) => t.length >= 3 && ['the', 'and', 'for', 'with', 'stack', 'price', 'prices'].indexOf(t) === -1);
  }
  function priceHay(it) {
    return (it.name + ' ' + (it.aliases || []).join(' ') + ' ' + (it.category || '')).toLowerCase();
  }
  function priceFilterItems(data, q, toks) {
    const all = data.items || [];
    const exact = all.filter((it) => priceHay(it).indexOf(q) !== -1);
    if (exact.length) return exact;
    const named = all.filter((it) => toks.some((t) => priceHay(it).indexOf(t) !== -1));
    if (named.length) return named;
    return all.filter((it) => (it.quotes || []).some((x) => ((x.price || '') + ' ' + (x.source || '') + ' ' + (x.speaker || '') + ' ' + (x.note || '')).toLowerCase().indexOf(q) !== -1
      || toks.some((t) => ((x.price || '') + ' ' + (x.source || '') + ' ' + (x.speaker || '') + ' ' + (x.note || '')).toLowerCase().indexOf(t) !== -1)));
  }
  function priceGlossary(data, q, toks) {
    const all = data.glossary || [];
    const exact = all.filter((g) => String(g.term || '').toLowerCase().indexOf(q) !== -1);
    if (exact.length) return exact;
    const named = all.filter((g) => toks.some((t) => String(g.term || '').toLowerCase().indexOf(t) !== -1));
    if (named.length) return named;
    return all.filter((g) => (g.term + ' ' + g.meaning + ' ' + (g.note || '')).toLowerCase().indexOf(q) !== -1
      || toks.some((t) => (g.term + ' ' + g.meaning).toLowerCase().indexOf(t) !== -1));
  }
  function priceSummary(data, q) {
    q = String(q || '').trim().toLowerCase();
    if (!q) return { prices: [], glossary: [], currencies: [] };
    const toks = priceToks(q);
    const items = priceFilterItems(data, q, toks).slice(0, 6).map((it) => {
      const qs = (it.quotes || []).slice();
      const qt = qs.find((x) => x.latest) || qs.sort((a, b) => (b.dateKey || 0) - (a.dateKey || 0))[0] || {};
      return {
        name: it.name, category: it.category || '', aliases: it.aliases || [],
        price: qt.price || '', source: qt.source || '', speaker: qt.speaker || '',
        date: qt.date || '', url: qt.url || '', note: qt.note || '',
        quoteCount: (it.quotes || []).length, query: it.name,
      };
    });
    const glossary = priceGlossary(data, q, toks).slice(0, 6).map((g) => ({ term: g.term, meaning: g.meaning, note: g.note || '' }));
    const currencies = (data.currencies || []).filter((c) => {
      const hay = (c.name + ' ' + (c.kind || '')).toLowerCase();
      return hay.indexOf(q) !== -1 || toks.some((t) => hay.indexOf(t) !== -1);
    }).slice(0, 6);
    return { prices: items, glossary: glossary, currencies: currencies };
  }

  async function staticPrices(params) {
    const data = await staticJson('prices.json');
    const q = (params.get('q') || '').trim().toLowerCase();
    if (!q) return Object.assign({}, data, { listings: [] });
    const toks = priceToks(q);
    const items = priceFilterItems(data, q, toks);
    const glossary = priceGlossary(data, q, toks);
    return Object.assign({}, data, {
      query: q, items: items, itemCount: items.length,
      quoteCount: items.reduce((s, it) => s + (it.quotes || []).length, 0),
      glossary: glossary, listings: [],
    });
  }

  /* ---------------- Quakecraft (static GitHub Pages, browser-only key) ----------------
   * Hypixel's API sends CORS headers (access-control-allow-origin: *) so a key kept ONLY in this
   * browser can call /v2/player directly. Snapshots for stat tracking live in localStorage
   * (pt_quake_snaps), so Quakecraft tracking also works on the static site. */
  function prefsOn() {
    try { return localStorage.getItem('pt_prefs_enabled') !== '0'; } catch (e) { return true; }
  }
  function browserHypixelKey() {
    try { return String(localStorage.getItem('pt_hypixel_key') || window.__ptHypixelKey || '').trim(); } catch (e) { return String(window.__ptHypixelKey || '').trim(); }
  }
  function quakeSnapshots(uuid) {
    if (!prefsOn()) return [];
    try {
      const all = JSON.parse(localStorage.getItem('pt_quake_snaps') || '{}') || {};
      return Array.isArray(all[uuid]) ? all[uuid] : [];
    } catch (e) { return []; }
  }
  function quakeRecent() {
    if (!prefsOn()) return [];
    try {
      const list = JSON.parse(localStorage.getItem('pt_quake_recent') || '[]');
      return Array.isArray(list) ? list : [];
    } catch (e) { return []; }
  }
  const CRAFTY_BASE = 'https://api.crafty.gg/api/v2';
  const CRAFTY_QUAKE_BOARDS = [
    { id: 'quake.kills', label: 'Kills' },
    { id: 'quake.wins', label: 'Wins' },
    { id: 'quake.headshots', label: 'Headshots' },
    { id: 'quake.killstreaks', label: 'Killstreaks' },
    { id: 'quake.highest_killstreak', label: 'Highest Killstreak' },
    { id: 'quake.godlikes', label: 'Godlikes' },
    { id: 'quake.coins', label: 'Coins' },
    { id: 'quake.deaths', label: 'Deaths' }
  ];
  async function craftyGet(path) {
    const r = await origFetch(CRAFTY_BASE + path, { headers: { 'Accept': 'application/json' } });
    const j = await r.json().catch(() => ({}));
    if (!r.ok || (j && j.success === false)) {
      const err = new Error((j && (j.message || j.cause)) || ('HTTP ' + r.status));
      err.status = r.status;
      throw err;
    }
    return j;
  }
  function mapCraftyQuakeStats(cs) {
    const out = {};
    if (!cs || typeof cs !== 'object') return out;
    if (cs.coins !== undefined && cs.coins !== null) out.coins = cs.coins;
    for (const mode of cs.modes || []) {
      if (!mode || typeof mode !== 'object') continue;
      const mid = String(mode.id || '');
      const suffix = mid === 'solo' ? '' : (mid === 'teams' ? '_teams' : '_' + mid);
      for (const k of ['wins', 'kills', 'deaths', 'headshots', 'killstreaks', 'kills_per_shot', 'headshots_per_kill', 'kd']) {
        if (mode[k] !== undefined && mode[k] !== null) out[k + suffix] = mode[k];
      }
    }
    for (const k of ['godlikes', 'dash_cooldown', 'trigger_seconds', 'highest_killstreak']) {
      if (cs[k] !== undefined && cs[k] !== null) out[k] = cs[k];
    }
    if (cs.prefix && typeof cs.prefix === 'object') {
      out.prefix = cs.prefix;
      const text = (cs.prefix.runs || []).map((r) => (r && r.text) || '').join('');
      if (text) out.kill_prefix = text;
    }
    return out;
  }
  async function craftyQuakeRankings(uuid) {
    try {
      const j = await craftyGet('/players/' + encodeURIComponent(uuid) + '/hypixel/leaderboards');
      const out = [];
      for (const row of ((j && j.data && j.data.boards) || [])) {
        const b = (row && row.board) || {};
        if (b.scope !== 'quake' || row.value === null || row.value === undefined) continue;
        out.push({ id: b.id, stat: b.stat, value: row.value, position: row.position, out_of: row.out_of, ahead: row.ahead });
      }
      return out;
    } catch (e) { return []; }
  }
  async function fetchStaticQuakeCrafty(ident) {
    let prof;
    try { prof = await craftyGet('/players/' + encodeURIComponent(ident)); }
    catch (e) {
      if (e && (e.status === 400 || e.status === 404)) throw new Error('Player ' + ident + ' was not found on Crafty.gg.');
      throw new Error('Could not reach Crafty.gg: ' + (e && e.message ? e.message : e));
    }
    const pd = (prof && prof.data) || {};
    if (!pd.uuid) throw new Error('Player ' + ident + ' was not found on Crafty.gg.');
    const uuid = dashUuid(pd.uuid);
    const name = pd.username || ident;
    let game;
    try { game = await craftyGet('/players/' + encodeURIComponent(uuid) + '/hypixel/games/quake'); }
    catch (e) { throw new Error('Crafty.gg Quakecraft lookup failed: ' + (e && e.message ? e.message : e)); }
    const gd = (game && game.data) || {};
    const cs = (gd.stats && typeof gd.stats === 'object') ? gd.stats : {};
    const stats = mapCraftyQuakeStats(cs);
    let hd = {};
    try { const hyp = await craftyGet('/players/' + encodeURIComponent(uuid) + '/hypixel'); hd = (hyp && hyp.data) || {}; } catch (e) { hd = {}; }
    const rank = (hd.rank && typeof hd.rank === 'object') ? hd.rank : {};
    const rankings = await craftyQuakeRankings(uuid);
    const ts = now();
    return {
      uuid: uuid, name: name, displayname: name, formattedName: name,
      rank: rank.label || rank.id || '',
      online: false, gameType: '', lastLogin: null, lastLogout: null,
      mostRecentGameType: gd.played ? 'QUAKECRAFT' : null,
      networkExp: null, achievementPoints: hd.achievement_points, karma: hd.karma,
      networkLevel: hd.network_level, firstLogin: hd.first_login, guild: hd.guild,
      stats: stats, hasPlayed: !!(gd.played || Object.keys(stats).length),
      source: 'crafty', sources: ['crafty'], partial: true, rankings: rankings,
      craftyUrl: 'https://crafty.gg/@' + encodeURIComponent(name) + '/hypixel?game=quake',
      crafty: { quake: cs, fetchedAt: gd.fetched_at, cached: gd.cached },
      updatedAt: ts
    };
  }

  async function buildStaticQuake(ident) {
    ident = String(ident || '').trim();
    const key = browserHypixelKey();
    let data = null;
    let hypErr = '';
    if (key) {
      try {
        let uuid = /^[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}$/i.test(ident) ? dashUuid(ident) : '';
        if (!uuid) {
          try {
            const d = await getJSON('https://api.minecraftservices.com/minecraft/profile/lookup/name/' + encodeURIComponent(ident));
            if (d && d.id) uuid = dashUuid(d.id);
          } catch (e) { /* try fallback */ }
        }
        if (!uuid) {
          try {
            const d2 = await getJSON('https://api.mojang.com/users/profiles/minecraft/' + encodeURIComponent(ident));
            if (d2 && d2.id) uuid = dashUuid(d2.id);
          } catch (e) { /* ignore */ }
        }
        if (!uuid) throw new Error('Could not find a Minecraft account named ' + ident + '.');
        const r = await origFetch('https://api.hypixel.net/v2/player?uuid=' + encodeURIComponent(uuid), { headers: { 'Accept': 'application/json', 'API-Key': key } });
        const j = await r.json().catch(() => ({}));
        if (r.status === 403) throw new Error('Hypixel API rejected the key (403). Check that your API key is valid.');
        if (r.status === 429) throw new Error('Hypixel API rate limit reached (429). Wait a moment and try again.');
        if (!r.ok || !j.success) throw new Error((j && j.cause) || ('Hypixel API error ' + r.status));
        const player = j.player;
        if (!player) throw new Error('Player not found on Hypixel.');
        let status = null;
        try {
          const sr = await origFetch('https://api.hypixel.net/v2/status?uuid=' + encodeURIComponent(uuid), { headers: { 'Accept': 'application/json', 'API-Key': key } });
          if (sr.ok) status = await sr.json();
        } catch (e) { status = null; }
        const rawStats = player.stats && player.stats.Quake;
        const stats = rawStats && typeof rawStats === 'object' ? rawStats : {};
        const session = (status && status.session) || {};
        const ts = now();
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
          stats: stats,
          hasPlayed: Object.keys(stats).length > 0,
          source: 'hypixel-browser',
          sources: ['hypixel', 'mojang'],
          updatedAt: ts
        };
        data.rankings = await craftyQuakeRankings(data.uuid);
        data.craftyUrl = 'https://crafty.gg/@' + encodeURIComponent(data.name) + '/hypixel?game=quake';
      } catch (e) {
        hypErr = (e && e.message) ? e.message : String(e);
        data = null;
      }
    }
    if (!data) {
      try {
        data = await fetchStaticQuakeCrafty(ident);
        if (hypErr) data.warning = 'Hypixel key lookup failed (' + hypErr + ') — showing keyless Crafty.gg data.';
      } catch (e) {
        const ce = (e && e.message) ? e.message : String(e);
        return { success: false, error: (hypErr ? 'Hypixel: ' + hypErr + '; ' : '') + 'Crafty.gg: ' + ce };
      }
    }
    const stats = data.stats || {};
    const ts = now();
    let history = [];
    if (prefsOn()) {
      try {
        const all = JSON.parse(localStorage.getItem('pt_quake_snaps') || '{}') || {};
        const list = Array.isArray(all[data.uuid]) ? all[data.uuid] : [];
        const num = {};
        Object.keys(stats).forEach((k) => { const v = stats[k]; if (typeof v === 'number' && isFinite(v)) num[k] = v; });
        list.push({ ts: ts, stats: num });
        while (list.length > 120) list.shift();
        all[data.uuid] = list;
        localStorage.setItem('pt_quake_snaps', JSON.stringify(all));
        history = list;
      } catch (e) { history = []; }
      try {
        const rec = quakeRecent().filter((x) => x.uuid !== data.uuid);
        rec.unshift({ uuid: data.uuid, name: data.name, ts: ts });
        localStorage.setItem('pt_quake_recent', JSON.stringify(rec.slice(0, 20)));
      } catch (e) { /* ignore */ }
    }
    return { success: true, data: data, history: history, keyless: data.source === 'crafty' };
  }

  async function staticQuakeLeaderboard(params) {
    let board = (params.get('board') || 'quake.kills').trim();
    if (!CRAFTY_QUAKE_BOARDS.some((b) => b.id === board)) board = 'quake.kills';
    const page = Math.max(1, Math.min(500, parseInt(params.get('page') || '1', 10) || 1));
    try {
      const j = await craftyGet('/hypixel/boards/' + encodeURIComponent(board) + '?page=' + page);
      const d = (j && j.data) || {};
      const players = (d.players || []).map((p) => ({
        uuid: dashUuid(p.uuid || ''), name: p.username || '?', position: p.position, value: p.value,
        rank: (p.rank && p.rank.label) || '', guild: (p.guild && p.guild.name) || '', networkLevel: p.network_level
      }));
      return {
        success: true, board: board, boardLabel: (CRAFTY_QUAKE_BOARDS.find((b) => b.id === board) || {}).label || board,
        boards: CRAFTY_QUAKE_BOARDS, page: d.page || page, total: d.total, players: players, source: 'crafty.gg'
      };
    } catch (e) {
      return { success: false, error: 'Crafty.gg leaderboard error: ' + (e && e.message ? e.message : e) };
    }
  }

  /* ---------------- Generic Hypixel games (keyless Crafty.gg, optional browser key) ---------------- */
  const GAME_TYPE_MAP = {
    bedwars: 'Bedwars', skywars: 'SkyWars', duels: 'Duels', murder_mystery: 'MurderMystery',
    build_battle: 'BuildBattle', uhc: 'UHC', speed_uhc: 'SpeedUHC', mega_walls: 'Walls3',
    blitz: 'HungerGames', tnt: 'TNTGames', cops_and_crims: 'MCGO', smash: 'SuperSmash',
    warlords: 'Battleground', wool: 'WoolGames', pit: 'Pit', arcade: 'Arcade',
    arena: 'Arena', paintball: 'Paintball', quake: 'Quake', tkr: 'GingerBread',
    vampirez: 'VampireZ', walls: 'Walls', crazy_walls: 'TrueCombat', skyclash: 'SkyClash',
    network: null
  };
  const GAME_DEFAULT_BOARDS = {
    bedwars: 'bedwars.star', skywars: 'skywars.level', duels: 'duels.wins',
    murder_mystery: 'murder_mystery.wins', build_battle: 'build_battle.score', uhc: 'uhc.score',
    speed_uhc: 'speed_uhc.score', mega_walls: 'mega_walls.wins', blitz: 'blitz.kills',
    tnt: 'tnt.wins', cops_and_crims: 'cops_and_crims.score', smash: 'smash.level',
    warlords: 'warlords.wins', wool: 'wool.level', pit: 'pit.prestige', arcade: 'arcade.wins',
    arena: 'arena.wins', paintball: 'paintball.kills', quake: 'quake.kills',
    tkr: 'tkr.gold_trophies', vampirez: 'vampirez.wins', walls: 'walls.wins',
    crazy_walls: 'crazy_walls.wins', skyclash: 'skyclash.wins', network: 'network.network_level'
  };
  const craftyMem = new Map();
  let craftyScopes = null;
  let craftyScopesTs = 0;
  async function craftyGetCached(path, ttlMs) {
    const nowTs = now();
    const hit = craftyMem.get(path);
    if (hit && nowTs - hit.ts < (ttlMs || 300000)) return hit.data;
    try {
      const data = await craftyGet(path);
      craftyMem.set(path, { ts: nowTs, data });
      if (craftyMem.size > 200) { const keys = Array.from(craftyMem.keys()).slice(0, 50); keys.forEach((k) => craftyMem.delete(k)); }
      return data;
    } catch (e) {
      if (hit) return hit.data;
      throw e;
    }
  }
  function flattenGameStats(obj, prefix, out, depth) {
    out = out || {}; prefix = prefix || ''; depth = depth || 0;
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
    Object.keys(obj).forEach((k) => {
      const v = obj[k];
      const key = prefix ? prefix + '.' + k : k;
      if (v === null || v === undefined || typeof v === 'boolean') return;
      if (typeof v === 'number') { if (isFinite(v)) out[key] = v; }
      else if (Array.isArray(v)) {
        if (!v.length) return;
        if (v.every((x) => x && typeof x === 'object' && !Array.isArray(x))) {
          v.forEach((item, i) => {
            const ident = item.id !== undefined && item.id !== null ? String(item.id) : String(i);
            const keys = Object.keys(item);
            if (item.id !== undefined && keys.every((kk) => kk === 'id' || kk === 'value')) {
              if (typeof item.value === 'number' && isFinite(item.value)) out[key + '.' + ident] = item.value;
            } else {
              const inner = {};
              keys.forEach((kk) => { if (kk !== 'id') inner[kk] = item[kk]; });
              flattenGameStats(inner, key + '.' + ident, out, depth + 1);
            }
          });
        } else {
          v.forEach((item, i) => { if (typeof item === 'number' && isFinite(item)) out[key + '.' + i] = item; });
        }
      } else if (typeof v === 'object') flattenGameStats(v, key, out, depth + 1);
    });
    return out;
  }
  function prettifyStatLabel(stat) {
    return String(stat || '').replace(/_/g, ' ').trim().replace(/\b\w/g, (c) => c.toUpperCase());
  }
  async function getStaticScopes() {
    const nowTs = now();
    if (craftyScopes && nowTs - craftyScopesTs < 6 * 3600 * 1000) return craftyScopes;
    try {
      const j = await craftyGetCached('/hypixel/boards', 6 * 3600 * 1000);
      const scopes = (j && j.data && j.data.scopes) || [];
      if (scopes.length) { craftyScopes = scopes; craftyScopesTs = nowTs; return scopes; }
    } catch (e) { /* fall back */ }
    return Object.keys(GAME_DEFAULT_BOARDS).map((slug) => {
      const def = GAME_DEFAULT_BOARDS[slug];
      const stat = def.indexOf('.') !== -1 ? def.split('.').slice(1).join('.') : def;
      return { scope: slug, default_board: def, boards: [{ id: def, scope: slug, stat: stat, kind: 'count', source: 'crafty', has_value: true }] };
    });
  }
  async function staticGames() {
    const scopes = await getStaticScopes();
    const out = [];
    const seen = {};
    scopes.forEach((s) => {
      const slug = s.scope;
      if (!GAME_DEFAULT_BOARDS[slug]) return;
      const boards = (s.boards || []).filter((b) => b && b.has_value).map((b) => ({
        id: b.id, stat: b.stat, kind: b.kind, source: b.source, hypixelTitle: b.hypixel_title, hasValue: true
      }));
      if (!boards.length) {
        const def = GAME_DEFAULT_BOARDS[slug];
        boards.push({ id: def, stat: def.split('.').slice(1).join('.'), kind: 'count', source: 'crafty', hypixelTitle: null, hasValue: true });
      }
      const defaultBoard = boards.some((b) => b.id === s.default_board) ? s.default_board : boards[0].id;
      out.push({ slug: slug, scope: slug, defaultBoard: defaultBoard, boards: boards });
      seen[slug] = 1;
    });
    Object.keys(GAME_DEFAULT_BOARDS).forEach((slug) => {
      if (seen[slug]) return;
      const def = GAME_DEFAULT_BOARDS[slug];
      out.push({ slug: slug, scope: slug, defaultBoard: def, boards: [{ id: def, stat: def.split('.').slice(1).join('.'), kind: 'count', source: 'crafty', hypixelTitle: null, hasValue: true }] });
    });
    return { success: true, games: out, source: 'crafty.gg' };
  }
  function gameSnaps(uuidKey) {
    if (!prefsOn()) return [];
    try {
      const all = JSON.parse(localStorage.getItem('pt_game_snaps') || '{}') || {};
      return Array.isArray(all[uuidKey]) ? all[uuidKey] : [];
    } catch (e) { return []; }
  }
  function gameRecent(slug) {
    if (!prefsOn()) return [];
    try {
      const all = JSON.parse(localStorage.getItem('pt_game_recent') || '{}') || {};
      return Array.isArray(all[slug]) ? all[slug] : [];
    } catch (e) { return []; }
  }
  async function craftyGameRankings(uuid, scope) {
    try {
      const resp = await craftyGetCached('/players/' + encodeURIComponent(uuid) + '/hypixel/leaderboards', 300000);
      const out = [];
      ((resp && resp.data && resp.data.boards) || []).forEach((row) => {
        const b = (row && row.board) || {};
        if (b.scope !== scope || row.value === null || row.value === undefined) return;
        out.push({ id: b.id, stat: b.stat, value: row.value, position: row.position, out_of: row.out_of, ahead: row.ahead });
      });
      return out;
    } catch (e) { return []; }
  }
  async function staticGamePlayer(slug, ident) {
    ident = String(ident || '').trim();
    if (!GAME_DEFAULT_BOARDS[slug]) return { success: false, error: 'Unknown Hypixel game ' + slug + '.' };
    if (!ident) {
      const gs = await staticGames();
      const info = gs.games.find((g) => g.slug === slug) || { slug: slug, defaultBoard: GAME_DEFAULT_BOARDS[slug], boards: [] };
      return { success: true, game: slug, recent: gameRecent(slug), boards: info.boards, defaultBoard: info.defaultBoard, source: 'crafty.gg' };
    }
    let prof;
    try { prof = await craftyGetCached('/players/' + encodeURIComponent(ident), 300000); }
    catch (e) {
      const msg = (e && e.message) ? e.message : String(e);
      if (e && (e.status === 400 || e.status === 404)) return { success: false, error: 'Player ' + ident + ' was not found on Crafty.gg.' };
      return { success: false, error: 'Could not reach Crafty.gg: ' + msg };
    }
    const pd = (prof && prof.data) || {};
    if (!pd.uuid) return { success: false, error: 'Player ' + ident + ' was not found on Crafty.gg.' };
    const uuid = dashUuid(pd.uuid);
    const name = pd.username || ident;
    let gd = {}, hd = {}, stats = {};
    if (slug === 'network') {
      try {
        const hyp = await craftyGetCached('/players/' + encodeURIComponent(uuid) + '/hypixel', 300000);
        hd = (hyp && hyp.data) || {};
      } catch (e) { return { success: false, error: 'Crafty.gg Hypixel profile lookup failed: ' + ((e && e.message) || e) }; }
      stats = hd;
    } else {
      try {
        const game = await craftyGetCached('/players/' + encodeURIComponent(uuid) + '/hypixel/games/' + encodeURIComponent(slug), 300000);
        gd = (game && game.data) || {};
      } catch (e) {
        const msg = (e && e.message) ? e.message : String(e);
        if (e && e.status === 404) return { success: false, error: 'Crafty.gg has no ' + slug + ' stats for this player.' };
        return { success: false, error: 'Crafty.gg ' + slug + ' lookup failed: ' + msg };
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
    const key = browserHypixelKey();
    let rawStats = null;
    let warning = null;
    if (key && GAME_TYPE_MAP[slug]) {
      try {
        const r = await origFetch('https://api.hypixel.net/v2/player?uuid=' + encodeURIComponent(uuid), { headers: { 'Accept': 'application/json', 'API-Key': key } });
        const j = await r.json().catch(() => ({}));
        if (r.status === 403) throw new Error('Hypixel API rejected the key (403).');
        if (r.status === 429) throw new Error('Hypixel API rate limit reached (429).');
        if (!r.ok || !j.success) throw new Error((j && j.cause) || ('Hypixel API error ' + r.status));
        const player = j.player || {};
        const st = (player.stats && player.stats[GAME_TYPE_MAP[slug]]) || {};
        rawStats = (st && typeof st === 'object') ? st : {};
      } catch (e) {
        warning = 'Hypixel key lookup failed (' + ((e && e.message) || e) + ') — showing keyless Crafty.gg data.';
      }
    }
    const rank = (hd.rank && typeof hd.rank === 'object') ? hd.rank : {};
    const session = (sd.session && typeof sd.session === 'object') ? sd.session : {};
    const ts = now();
    const data = {
      uuid: uuid, name: name, displayname: name, formattedName: name, game: slug,
      rank: rank.label || rank.id || '',
      online: !!sd.online, gameType: session.gameType || '',
      lastLogin: sd.last_login ? Date.parse(sd.last_login) : null,
      lastLogout: sd.last_logout ? Date.parse(sd.last_logout) : null,
      lastSeen: sd.last_seen ? Date.parse(sd.last_seen) : null,
      mostRecentGameType: session.gameType || null,
      networkLevel: hd.network_level, networkExp: null,
      achievementPoints: hd.achievement_points, karma: hd.karma, firstLogin: hd.first_login, guild: hd.guild,
      stats: stats, hasPlayed: slug === 'network' ? true : !!(gd.played || Object.keys(stats).length),
      source: rawStats !== null ? 'crafty+hypixel' : 'crafty', sources: rawStats !== null ? ['crafty', 'hypixel'] : ['crafty'],
      partial: rawStats === null, hypixelRaw: rawStats, warning: warning, rankings: rankings,
      craftyUrl: 'https://crafty.gg/@' + encodeURIComponent(name) + '/hypixel' + (slug === 'network' ? '' : '?game=' + slug),
      updatedAt: ts, fetchedAt: gd.fetched_at || hd.fetched_at || null
    };
    const flat = flattenGameStats(stats);
    let history = [];
    if (prefsOn()) {
      try {
        const all = JSON.parse(localStorage.getItem('pt_game_snaps') || '{}') || {};
        const keyId = slug + ':' + uuid;
        const list = Array.isArray(all[keyId]) ? all[keyId] : [];
        list.push({ ts: ts, stats: flat });
        while (list.length > 120) list.shift();
        all[keyId] = list;
        localStorage.setItem('pt_game_snaps', JSON.stringify(all));
        history = list;
      } catch (e) { history = []; }
      try {
        const allR = JSON.parse(localStorage.getItem('pt_game_recent') || '{}') || {};
        const list = Array.isArray(allR[slug]) ? allR[slug] : [];
        const rec = list.filter((x) => x.uuid !== uuid);
        rec.unshift({ uuid: uuid, name: name, ts: ts });
        allR[slug] = rec.slice(0, 20);
        localStorage.setItem('pt_game_recent', JSON.stringify(allR));
      } catch (e) { /* ignore */ }
    }
    return { success: true, game: slug, data: data, history: history, keyless: data.source === 'crafty' };
  }
  async function staticGameLeaderboard(slug, params) {
    if (!GAME_DEFAULT_BOARDS[slug]) return { success: false, error: 'Unknown Hypixel game ' + slug + '.' };
    let board = (params.get('board') || '').trim();
    if (board.indexOf(slug + '.') !== 0) board = GAME_DEFAULT_BOARDS[slug];
    const page = Math.max(1, Math.min(500, parseInt(params.get('page') || '1', 10) || 1));
    let j;
    try { j = await craftyGetCached('/hypixel/boards/' + encodeURIComponent(board) + '?page=' + page, 120000); }
    catch (e) { return { success: false, error: 'Crafty.gg leaderboard error: ' + ((e && e.message) || e) }; }
    const d = (j && j.data) || {};
    const players = (d.players || []).map((p) => ({
      uuid: dashUuid(p.uuid || ''), name: p.username || '?', position: p.position, value: p.value,
      rank: (p.rank && p.rank.label) || '', guild: (p.guild && p.guild.name) || '', networkLevel: p.network_level
    }));
    const gs = await staticGames();
    const info = gs.games.find((g) => g.slug === slug) || { boards: [], defaultBoard: GAME_DEFAULT_BOARDS[slug] };
    const binfo = info.boards.find((b) => b.id === board);
    return {
      success: true, game: slug, board: board,
      boardLabel: (binfo && (binfo.hypixelTitle || prettifyStatLabel(binfo.stat))) || prettifyStatLabel(board.split('.').slice(1).join('.')),
      boards: info.boards, defaultBoard: info.defaultBoard, page: d.page || page, total: d.total, players: players, source: 'crafty.gg'
    };
  }

  async function staticApi(pathAndQuery) {
    const u = new URL(pathAndQuery, location.origin);
    const path = u.pathname;
    const params = u.searchParams;
    try {
      if (path === '/api/info') return { success: true, hasKey: false, demo: false, cachedPlayers: 0, itemCount: 0, static: true, quake: { hasKey: false, browserKey: true, keyless: true, source: 'crafty.gg' }, games: { keyless: true, source: 'crafty.gg', count: Object.keys(GAME_DEFAULT_BOARDS).length }, sources: { hypixel: false, pitpanda: true, crafty: true, mojang: true, skins: false }, avatarProviders: [], skinProviders: [] };
      if (path === '/api/games') return await staticGames();
      if (path.indexOf('/api/game/') === 0) {
        const rest = path.slice('/api/game/'.length);
        const slash = rest.indexOf('/');
        const slug = decodeURIComponent(slash === -1 ? rest : rest.slice(0, slash)).trim().toLowerCase();
        const sub = slash === -1 ? '' : rest.slice(slash + 1);
        if (sub === 'leaderboard') return await staticGameLeaderboard(slug, params);
        return await staticGamePlayer(slug, decodeURIComponent(sub));
      }
      if (path === '/api/quake') return { success: true, recent: quakeRecent(), demo: false, demoPlayers: [], boards: CRAFTY_QUAKE_BOARDS, source: 'crafty.gg' };
      if (path === '/api/quake/leaderboard') return await staticQuakeLeaderboard(params);
      if (path.indexOf('/api/quake/') === 0) return await buildStaticQuake(decodeURIComponent(path.slice('/api/quake/'.length)));
      if (path === '/api/enchants') return await staticJson('enchants.json');
      if (path === '/api/achievements') {
        // Hypixel's public achievements resource allows CORS (*) and needs no API key.
        try {
          const raw = await getJSON('https://api.hypixel.net/v2/resources/achievements');
          const pit = (raw && raw.achievements && raw.achievements.pit) || {};
          const oneTime = Object.keys(pit.one_time || {}).map((key) => {
            const a = pit.one_time[key] || {};
            return { key: key, name: a.name || key.replace(/_/g, ' '), description: a.description || '', points: Number(a.points) || 0, gamePercentUnlocked: a.gamePercentUnlocked, globalPercentUnlocked: a.globalPercentUnlocked };
          }).sort((a, b) => (b.points - a.points) || String(a.name).localeCompare(String(b.name)));
          const tiered = Object.keys(pit.tiered || {}).map((key) => {
            const a = pit.tiered[key] || {};
            const tiers = (a.tiers || []).filter((t) => t && typeof t === 'object').map((t) => ({ tier: Number(t.tier) || 0, points: Number(t.points) || 0, amount: t.amount })).sort((x, y) => x.tier - y.tier);
            return { key: key, name: a.name || key.replace(/_/g, ' '), description: a.description || '', tiers: tiers, maxPoints: tiers.reduce((s, t) => s + t.points, 0) };
          }).sort((a, b) => String(a.name).localeCompare(String(b.name)));
          return { success: true, source: 'api.hypixel.net /v2/resources/achievements', lastUpdated: raw && raw.lastUpdated, oneTime: oneTime, tiered: tiered, totalPoints: oneTime.reduce((s, a) => s + a.points, 0) + tiered.reduce((s, t) => s + t.maxPoints, 0) };
        } catch (e) {
          return { success: false, error: 'Could not load Hypixel achievements: ' + (e && e.message ? e.message : e) };
        }
      }
      if (path === '/api/prices') return await staticPrices(params);
      if (path === '/api/leaderboard/player') return await staticLeaderboardPlayer(params);
      if (path === '/api/leaderboard') return await staticLeaderboard(params);
      if (path === '/api/random') {
        try {
          const r = await getJSON('https://pitpanda.rocks/api/randomplayers');
          const ps = r.players || [];
          if (ps.length) { const p = ps[Math.floor(Math.random() * ps.length)]; return { success: true, uuid: dashUuid(p.uuid), name: stripMc(p.name), source: 'pitpanda' }; }
        } catch (e) { /* ignore */ }
        return { success: false, error: 'Could not fetch a random player.' };
      }
      if (path.indexOf('/api/player/') === 0) return await buildStaticPlayer(decodeURIComponent(path.slice('/api/player/'.length)));
      if (path.indexOf('/api/skinhistory/') === 0) return await staticSkinHistory(decodeURIComponent(path.slice('/api/skinhistory/'.length)));
      if (path === '/api/similar') return await staticSimilar(params);
      if (path === '/api/search/global') return await staticGlobalSearch(params);
      if (path === '/api/recent') return { success: true, players: [] };
      if (path.indexOf('/api/pitpal/') === 0) {
        return {
          success: false,
          error: "Active players, autocomplete and Year in the Pit come from PitPal's public API, which blocks cross-origin browser requests. Open the full site (Render / Cloudflare Worker / local server) for those — on this static page, recently looked-up players are shown instead.",
        };
      }
      if (path === '/api/tracking') return { success: true, count: 0, events: [] };
      if (path === '/api/search') return { success: true, players: [] };
      if (path === '/api/items') return { success: true, count: 0, items: [], query: params.get('q') || '' };
      if (path.indexOf('/api/item/') === 0) return { success: false, error: 'Item tracking history needs the local Python server. The GitHub Pages version only has live PitPanda data.' };
      if (path === '/api/config') return { success: false, error: 'Saving a Hypixel API key needs the local Python server.' };
      if (path.indexOf('/api/face') === 0 || path.indexOf('/api/body') === 0 || path.indexOf('/api/skin') === 0) return { success: false, error: 'Not available in static mode.' };
      return { success: false, error: 'This feature needs the local Python server (static GitHub Pages mode).' };
    } catch (err) {
      return { success: false, error: String(err && err.message ? err.message : err) };
    }
  }

  window.fetch = function (input, init) {
    let url = typeof input === 'string' ? input : ((input && input.url) || '');
    if (url.indexOf('/api/') === 0 || url.indexOf('api/') === 0) {
      return staticApi(url).then((data) => new Response(JSON.stringify(data), { status: 200, headers: { 'Content-Type': 'application/json' } }));
    }
    return origFetch(input, init);
  };
})();
