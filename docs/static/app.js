/* PitPanda Local - frontend (vanilla JS, hash routing) */
(function () {
  'use strict';

  const $ = (sel, root) => (root || document).querySelector(sel);
  const $$ = (sel, root) => Array.from((root || document).querySelectorAll(sel));

  const MC_COLORS = {
    0: '#000000', 1: '#0000AA', 2: '#00AA00', 3: '#00AAAA', 4: '#AA0000', 5: '#AA00AA',
    6: '#FFAA00', 7: '#AAAAAA', 8: '#555555', 9: '#5555FF', a: '#55FF55', b: '#55FFFF',
    c: '#FF5555', d: '#FF55FF', e: '#FFFF55', f: '#FFFFFF'
  };

  const state = {
    info: null,
    player: null,
    history: [],
    positions: {},
    itemHistory: {},
    presence: null,
    activeTab: 'inventory',
    tipItems: [],
    refreshNext: false,
    avatarChains: {},
    avatarSeq: 0,
    displayMode: 'names',
    cardModes: {},
    game: 'pit',
    quake: null,
    quakeHistory: [],
    quakeStat: 'kills',
    quakeBoard: 'quake.kills',
    quakeBoardPage: 1
  };
  function prefsEnabled() {
    try { return localStorage.getItem('pt_prefs_enabled') !== '0'; } catch (e) { return true; }
  }
  function prefGet(key, fallback) {
    if (!prefsEnabled()) return fallback;
    try {
      const v = localStorage.getItem(key);
      return v === null ? fallback : v;
    } catch (e) { return fallback; }
  }
  function prefSet(key, value) {
    if (!prefsEnabled()) return;
    try { localStorage.setItem(key, value); } catch (e) { /* ignore */ }
  }
  function prefClearAll() {
    try {
      Object.keys(localStorage).filter((k) => k.indexOf('pt_') === 0 && k !== 'pt_prefs_enabled').forEach((k) => localStorage.removeItem(k));
    } catch (e) { /* ignore */ }
  }
  function setPrefsEnabled(enabled) {
    try {
      localStorage.setItem('pt_prefs_enabled', enabled ? '1' : '0');
      if (!enabled) prefClearAll();
    } catch (e) { /* ignore */ }
  }
  try {
    const saved = prefsEnabled() ? localStorage.getItem('pt_display_mode') : null;
    state.displayMode = (saved === 'names' || saved === 'tags' || saved === 'obf') ? saved : 'names';
  } catch (e) { /* ignore */ }
  /* ---------- Hypixel game registry (keyless Crafty.gg for all games; Pit/Quake have dedicated pages) ---------- */
  const GAME_DEFS = [
    { slug: 'pit', label: 'The Pit', icon: '⛏️', route: '#/', desc: 'The Pit: stats, mystics, items, prices, leaderboards & item tracking.' },
    { slug: 'quake', label: 'Quakecraft', icon: '🔫', route: '#/quake', desc: 'Quakecraft: all stats, 8 leaderboards, global rankings + tracking.' },
    { slug: 'bedwars', label: 'Bed Wars', icon: '🛏️', desc: 'Star, wins, final kills, beds, FKDR/WLR/BLKR, modes (solo/doubles/threes/fours).' },
    { slug: 'skywars', label: 'SkyWars', icon: '☁️', desc: 'Level, wins, kills, K/D, WLR, heads, souls, modes (solo/team/ranked/mega).' },
    { slug: 'duels', label: 'Duels', icon: '⚔️', desc: 'Wins, WLR, winstreaks, every duel mode + counters.' },
    { slug: 'murder_mystery', label: 'Murder Mystery', icon: '🔪', desc: 'Wins, role wins, kills, bow/knife kills, modes.' },
    { slug: 'build_battle', label: 'Build Battle', icon: '🧱', desc: 'Score, wins, votes, titles, modes.' },
    { slug: 'uhc', label: 'UHC Champions', icon: '🧪', desc: 'Score, star, wins, kills, heads, modes.' },
    { slug: 'speed_uhc', label: 'Speed UHC', icon: '⚡', desc: 'Score, star, wins, kills, K/D, WLR.' },
    { slug: 'mega_walls', label: 'Mega Walls', icon: '🏰', desc: 'Wins, final kills, FKDR, WLR, wither damage, classes.' },
    { slug: 'blitz', label: 'Blitz Survival Games', icon: '🗡️', desc: 'Kills, wins, K/D, solo/team wins.' },
    { slug: 'tnt', label: 'TNT Games', icon: '💥', desc: 'TNT Run, PvP Run, Bow Spleef, Wizards, TNT Tag.' },
    { slug: 'cops_and_crims', label: 'Cops and Crims', icon: '🚔', desc: 'Score, wins, kills, headshots, bombs.' },
    { slug: 'smash', label: 'Smash Heroes', icon: '🦸', desc: 'Level, wins, kills, K/D.' },
    { slug: 'warlords', label: 'Warlords', icon: '🛡️', desc: 'Wins, kills, damage, healing, CTF/domination/TDM.' },
    { slug: 'wool', label: 'Wool Wars', icon: '🧶', desc: 'Level, wins, kills, Wool Wars/Sheep Wars/Capture the Wool.' },
    { slug: 'arcade', label: 'Arcade', icon: '🕹️', desc: 'Coins, Zombies maps, party games, dropper, pixel party, disasters, hide and seek and more.' },
    { slug: 'arena', label: 'Arena Brawl', icon: '🏟️', desc: 'Wins, kills, games, keys, coins.' },
    { slug: 'paintball', label: 'Paintball', icon: '🎨', desc: 'Kills, wins, K/D, killstreaks, shots fired.' },
    { slug: 'tkr', label: 'Turbo Kart Racers', icon: '🏎️', desc: 'Gold/silver/bronze trophies, games, laps, coins.' },
    { slug: 'vampirez', label: 'VampireZ', icon: '🧛', desc: 'Wins, human/vampire wins, kills.' },
    { slug: 'walls', label: 'The Walls', icon: '🧱', desc: 'Wins, kills, K/D, WLR, assists.' },
    { slug: 'crazy_walls', label: 'Crazy Walls', icon: '💣', desc: 'Wins, kills, K/D, coins.' },
    { slug: 'skyclash', label: 'SkyClash', icon: '🏝️', desc: 'Wins, kills, K/D, games.' },
    { slug: 'network', label: 'Network (all games)', icon: '🌐', desc: 'Network level, karma, achievement points, quests, guild + network leaderboards.' }
  ];
  function gameDef(slug) { return GAME_DEFS.find((g) => g.slug === slug) || null; }
  try {
    const savedGame = prefsEnabled() ? localStorage.getItem('pt_game') : null;
    state.game = (savedGame && gameDef(savedGame)) ? savedGame : 'pit';
  } catch (e) { state.game = 'pit'; }

  /* ---------- Game choice + browser-only Hypixel key for optional full raw stats ---------- */
  function setGame(game) {
    const def = gameDef(game) || gameDef('pit');
    state.game = def.slug;
    prefSet('pt_game', state.game);
    const sel = $('#gameSelect');
    if (sel) sel.value = state.game;
    const inp = $('#searchInput');
    if (inp) inp.setAttribute('placeholder', state.game === 'pit' ? 'Search anything.  ( / )' : ('Search ' + def.label + ' players.  ( / )'));
  }
  function populateGameSelect() {
    const sel = $('#gameSelect');
    if (!sel) return;
    const featured = GAME_DEFS.filter((g) => g.slug === 'pit' || g.slug === 'quake');
    const rest = GAME_DEFS.filter((g) => g.slug !== 'pit' && g.slug !== 'quake');
    sel.innerHTML =
      '<optgroup label="Featured">' + featured.map((g) => '<option value="' + esc(g.slug) + '">' + esc(g.icon + ' ' + g.label) + '</option>').join('') + '</optgroup>' +
      '<optgroup label="All Hypixel games">' + rest.map((g) => '<option value="' + esc(g.slug) + '">' + esc(g.icon + ' ' + g.label) + '</option>').join('') + '</optgroup>';
    sel.value = state.game;
  }
  function gameRoute(slug, ident) {
    const def = gameDef(slug) || gameDef('pit');
    if (def.slug === 'pit') return ident ? '#/players/' + encodeURIComponent(ident) : '#/';
    if (def.slug === 'quake') return ident ? '#/quake/' + encodeURIComponent(ident) : '#/quake';
    return ident ? '#/game/' + def.slug + '/' + encodeURIComponent(ident) : '#/game/' + def.slug;
  }
  function gameRecentList(slug) {
    try {
      const all = JSON.parse(prefGet('pt_game_recent', '{}')) || {};
      return Array.isArray(all[slug]) ? all[slug] : [];
    } catch (e) { return []; }
  }
  function recordGameRecent(slug, p) {
    if (!p || !p.uuid) return;
    try {
      const all = JSON.parse(prefGet('pt_game_recent', '{}')) || {};
      const list = (Array.isArray(all[slug]) ? all[slug] : []).filter((x) => x.uuid !== p.uuid);
      list.unshift({ uuid: p.uuid, name: p.name || '?', ts: Date.now() });
      all[slug] = list.slice(0, 20);
      prefSet('pt_game_recent', JSON.stringify(all));
    } catch (e) { /* ignore */ }
  }
  function gameWatchList(slug) {
    try {
      const all = JSON.parse(prefGet('pt_game_watch', '{}')) || {};
      return Array.isArray(all[slug]) ? all[slug] : [];
    } catch (e) { return []; }
  }
  function isGameWatched(slug, uuid) { return gameWatchList(slug).some((x) => x.uuid === uuid); }
  function toggleGameWatch(slug, p) {
    if (!p || !p.uuid) return false;
    let list = gameWatchList(slug);
    if (list.some((x) => x.uuid === p.uuid)) list = list.filter((x) => x.uuid !== p.uuid);
    else { list.unshift({ uuid: p.uuid, name: p.name || '?' }); list = list.slice(0, 50); }
    try {
      const all = JSON.parse(prefGet('pt_game_watch', '{}')) || {};
      all[slug] = list;
      prefSet('pt_game_watch', JSON.stringify(all));
    } catch (e) { /* ignore */ }
    return list.some((x) => x.uuid === p.uuid);
  }
  function browserHypixelKey() {
    try { return String(localStorage.getItem('pt_hypixel_key') || window.__ptHypixelKey || '').trim(); }
    catch (e) { return String(window.__ptHypixelKey || '').trim(); }
  }
  function saveBrowserHypixelKey(key) {
    key = String(key || '').trim();
    window.__ptHypixelKey = key;
    if (!prefsEnabled()) return;
    try {
      if (key) localStorage.setItem('pt_hypixel_key', key);
      else localStorage.removeItem('pt_hypixel_key');
    } catch (e) { /* ignore */ }
  }
  function quakeRecentList() {
    try {
      const list = JSON.parse(prefGet('pt_quake_recent', '[]'));
      return Array.isArray(list) ? list : [];
    } catch (e) { return []; }
  }
  function recordQuakeRecent(p) {
    if (!p || !p.uuid) return;
    const list = quakeRecentList().filter((x) => x.uuid !== p.uuid);
    list.unshift({ uuid: p.uuid, name: p.name || '?', ts: Date.now() });
    prefSet('pt_quake_recent', JSON.stringify(list.slice(0, 20)));
  }
  function quakeWatchList() {
    try {
      const list = JSON.parse(prefGet('pt_quake_watch', '[]'));
      return Array.isArray(list) ? list : [];
    } catch (e) { return []; }
  }
  function isQuakeWatched(uuid) { return quakeWatchList().some((x) => x.uuid === uuid); }
  function toggleQuakeWatch(p) {
    if (!p || !p.uuid) return false;
    let list = quakeWatchList();
    if (list.some((x) => x.uuid === p.uuid)) list = list.filter((x) => x.uuid !== p.uuid);
    else { list.unshift({ uuid: p.uuid, name: p.name || '?' }); list = list.slice(0, 50); }
    prefSet('pt_quake_watch', JSON.stringify(list));
    return list.some((x) => x.uuid === p.uuid);
  }

  const DISPLAY_MODES = ['names', 'tags', 'obf'];
  const MODE_LABELS = { names: 'Names', tags: 'Tags', obf: 'Obscure' };

  function modeFor(key) {
    return (key && state.cardModes[key]) || state.displayMode;
  }
  function tagFor(uuid) {
    return '#' + String(uuid || '').replace(/-/g, '').slice(0, 8);
  }
  function obfBlocks(n) {
    return '<span class="obf">' + new Array((n || 6) + 1).join('█') + '</span>';
  }
  function ownerLinkHtml(uuid, name, mode, withFace) {
    if (mode === 'obf') return obfBlocks(6);
    if (mode === 'tags') return '<span class="owner-tag">' + esc(tagFor(uuid)) + '</span>';
    const face = (withFace && uuid) ? avatarHtml(uuid, 'xs', false, 32) + ' ' : '';
    const label = esc(name || (uuid ? String(uuid).slice(0, 8) : 'unknown'));
    if (uuid) return face + '<a href="#/players/' + encodeURIComponent(uuid) + '">' + label + '</a>';
    return face + label;
  }
  function playerNameHtml(uuid, name, mode) {
    if (mode === 'obf') return obfBlocks(6);
    if (mode === 'tags') return '<span class="owner-tag">' + esc(tagFor(uuid)) + '</span>';
    return esc(name || 'unknown');
  }
  function nonceText(nonce, mode) {
    if (nonce === null || nonce === undefined || nonce === '') return '';
    if (mode === 'obf') return 'nonce ' + obfBlocks(6);
    return 'nonce ' + esc(nonce);
  }
  function stripMcText(s) {
    return String(s || '').replace(/\u00a7./g, '').trim().toLowerCase();
  }
  function itemKey(it) {
    it = it || {};
    if (it.nonce !== null && it.nonce !== undefined && it.nonce !== '') return String(it.nonce);
    if (it.key) return String(it.key);
    const id = (it.id !== undefined && it.id !== null) ? it.id : ((it.itemId !== undefined && it.itemId !== null) ? it.itemId : 0);
    const meta = (it.damage !== undefined && it.damage !== null) ? it.damage : ((it.meta !== undefined && it.meta !== null) ? it.meta : 0);
    return 'p:' + id + ':' + meta + ':' + stripMcText(it.name);
  }
  const MODE_DESCRIPTIONS = {
    names: 'player names, skin faces and nonce codes are visible (default).',
    tags: 'player names are replaced by short #uuid tags; skin faces, skins and nonce codes are hidden.',
    obf: 'player names, skin faces, skins and nonce codes are covered with blocks.'
  };
  function updateModeBar() {
    const bar = $('#modeBar');
    if (!bar) return;
    const m = state.displayMode;
    bar.innerHTML = '<span class="mode-bar-label">👁 Display mode:</span> <b>' + esc(MODE_LABELS[m]) + '</b> — ' + esc(MODE_DESCRIPTIONS[m]) +
      ' <span class="muted">Change the whole page with the top-right switch, or click a card\'s own 👁 button to change just that item.</span>';
  }
  function modeButtonHtml(key) {
    return '<button class="mode-btn card-mode" data-mode-key="' + esc(key) + '" title="Cycle display for this item: names → tags → obscure">👁 ' + esc(MODE_LABELS[modeFor(key)]) + '</button>';
  }
  function rerender() {
    const y = window.scrollY;
    Promise.resolve(route()).then(() => window.scrollTo(0, y));
  }

  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'
    }[c]));
  }

  /* Convert Minecraft '§' color codes into styled spans. */
  function mcText(str) {
    str = String(str == null ? '' : str);
    let color = null, bold = false, italic = false, underline = false, strike = false;
    const segs = [];
    let buf = '';
    const flush = () => {
      if (buf) { segs.push({ text: buf, color, bold, italic, underline, strike }); buf = ''; }
    };
    for (let i = 0; i < str.length; i++) {
      const ch = str[i];
      if (ch === '\u00a7' && i + 1 < str.length) {
        const code = str[i + 1].toLowerCase();
        if (code in MC_COLORS) {
          flush(); color = MC_COLORS[code]; bold = italic = underline = strike = false; i++; continue;
        }
        if (code === 'l') { flush(); bold = true; i++; continue; }
        if (code === 'm') { flush(); strike = true; i++; continue; }
        if (code === 'n') { flush(); underline = true; i++; continue; }
        if (code === 'o') { flush(); italic = true; i++; continue; }
        if (code === 'k') { i++; continue; }
        if (code === 'r') {
          flush(); color = null; bold = italic = underline = strike = false; i++; continue;
        }
      }
      buf += ch;
    }
    flush();
    return segs.map((s) => {
      const style = [];
      if (s.color) style.push('color:' + s.color);
      if (s.bold) style.push('font-weight:700');
      if (s.italic) style.push('font-style:italic');
      if (s.underline) style.push('text-decoration:underline');
      if (s.strike) style.push('text-decoration:line-through');
      return '<span style="' + style.join(';') + '">' + esc(s.text) + '</span>';
    }).join('');
  }

  function fmtInt(n) {
    return Math.round(Number(n || 0)).toLocaleString('en-US');
  }
  function fmtNum(n) {
    const v = Number(n || 0);
    if (Math.abs(v) >= 1000) return v.toLocaleString('en-US', { maximumFractionDigits: 2 });
    return String(Math.round(v * 100) / 100);
  }
  function fmtGold(n) {
    return Number(n || 0).toLocaleString('en-US', { maximumFractionDigits: 2 }) + 'g';
  }
  function fmtPlaytime(min) {
    const m = Math.floor(Number(min || 0));
    const h = Math.floor(m / 60);
    return h.toLocaleString('en-US') + 'h ' + (m % 60) + 'm';
  }
  function timeAgo(ms) {
    if (!ms) return 'unknown';
    const s = Math.max(0, Math.floor((Date.now() - Number(ms)) / 1000));
    if (s < 60) return s + 's';
    const m = Math.floor(s / 60);
    if (m < 60) return m + 'm';
    const h = Math.floor(m / 60);
    if (h < 24) return h + 'h ' + (m % 60) + 'm';
    const d = Math.floor(h / 24);
    return d + 'd ' + (h % 24) + 'h';
  }
  function fmtDate(ms) {
    if (!ms) return '';
    try { return new Date(Number(ms)).toLocaleDateString('en-US', { year: 'numeric', month: 'short', day: 'numeric' }); }
    catch (e) { return ''; }
  }
  function roman(n) {
    const map = [[1000, 'M'], [900, 'CM'], [500, 'D'], [400, 'CD'], [100, 'C'], [90, 'XC'], [50, 'L'], [40, 'XL'], [10, 'X'], [9, 'IX'], [5, 'V'], [4, 'IV'], [1, 'I']];
    let out = '';
    n = Number(n || 0);
    map.forEach((pair) => { while (n >= pair[0]) { out += pair[1]; n -= pair[0]; } });
    return out || String(n);
  }

  const RATIO_KEYS = new Set([
    'kdr', 'kadr', 'damageRatio', 'meleeDamageRatio', 'bowDamageRatio', 'bowAccuracy', 'contractsRatio'
  ]);

  const STAT_LABELS = {
    kills: 'Kills', assists: 'Assists', deaths: 'Deaths', kdr: 'K/D Ratio', kadr: 'K+A/D Ratio',
    highestStreak: 'Highest Streak', damageDealt: 'Damage Dealt', damageReceived: 'Damage Received',
    damageRatio: 'Damage Ratio', meleeDamageDealt: 'Melee Damage Dealt', meleeDamageReceived: 'Melee Damage Received',
    meleeDamageRatio: 'Melee Damage Ratio', bowDamageDealt: 'Bow Damage Dealt', bowDamageReceived: 'Bow Damage Received',
    bowDamageRatio: 'Bow Damage Ratio', swordHits: 'Sword Hits', arrowShots: 'Arrows Fired', arrowHits: 'Arrow Hits',
    bowAccuracy: 'Bow Accuracy', xp: 'XP', gold: 'Gold', lifetimeGold: 'Lifetime Gold', playtime: 'Playtime',
    contracts: 'Contracts Completed', contractsStarted: 'Contracts Started', contractsRatio: 'Contract Ratio',
    gapples: 'Golden Apples Eaten', gheads: 'Gheads Eaten', lavaBuckets: 'Lava Buckets Emptied', soups: 'Soups Drank',
    tierOnes: 'Tier I Mystics', tierTwos: 'Tier II Mystics', tierThrees: 'Tier III Mystics',
    darkPants: 'Dark Pants Created', darkPantsT2: 'Tier II Dark Pants', leftClicks: 'Left Clicks',
    chatMessages: 'Chat Messages', wheatFarmed: 'Wheat Farmed', fishedAnything: 'Things Fished', fishedFish: 'Fish Fished',
    blocksBroken: 'Blocks Broken', blocksPlaced: 'Blocks Placed', kingsQuests: 'Kings Quests', sewerTreasures: 'Sewer Treasures',
    nightQuests: 'Night Quests', renown: 'Renown', lifetimeRenown: 'Lifetime Renown', jumpsIntoPit: 'Jumps Into Pit',
    launcherLaunches: 'Launcher Launches', totalJumps: 'Total Jumps', joins: 'Joins', enderchestOpened: 'Ender Chests Opened',
    diamondItemsPurchased: 'Diamond Items Purchased', hiddenJewelsTriggered: 'Hidden Jewels Triggered',
    fishingRodCasts: 'Fishing Rod Casts', bountiesClaimed: 'Bounties Claimed', ragePotatoesEaten: 'Rage Potatoes Eaten',
    obsidianBroken: 'Obsidian Broken', ingotsPickedUp: 'Ingots Picked Up', ingotsGold: 'Gold From Ingots',
    vampireHealedHp: 'Vampire HP Healed', genesisPoints: 'Genesis Points', xpHourly: 'XP / Hour',
    goldHourly: 'Gold / Hour', killsHourly: 'Kills / Hour', killAssistHourly: 'K+A / Hour',
    level: 'Level', prestige: 'Prestige', bounty: 'Bounty'
  };

  const STAT_GROUPS = [
    { title: 'Combat', keys: ['kills', 'deaths', 'kdr', 'assists', 'kadr', 'highestStreak', 'damageDealt', 'damageReceived', 'damageRatio', 'meleeDamageDealt', 'meleeDamageReceived', 'meleeDamageRatio', 'bowDamageDealt', 'bowDamageReceived', 'bowDamageRatio', 'swordHits', 'arrowShots', 'arrowHits', 'bowAccuracy'] },
    { title: 'Economy', keys: ['gold', 'lifetimeGold', 'xp', 'renown', 'lifetimeRenown', 'goldHourly', 'xpHourly', 'bountiesClaimed', 'ingotsGold', 'ingotsPickedUp', 'diamondItemsPurchased'] },
    { title: 'Progression', keys: ['level', 'prestige', 'playtime', 'contracts', 'contractsStarted', 'contractsRatio', 'kingsQuests', 'nightQuests', 'sewerTreasures', 'hiddenJewelsTriggered', 'tierOnes', 'tierTwos', 'tierThrees', 'darkPants', 'darkPantsT2', 'gapples', 'gheads', 'soups', 'lavaBuckets', 'ragePotatoesEaten', 'obsidianBroken', 'vampireHealedHp', 'genesisPoints'] },
    { title: 'Misc', keys: ['joins', 'leftClicks', 'chatMessages', 'blocksBroken', 'blocksPlaced', 'wheatFarmed', 'fishedFish', 'fishedAnything', 'fishingRodCasts', 'jumpsIntoPit', 'launcherLaunches', 'totalJumps', 'enderchestOpened', 'killsHourly', 'killAssistHourly'] }
  ];

  const LB_STATS = ['kills', 'deaths', 'kdr', 'kadr', 'assists', 'highestStreak', 'damageDealt', 'damageReceived', 'damageRatio', 'xp', 'gold', 'lifetimeGold', 'playtime', 'contracts', 'gapples', 'gheads', 'soups', 'tierThrees', 'darkPants', 'leftClicks', 'chatMessages', 'wheatFarmed', 'fishedAnything', 'blocksBroken', 'blocksPlaced', 'kingsQuests', 'sewerTreasures', 'nightQuests', 'renown', 'lifetimeRenown', 'arrowShots', 'arrowHits', 'swordHits', 'bountiesClaimed', 'joins', 'enderchestOpened', 'diamondItemsPurchased', 'fishingRodCasts', 'xpHourly', 'goldHourly', 'killsHourly', 'vampireHealedHp', 'obsidianBroken', 'ingotsPickedUp', 'level', 'prestige', 'bounty'];

  const LB_GROUPS = [
    ['Combat', ['kills', 'deaths', 'kdr', 'kadr', 'assists', 'highestStreak', 'damageDealt', 'damageReceived', 'damageRatio', 'swordHits', 'arrowShots', 'arrowHits', 'bountiesClaimed', 'bounty']],
    ['Economy', ['gold', 'lifetimeGold', 'xp', 'renown', 'lifetimeRenown', 'xpHourly', 'goldHourly', 'killsHourly', 'contracts', 'ingotsPickedUp']],
    ['Items & Resources', ['gapples', 'gheads', 'soups', 'tierThrees', 'darkPants', 'leftClicks', 'wheatFarmed', 'fishedAnything', 'blocksBroken', 'blocksPlaced', 'kingsQuests', 'sewerTreasures', 'nightQuests', 'obsidianBroken', 'vampireHealedHp', 'diamondItemsPurchased']],
    ['Activity & Misc', ['playtime', 'joins', 'enderchestOpened', 'fishingRodCasts', 'chatMessages', 'level', 'prestige']]
  ];

  const LOC_LABELS = { main: 'Inventory', armor: 'Armor', enderchest: 'Ender Chest', stash: 'Stash', well: 'Mystic Well' };

  const GLOBAL_LB_STATS = ['kills', 'deaths', 'assists', 'damageDealt', 'damageReceived', 'xp', 'gold', 'lifetimeGold', 'playtime', 'contracts', 'gapples', 'gheads', 'soups', 'tierThrees', 'darkPants', 'leftClicks', 'chatMessages', 'wheatFarmed', 'fishedAnything', 'blocksBroken', 'blocksPlaced', 'kingsQuests', 'sewerTreasures', 'nightQuests', 'renown', 'lifetimeRenown', 'arrowShots', 'arrowHits', 'bountiesClaimed', 'enderchestOpened', 'diamondItemsPurchased', 'fishingRodCasts', 'vampireHealedHp', 'obsidianBroken', 'ingotsPickedUp', 'lavaBuckets', 'fishedFish', 'jumpsIntoPit', 'launcherLaunches', 'hiddenJewelsTriggered', 'ragePotatoesEaten'];

  function statValue(p, key) {
    if (key === 'level') return p.level;
    if (key === 'prestige') return p.prestige;
    if (key === 'bounty') return p.bounty;
    return (p.stats || {})[key];
  }

  function fmtStat(key, v) {
    if (v === null || v === undefined) return '—';
    if (key === 'playtime') return fmtPlaytime(v);
    if (key === 'gold' || key === 'lifetimeGold' || key === 'ingotsGold') return fmtGold(v);
    if (RATIO_KEYS.has(key)) return Number(v).toFixed(2);
    if (typeof v === 'number') return Number.isInteger(v) ? fmtInt(v) : fmtNum(v);
    return String(v);
  }

  async function api(path) {
    const res = await fetch(path, { headers: { 'Accept': 'application/json' } });
    return res.json();
  }

  function avatarUrl(uuid, size) {
    return 'https://crafatar.com/avatars/' + encodeURIComponent(uuid) + '?overlay=true&size=' + (size || 64);
  }

  /* Face images: local /api/face/<uuid>.png (rendered from the skin PNG fetched through a
     multi-provider chain), then a long list of third-party avatar services as fallbacks. */
  const AVATAR_FALLBACKS = [
    (u, s) => 'https://mc-heads.net/avatar/' + u + '/' + s,
    (u, s) => 'https://minotar.net/helm/' + u + '/' + s,
    (u, s) => 'https://minotar.net/avatar/' + u + '/' + s,
    (u, s) => 'https://visage.surgeplay.com/face/' + u,
    (u, s) => 'https://crafthead.net/avatar/' + u + '/' + s,
    (u, s) => 'https://api.mineatar.io/face/' + u + '?scale=4',
    (u, s) => 'https://api.mineatar.io/head/' + u + '?scale=4',
    (u, s) => 'https://mc-heads.net/head/' + u + '/' + s,
    (u, s) => 'https://minotar.net/cube/' + u + '/' + s,
    (u, s) => 'https://laby.net/texture/profile/head/' + u + '.png?size=' + s,
    (u, s) => 'https://pitpal.rocks/api/ign/face/' + u,
    (u, s) => 'https://crafatar.com/avatars/' + u + '?overlay=true&size=' + s,
    (u, s) => 'https://crafatar.com/renders/head/' + u + '?overlay=true&scale=4',
    (u, s) => 'https://minotar.net/skin/' + u
  ];

  window.__avatarErr = function (img) {
    const chain = state.avatarChains && state.avatarChains[img.dataset.av];
    const idx = (Number(img.dataset.idx) || 0) + 1;
    if (chain && idx < chain.length) {
      img.dataset.idx = String(idx);
      img.src = chain[idx];
    } else {
      img.style.visibility = 'hidden';
    }
  };

  function avatarHtml(uuid, cls, isDemo, size) {
    if (isDemo) return '<div class="avatar ' + cls + ' demo">🐼</div>';
    const s = size || 64;
    const u = encodeURIComponent(uuid);
    const chain = ['/api/face/' + u + '.png'].concat(AVATAR_FALLBACKS.map((fn) => fn(u, s)));
    const key = 'av' + (state.avatarSeq++);
    state.avatarChains[key] = chain;
    return '<img class="avatar ' + cls + '" data-av="' + key + '" data-idx="0" src="' + chain[0] + '" alt="" loading="lazy" onerror="window.__avatarErr&&window.__avatarErr(this)">';
  }

  /* ---------- Minecraft item textures (sprite atlas from the open-source PitPanda frontend) ---------- */
  let ITEM_CSS_KNOWN = null;

  async function loadItemCssIndex() {
    try {
      const css = await (await fetch('static/itemStyles.css')).text();
      const set = new Set();
      const re = /\.(item_[A-Za-z0-9_]+)/g;
      let m;
      while ((m = re.exec(css))) set.add(m[1]);
      ITEM_CSS_KNOWN = set;
    } catch (err) {
      ITEM_CSS_KNOWN = new Set();
    }
  }

  const LEATHER_IDS = new Set([298, 299, 300, 301]);
  const LEATHER_SPECIAL = new Set(['FFAA00', '55FF55', '5555FF', 'FFFF55', 'FF5555', '55FFFF', '7DC383', '000000']);

  function itemImgHtml(it, big) {
    it = it || {};
    const id = Number((it.id !== undefined && it.id !== null) ? it.id : it.itemId) || 0;
    const metaSrc = (it.damage !== undefined && it.damage !== null) ? it.damage : it.meta;
    const rawMeta = (metaSrc !== undefined && metaSrc !== null) ? String(metaSrc) : '0';
    const metaUpper = rawMeta.toUpperCase();
    const known = ITEM_CSS_KNOWN || new Set();
    let cls = null;
    let style = '';
    if (LEATHER_IDS.has(id) && !(id === 300 && LEATHER_SPECIAL.has(metaUpper))) {
      let color = metaUpper.replace(/^#/, '');
      if (!/^[0-9A-F]{6}$/.test(color)) color = 'A06540';
      if (known.has('item_' + id)) {
        cls = 'item_ item_' + id;
        style = ' style="background-color:#' + color + '"';
      }
    } else if (known.has('item_' + id + '_' + rawMeta)) {
      cls = 'item_ item_' + id + ' item_' + id + '_' + rawMeta;
    } else if (known.has('item_' + id + '_' + metaUpper)) {
      cls = 'item_ item_' + id + ' item_' + id + '_' + metaUpper;
    } else if (known.has('item_' + id)) {
      cls = 'item_ item_' + id;
    }
    if (cls) {
      const count = Number(it.count) || 1;
      const countHtml = count > 1 ? '<span class="item-count">' + esc(count) + '</span>' : '';
      return '<div class="' + cls + (big ? ' big' : '') + '"' + style + '>' + countHtml + '</div>';
    }
    return '<span class="slot-emoji' + (big ? ' big' : '') + '">' + itemIcon(it) + '</span>';
  }

  function itemIcon(it) {
    const id = it.id;
    if ([276, 267, 272, 268, 283].indexOf(id) !== -1) return '⚔️';
    if (id === 261) return '🏹';
    if ([298, 299, 300, 301, 302, 303, 304, 305, 306, 307, 308, 309, 310, 311, 312, 313].indexOf(id) !== -1) return '🛡️';
    if (id === 373) return '🧪';
    if (id === 322) return '🍎';
    if (id === 466) return '🍏';
    if (id === 397) return '💀';
    if (id === 346) return '🎣';
    if (id === 368) return '🔮';
    if (id === 264 || id === 388) return '💎';
    if (id === 266) return '🪙';
    if (id === 265) return '⛓️';
    if (id === 262) return '➶';
    return '📦';
  }

  /* ---------------- Tooltip ---------------- */
  function tooltipHtml(it) {
    let html = '<div class="tip-name">' + mcText(it.name) + '</div>';
    (it.lore || []).forEach((l) => { html += '<div class="tip-line">' + mcText(l) + '</div>'; });
    if (it.vanilla_enchants && it.vanilla_enchants.length) {
      html += '<div class="tip-line muted">' + esc(it.vanilla_enchants.join(', ')) + '</div>';
    }
    if (it.nonce != null && !(it.lore || []).some((l) => String(l).toLowerCase().indexOf('nonce') !== -1)) {
      html += '<div class="tip-line muted">Nonce: ' + esc(it.nonce) + '</div>';
    }
    const pi = priceInfoForItem(it);
    html += '<div class="tip-price">💰 <b>Pricing:</b> ' +
      (pi ? priceLineHtml(pi, true) + ' <span class="muted">— click the item → “View prices”</span>'
          : '<span class="muted">click the item → “View prices” for community values &amp; sources</span>') + '</div>';
    return html;
  }

  function positionTip(e, tip) {
    const pad = 14;
    let x = e.clientX + pad, y = e.clientY + pad;
    const r = tip.getBoundingClientRect();
    if (x + r.width > window.innerWidth - 8) x = e.clientX - r.width - pad;
    if (y + r.height > window.innerHeight - 8) y = e.clientY - r.height - pad;
    tip.style.left = Math.max(4, x) + 'px';
    tip.style.top = Math.max(4, y) + 'px';
  }

  function initTooltip() {
    const tip = document.getElementById('tooltip');
    document.addEventListener('mouseover', (e) => {
      const t = e.target;
      if (!t || !t.closest) return;
      const el = t.closest('[data-tip]');
      if (el) {
        const it = state.tipItems[Number(el.dataset.tip)];
        if (!it) return;
        tip.className = 'tooltip';
        tip.innerHTML = tooltipHtml(it);
        tip.style.display = 'block';
        positionTip(e, tip);
        return;
      }
      const helpEl = t.closest('[data-help]');
      if (helpEl) {
        tip.className = 'tooltip help';
        tip.textContent = helpEl.dataset.help;
        tip.style.display = 'block';
        positionTip(e, tip);
      }
    });
    document.addEventListener('mousemove', (e) => {
      if (tip.style.display === 'block') positionTip(e, tip);
    });
    document.addEventListener('mouseout', (e) => {
      const el = e.target && e.target.closest ? e.target.closest('[data-tip],[data-help]') : null;
      if (el) tip.style.display = 'none';
    });
  }

  /* ---------------- Button help tooltips (every button gets a description) ---------------- */
  const HELP_TEXT = {
    'Refresh': 'Reload this player from the data sources now (bypasses the 10-minute cache).',
    'Card': 'Open a shareable SVG stat card (level, kills, K/D, streak, lifetime gold, playtime, bounty) with a download button.',
    'Compare': 'Open the Compare page to put this player head-to-head against another player across 25 stats.',
    'JSON': 'Download this player\'s full processed data as a JSON file: stats, inventories, loadout, prestige history, item history and sessions.',
    'View skin': 'Open the skin popup: body render, raw 64×64 skin texture, which provider supplied it, downloads, and a link to skin history.',
    'Names': 'Show player names, skin faces and nonces (default).',
    'Tags': 'Show short UUID tags (#xxxxxxxx) instead of names; hides faces, skins and nonces.',
    'Obscure': 'Cover player names, skins, faces and nonce codes with blocks.',
    'Inventory': 'Show the main inventory grid and armor slots with real Minecraft item textures. Hover for lore, click an item for details.',
    'Ender Chest': 'Show the player\'s ender chest contents.',
    'Stash / Well': 'Show the item stash and mystic well contents.',
    'Loadout': 'Show equipped perks, killstreaks, upgrades and Renown Shop unlocks.',
    'Item History': 'List every tracked mystic item in this player\'s inventories with trade/modification flags and links to each item passport.',
    'Sessions': 'Show tracked online sessions (start, end, duration) and total tracked online time.',
    'Skin History': 'Show every skin this player has worn, merged from Crafty.gg, names.amplitudes.me, Mineskin, MinecraftAPI.net, MCProfiles and local observations.',
    'Prestige': 'Show the prestige timeline with dates, gold earned per prestige and unlocks.',
    'All Stats': 'Show every tracked Pit stat grouped by Combat, Economy, Progression and Misc.',
    'Random cached player': 'Open a random player from your local cache (or a random Pit player from PitPanda if the cache is empty).',
    'Local cache': 'Leaderboard built from players you have looked up on this server.',
    'Global (PitPanda)': 'Top 100 global players for the selected stat from PitPanda\'s public leaderboard API.',
    'Save key': 'Save this Hypixel API key to data/config.json on this computer (it is only sent to api.hypixel.net).',
    'Open raw skin': 'Open the raw 64×64 skin PNG in a new tab.',
    'Download skin': 'Download the raw 64×64 skin PNG file.',
    'Download body render': 'Download a 96×192 front-facing body render built from the skin PNG.',
    'Skin history': 'Jump to the Skin History tab for this player.',
    'Item history': 'Open the item passport: ownership timeline, first/last seen, modifications and sources for this nonce.',
    'Find similar items': 'Find items with the exact same enchantments and tiers — searches your local cache and PitPanda\'s global item database.',
    'Search items by name': 'This item has no detected enchantments, so search the item database by its name instead.',
    'Copy': 'Copy this value to the clipboard.',
    'Copy link': 'Copy this link to the clipboard.',
    'Copy seed map link': 'Copy the Chunkbase Seed Map link with your seed, version, dimension and coordinates.',
    'Copy seed': 'Copy the current world seed to the clipboard.',
    'Open Seed Map on Chunkbase': 'Open Chunkbase\'s Seed Map in a new tab with your seed, platform, dimension, coordinates and zoom pre-filled.',
    'Find slime chunks': 'Compute slime chunks around the center coordinates using the Java Edition algorithm (works offline).',
    'All events': 'Show all item tracking events: first sightings, ownership changes and item modifications.',
    'Ownership changes': 'Show only ownership-change events (an item seen on a different player between lookups).',
    'Item changes': 'Show only item modification events (lore/enchant/lives changes).',
    'First seen': 'Show only first-sighting events.',
    'Search': 'Run the search.'
  };

  function cleanLabel(s) {
    return String(s || '').replace(/^[^\w#(]+/, '').replace(/[→←↗]+$/g, '').trim();
  }

  function annotateHelp() {
    const sel = 'button, a.btn, .tab, .mode-switch button, select, input[type=text], input[type=password]';
    $$(sel).forEach((el) => {
      if (el.dataset.help) { el.setAttribute('aria-label', el.dataset.help); return; }
      const raw = (el.innerText || el.textContent || '').replace(/\s+/g, ' ').trim();
      const label = cleanLabel(raw);
      let help = null;
      if (el.classList.contains('card-mode')) {
        help = 'Cycle display mode for this item only: Names → Tags → Obscure.';
      } else if (el.tagName === 'SELECT') {
        help = 'Choose an option from this dropdown.';
      } else if (el.tagName === 'INPUT') {
        const ph = el.getAttribute('placeholder') || '';
        help = ph ? ('Type here — ' + ph) : 'Text input box.';
      } else if (HELP_TEXT[raw]) {
        help = HELP_TEXT[raw];
      } else if (HELP_TEXT[label]) {
        help = HELP_TEXT[label];
      } else if (raw.indexOf('👁') === 0 || label.indexOf('👁') === 0) {
        help = 'Cycle display mode for this item only: Names → Tags → Obscure.';
      } else if (label.indexOf('Open') === 0) {
        help = 'Open this tool in a new tab (seed and platform pre-filled where supported).';
      } else if (label.indexOf('Prev') === 0) {
        help = 'Go to the previous page.';
      } else if (label.indexOf('Next') === 0) {
        help = 'Go to the next page.';
      } else if (el.tagName === 'A' && el.getAttribute('href') && el.getAttribute('href').indexOf('#/') === 0) {
        help = 'Open this page.';
      }
      if (!help) return;
      el.dataset.help = help;
      el.setAttribute('aria-label', help);
    });
  }

  /* ---------------- Modal ---------------- */
  function openModal(html) {
    const root = document.getElementById('modalRoot');
    root.innerHTML = '<div class="modal-overlay" id="modalOverlay"><div class="modal">' +
      '<button class="modal-close" id="modalClose" aria-label="Close">✕</button>' + html + '</div></div>';
    document.body.classList.add('modal-open');
    const overlay = document.getElementById('modalOverlay');
    overlay.addEventListener('mousedown', (e) => { if (e.target === overlay) closeModal(); });
    const close = document.getElementById('modalClose');
    if (close) close.onclick = closeModal;
  }

  function closeModal() {
    const root = document.getElementById('modalRoot');
    if (root) root.innerHTML = '';
    document.body.classList.remove('modal-open');
  }

  function openItemModal(it) {
    const chips = (it.enchants || []).map((e) =>
      '<span class="chip">' + esc(String(e.key || '').replace(/_/g, ' ')) + (e.tier ? ' ' + roman(e.tier) : '') + '</span>').join('');
    const lore = (it.lore || []).map((l) => '<div>' + mcText(l) + '</div>').join('');
    const q = (it.enchants && it.enchants.length) ? it.enchants[0].key : it.name;
    const nonce = it.nonce;
    const key = itemKey(it);
    const isPlain = (nonce === null || nonce === undefined || nonce === '');
    let histHtml = '';
    let actions = '';
    const h = (state.itemHistory || {})[key];
    if (h) {
      const owners = h.ownerHistory || h.owners || [];
      const chain = owners.map((o, i) => {
        const tags = [];
        if (i === 0) tags.push('first seen');
        if (o.current) tags.push('latest / current');
        const when = [];
        if (o.firstSeen) when.push('first ' + timeAgo(o.firstSeen) + ' ago');
        if (o.lastSeen) when.push('last ' + timeAgo(o.lastSeen) + ' ago');
        if (o.events) when.push(o.events + ' event' + (o.events === 1 ? '' : 's'));
        return '<li class="owner-step' + (o.current ? ' current' : '') + '">' +
          '<a href="#/players/' + encodeURIComponent(o.uuid) + '">' + esc(o.name) + '</a>' +
          (tags.length ? ' <span class="chip">' + esc(tags.join(' · ')) + '</span>' : '') +
          '<div class="muted small">' + esc(when.join(' · ')) + '</div>' +
        '</li>';
      }).join('');
      histHtml = '<div class="modal-track">' +
        '<div class="kv"><span>First seen</span><b>' + (h.firstSeen ? timeAgo(h.firstSeen) + ' ago' : '—') + '</b></div>' +
        '<div class="kv"><span>Events recorded</span><b>' + (h.events || 0) + '</b></div>' +
        '<details class="owners-dd" open>' +
          '<summary>' + (isPlain ? 'Players seen with it' : 'Owners tracked') + ' (' + (h.ownersCount || owners.length || 1) + ') — click to expand the order &amp; timestamps</summary>' +
          '<ol class="owner-chain">' + chain + '</ol>' +
          '<div class="muted small">Order = who was seen with the item first → latest. Click any name to open that player\'s profile.' + (isPlain ? ' Regular items can exist in many inventories at once.' : '') + '</div>' +
        '</details>' +
      '</div>';
    }
    actions += '<button class="btn ghost sm" id="openPassport" data-help="Open the item passport: first/last seen, ownership or state changes, and every player seen with this item.">📜 Item history</button>';
    const hasEnchants = !!(it.enchants && it.enchants.length);
    actions += '<button class="btn ghost sm" id="findSimilar">' + (hasEnchants ? '🔍 Find similar items' : '🔍 Search items by name') + '</button>';
    actions += '<button class="btn ghost sm" id="priceCheck" data-help="Open Price Check for this item: community prices in gold/vile/PB/water with sources, dates and links, plus a Pit slang glossary.">💰 View prices</button>';
    actions += '<button class="btn ghost sm" id="possibleEnchants" data-help="See every enchant that can roll on this item type, with what each tier does, token rules and enchanting costs.">✨ Possible enchants</button>';
    if (hasEnchants) actions += '<button class="btn ghost sm" id="enchantHistory" data-help="See the enchant history of this item: every enchant set it has had over time, from tracked lookups.">📈 Enchant history</button>';
    openModal(
      '<div class="modal-item">' +
        '<div class="modal-item-head">' +
          '<div class="tex-box">' + itemImgHtml(it, true) + '</div>' +
          '<div>' +
            '<div class="modal-item-name">' + mcText(it.name) + '</div>' +
            (chips ? '<div class="chips">' + chips + '</div>' : '') +
          '</div>' +
        '</div>' +
        '<div class="modal-lore">' + lore +
          (it.vanilla_enchants && it.vanilla_enchants.length ? '<div class="muted">' + esc(it.vanilla_enchants.join(', ')) + '</div>' : '') +
        '</div>' +
        '<div class="modal-pricing" id="modalPricing">' + (PRICE_DATA ? pricingInnerHtml(it) : '<div class="mp-head">💰 Pricing</div><div class="muted small">Loading community prices…</div>') + '</div>' +
        histHtml +
        '<div class="modal-meta muted small">' + esc(LOC_LABELS[it.location] || it.location || '') +
          (it.nonce != null ? ' · ' + nonceText(it.nonce, modeFor(key)) : ' · regular item (tracked by type)') + '</div>' +
        '<div class="modal-actions">' + actions + '</div>' +
      '</div>'
    );
    const findBtn = document.getElementById('findSimilar');
    if (findBtn) findBtn.onclick = () => {
      closeModal();
      if (hasEnchants) {
        const e = it.enchants.map((x) => x.key + ':' + (x.tier || 0)).join(',');
        location.hash = '#/similar?e=' + encodeURIComponent(e) + (nonce != null ? '&nonce=' + encodeURIComponent(nonce) : '');
      } else {
        location.hash = '#/items?q=' + encodeURIComponent(q);
      }
    };
    const passportBtn = document.getElementById('openPassport');
    if (passportBtn) passportBtn.onclick = () => { closeModal(); location.hash = '#/item/' + encodeURIComponent(key); };
    if (!PRICE_DATA) {
      loadPriceData().then(() => {
        const el = document.getElementById('modalPricing');
        if (el && el.isConnected) el.innerHTML = pricingInnerHtml(it);
      });
    }
    const priceBtn = document.getElementById('priceCheck');
    if (priceBtn) priceBtn.onclick = async () => {
      closeModal();
      await loadPriceData();
      const pq = priceQueryForItem(it);
      location.hash = '#/prices?q=' + encodeURIComponent(pq);
    };
    const possBtn = document.getElementById('possibleEnchants');
    if (possBtn) possBtn.onclick = () => {
      closeModal();
      const pool = enchantPoolForItem(it);
      location.hash = '#/enchants?type=' + encodeURIComponent(pool) + '&item=' + encodeURIComponent(stripMcText(it.name));
    };
    const histBtn = document.getElementById('enchantHistory');
    if (histBtn) histBtn.onclick = () => { closeModal(); openEnchantHistoryModal(it, key); };
  }

  async function openEnchantHistoryModal(it, key) {
    openModal('<h2 style="margin:0 0 10px">📈 Enchant History</h2><div id="enchHistBody" class="spinner">Loading tracked history…</div>');
    let res;
    try {
      res = await api('/api/item/' + encodeURIComponent(key));
    } catch (err) {
      res = { success: false, error: String(err) };
    }
    const body = document.getElementById('enchHistBody');
    if (!body) return;
    if (!res.success) {
      body.innerHTML = '<div class="error">' + esc(res.error || 'No tracked history for this item yet.') + '</div>' +
        '<p class="muted small">Enchant history is built from tracked lookups (Item Tracking). Look up players holding this item to build it.</p>';
      return;
    }
    const events = (res.events || []).slice().reverse();
    const sets = [];
    let prevKey = '';
    events.forEach((ev) => {
      const info = parseLoreInfo(ev.state || {});
      const ench = info.enchants.map((e) => ({ name: e.name, rare: e.rare, tier: e.tier }));
      const sig = ench.map((e) => e.name.toLowerCase() + ':' + e.tier).sort().join(',') + '|' + (info.lives || '');
      if (sig === prevKey) return;
      prevKey = sig;
      sets.push({ ts: ev.ts, event: ev.event, playerName: ev.playerName, uuid: ev.uuid, enchants: ench, lives: info.lives });
    });
    if (!sets.length) {
      body.innerHTML = '<div class="empty">No enchant data recorded yet for this item.</div>';
      return;
    }
    body.innerHTML = '<p class="muted small">Every enchant set this item has had, newest first, from tracked lookups. Enchants change when an item is re-enchanted (e.g. Rage Pants re-roll) or gemmed (+1 tier to one non-RARE! enchant).</p>' +
      '<div class="timeline">' + sets.map((s, i) =>
        '<div class="timeline-item"><div class="timeline-dot' + (i === 0 ? '' : ' owner') + '"></div>' +
          '<div class="timeline-head"><span class="ev-badge ' + (i === 0 ? 'ev-state' : 'ev-first') + '">' + (i === 0 ? 'current' : 'earlier') + '</span>' +
            '<span>' + (s.playerName ? ownerLinkHtml(s.uuid, s.playerName, state.displayMode, false) : '') + '</span>' +
            '<span class="muted small">' + fmtDateTime(s.ts) + ' · ' + timeAgo(s.ts) + ' ago</span></div>' +
          '<div class="chips" style="margin-top:4px">' +
            (s.enchants.length ? s.enchants.map((e) => '<span class="chip">' + esc((e.rare ? 'RARE! ' : '') + e.name + ' ' + e.tier) + '</span>').join('') : '<span class="muted small">No enchants (fresh item)</span>') +
            (s.lives ? '<span class="chip">Lives ' + esc(s.lives) + '</span>' : '') +
          '</div>' +
        '</div>').join('') + '</div>';
  }

  function openCardModal(p) {
    const url = '/api/card/' + encodeURIComponent(p.uuid) + '.svg';
    openModal(
      '<h2 style="margin:0 0 12px">🖼 Stat Card</h2>' +
      '<img class="card-img" src="' + url + '" alt="Stat card">' +
      '<div class="modal-actions"><a class="btn" href="' + url + '" download="' + esc(p.name) + '-pitpanda-card.svg">⬇ Download SVG</a></div>'
    );
  }

  async function openSkinModal(p) {
    const u = encodeURIComponent(p.uuid);
    openModal(
      '<h2 style="margin:0 0 12px">🧍 Player Skin</h2>' +
      '<div class="skin-modal-grid">' +
        '<div class="skin-stage"><img src="/api/body/' + u + '.png" alt="Body render"></div>' +
        '<div class="skin-stage"><img class="skin-raw" src="/api/skin/' + u + '.png" alt="Skin texture"></div>' +
      '</div>' +
      '<div id="skinInfo" class="muted small">Fetching skin info…</div>' +
      '<div class="modal-actions">' +
        '<a class="btn ghost sm" href="/api/skin/' + u + '.png" target="_blank" rel="noopener">Open raw skin</a>' +
        '<a class="btn ghost sm" href="/api/skin/' + u + '.png" download="' + esc(p.name) + '-skin.png">⬇ Download skin</a>' +
        '<a class="btn ghost sm" href="/api/body/' + u + '.png" download="' + esc(p.name) + '-body.png">⬇ Body render</a>' +
        '<button class="btn ghost sm" id="skinHistBtn">📜 Skin history</button>' +
      '</div>'
    );
    const histBtn = document.getElementById('skinHistBtn');
    if (histBtn) histBtn.onclick = () => { closeModal(); openTabForPlayer(p, 'skins'); };
    try {
      const info = await api('/api/skininfo/' + u);
      const el = document.getElementById('skinInfo');
      if (el) {
        el.innerHTML = info.success
          ? 'Skin loaded from provider: <b class="ok">' + esc(info.provider) + '</b> · ' + info.width + '×' + info.height +
            ' · cached locally in <code>data/skins</code>'
          : '<span class="bad">' + esc(info.error || 'Could not fetch skin') + '</span>';
      }
    } catch (err) { /* ignore */ }
  }

  function uuidFormats(uuid) {
    const u = String(uuid || '').toLowerCase();
    const dashed = u.indexOf('-') !== -1 ? u : (u.slice(0, 8) + '-' + u.slice(8, 12) + '-' + u.slice(12, 16) + '-' + u.slice(16, 20) + '-' + u.slice(20));
    const undashed = dashed.replace(/-/g, '');
    let ints = '';
    try {
      const hex = dashed.replace(/-/g, '');
      const nums = [];
      for (let i = 0; i < 32; i += 8) {
        let v = parseInt(hex.slice(i, i + 8), 16);
        if (v >= 0x80000000) v -= 0x100000000;
        nums.push(v);
      }
      ints = '[I; ' + nums.join(', ') + ']';
    } catch (e) { ints = ''; }
    return [
      ['Dashed', dashed],
      ['Undashed', undashed],
      ['Dashed uppercase', dashed.toUpperCase()],
      ['Undashed uppercase', undashed.toUpperCase()],
      ['Bukkit OfflinePlayer', 'OfflinePlayer:' + dashed],
      ['NBT int array', ints]
    ];
  }

  function copyText(text) {
    if (navigator.clipboard && navigator.clipboard.writeText) {
      return navigator.clipboard.writeText(text).catch(() => {});
    }
    try {
      const ta = document.createElement('textarea');
      ta.value = text;
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      ta.remove();
    } catch (e) { /* ignore */ }
    return Promise.resolve();
  }

  function uuidCardHtml(p) {
    if (!p.uuid || p.isDemo) return '';
    const rows = uuidFormats(p.uuid).map((f) =>
      '<div class="uuid-row"><span class="uuid-label">' + esc(f[0]) + '</span>' +
      '<code class="uuid-val">' + esc(f[1]) + '</code>' +
      '<button class="btn ghost sm uuid-copy" data-copy="' + esc(f[1]) + '">Copy</button></div>').join('');
    return '<div class="card"><h3>UUID Formats</h3>' + rows + '</div>';
  }

  function downloadJson(p) {
    const blob = new Blob([JSON.stringify(p, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = (p.name || 'player') + '-pitpanda.json';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  }

  /* ---------------- Shared bits ---------------- */
  function playerCard(p) {
    const mode = state.displayMode;
    const av = mode === 'names' ? avatarHtml(p.uuid, 'sm', p.isDemo, 64) : '<div class="avatar sm demo">' + (mode === 'tags' ? '🏷' : '👤') + '</div>';
    const nm = mode === 'names' ? mcText(p.formattedName || p.name)
      : (mode === 'tags' ? '<span class="owner-tag">' + esc(tagFor(p.uuid)) + '</span>' : obfBlocks(8));
    return '<a class="player-card" href="#/players/' + encodeURIComponent(p.uuid) + '">' +
      av +
      '<div class="pc-body">' +
        '<div class="pc-name">' + nm + '</div>' +
        '<div class="pc-meta">' + mcText(p.formattedLevel || '') + ' · ' + fmtGold(p.gold) + ' · ' + fmtPlaytime(p.playtime) + '</div>' +
      '</div>' +
    '</a>';
  }

  function miniStat(label, value) {
    return '<div class="mini-stat"><div class="ms-label">' + esc(label) + '</div><div class="ms-value">' + value + '</div></div>';
  }

  function progressBar(label, value, max, cls) {
    const pct = max ? Math.max(0, Math.min(100, (Number(value) / Number(max)) * 100)) : 0;
    return '<div class="progress">' +
      '<div class="progress-label"><span>' + esc(label) + '</span><span>' + fmtNum(value) + ' / ' + fmtNum(max) + '</span></div>' +
      '<div class="progress-track"><div class="progress-fill ' + cls + '" style="width:' + pct.toFixed(1) + '%"></div></div>' +
    '</div>';
  }

  function sparkline(values, color) {
    const vals = (values || []).filter((v) => v !== null && v !== undefined && v !== '').map(Number).filter((v) => isFinite(v));
    if (vals.length < 2) return '<div class="muted small">Need 2+ snapshots — hit Refresh later.</div>';
    const w = 260, h = 44, pad = 5;
    const min = Math.min.apply(null, vals), max = Math.max.apply(null, vals);
    const range = (max - min) || 1;
    const pts = vals.map((v, i) => {
      const x = pad + (i * (w - 2 * pad)) / (vals.length - 1);
      const y = h - pad - ((v - min) / range) * (h - 2 * pad);
      return x.toFixed(1) + ',' + y.toFixed(1);
    }).join(' ');
    const area = pts + ' ' + (w - pad) + ',' + (h - pad) + ' ' + pad + ',' + (h - pad);
    return '<svg class="spark" viewBox="0 0 ' + w + ' ' + h + '" preserveAspectRatio="none">' +
      '<polygon points="' + area + '" fill="' + color + '" opacity="0.12"/>' +
      '<polyline points="' + pts + '" fill="none" stroke="' + color + '" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>' +
    '</svg>';
  }

  function historyCard(p) {
    const h = state.history || [];
    const latest = h[h.length - 1];
    const prev = h.length > 1 ? h[h.length - 2] : null;
    let deltaHtml = '<div class="muted small" style="margin-bottom:8px">No previous snapshot yet — refresh later to track gains.</div>';
    if (prev && latest) {
      const items = [
        ['Kills', latest.kills - prev.kills, 'int'],
        ['Lifetime Gold', latest.lifetimeGold - prev.lifetimeGold, 'gold'],
        ['XP', latest.xp - prev.xp, 'int'],
        ['Playtime', latest.playtime - prev.playtime, 'min']
      ];
      deltaHtml = '<div class="delta-grid">' + items.map((row) => {
        const label = row[0], d = Number(row[1] || 0), kind = row[2];
        const cls = d > 0 ? 'up' : d < 0 ? 'down' : 'flat';
        const sign = d > 0 ? '+' : '';
        let txt;
        if (kind === 'gold') txt = sign + fmtGold(d);
        else if (kind === 'min') txt = sign + fmtInt(d) + 'm';
        else txt = sign + fmtInt(d);
        return '<div class="delta"><span class="muted small">' + label + '</span><b class="' + cls + '">' + txt + '</b></div>';
      }).join('') + '</div>';
    }
    const series = (key) => h.map((s) => s[key]);
    return '<div class="card">' +
      '<h3>Recent Gains</h3>' + deltaHtml +
      '<div class="spark-label"><span>Kills</span><span>' + fmtInt(latest ? latest.kills : p.stats.kills) + '</span></div>' + sparkline(series('kills'), '#6fe07d') +
      '<div class="spark-label"><span>Lifetime Gold</span><span>' + fmtGold(latest ? latest.lifetimeGold : p.stats.lifetimeGold) + '</span></div>' + sparkline(series('lifetimeGold'), '#ffcc66') +
      '<div class="spark-label"><span>XP</span><span>' + fmtInt(latest ? latest.xp : p.stats.xp) + '</span></div>' + sparkline(series('xp'), '#7cc4ff') +
      '<div class="muted small" style="margin-top:8px">' + h.length + ' snapshot' + (h.length === 1 ? '' : 's') + ' stored locally.</div>' +
    '</div>';
  }

  function positionsCard(p) {
    const gp = (p && p.globalPositions) || {};
    const gkeys = Object.keys(gp);
    if (gkeys.length) {
      gkeys.sort((a, b) => gp[a] - gp[b]);
      return '<div class="card"><h3>Global Positions</h3>' +
        gkeys.slice(0, 8).map((k) =>
          '<div class="pos-row"><div class="pos-top"><span>' + esc(STAT_LABELS[k] || k) + '</span>' +
          '<b>#' + fmtInt(gp[k]) + ' <span class="muted small">global</span></b></div></div>').join('') +
        '<div class="muted small" style="margin-top:8px">Global leaderboard ranks from PitPanda\'s public API.</div></div>';
    }
    const pos = state.positions || {};
    const keys = Object.keys(pos);
    if (!keys.length) return '';
    keys.sort((a, b) => (pos[b].percentile - pos[a].percentile) || (pos[a].rank - pos[b].rank));
    const shown = keys.slice(0, 7);
    return '<div class="card"><h3>Leaderboard Positions</h3>' +
      shown.map((k) => {
        const x = pos[k];
        return '<div class="pos-row">' +
          '<div class="pos-top"><span>' + esc(STAT_LABELS[k] || k) + '</span>' +
            '<b>#' + x.rank + ' <span class="muted small">of ' + x.total + '</span></b></div>' +
          '<div class="pos-bar"><div class="pos-fill" style="width:' + Math.max(2, x.percentile) + '%"></div></div>' +
        '</div>';
      }).join('') +
      '<div class="muted small" style="margin-top:8px">Ranked against players cached on this server.</div></div>';
  }

  /* ---------------- Quakecraft (Hypixel game QUAKECRAFT -> stats.Quake) ---------------- */

  const QUAKE_LABELS = {
    coins: 'Coins',
    wins: 'Solo Wins', kills: 'Solo Kills', deaths: 'Solo Deaths', killstreaks: 'Solo Killstreaks',
    kills_dm: 'Solo Deathmatch Kills', distance_travelled: 'Solo Distance Travelled', shots_fired: 'Solo Shots Fired', headshots: 'Solo Headshots',
    wins_teams: 'Teams Wins', kills_teams: 'Teams Kills', deaths_teams: 'Teams Deaths', killstreaks_teams: 'Teams Killstreaks',
    kills_dm_teams: 'Teams Deathmatch Kills', distance_travelled_teams: 'Teams Distance Travelled', shots_fired_teams: 'Teams Shots Fired', headshots_teams: 'Teams Headshots',
    wins_solo_tourney: 'Tournament Wins', kills_solo_tourney: 'Tournament Kills', deaths_solo_tourney: 'Tournament Deaths',
    killstreaks_solo_tourney: 'Tournament Killstreaks', distance_travelled_solo_tourney: 'Tournament Distance Travelled',
    shots_fired_solo_tourney: 'Tournament Shots Fired', headshots_solo_tourney: 'Tournament Headshots',
    kills_timeattack: 'Time Attack Kills', highest_killstreak: 'Highest Killstreak',
    kills_since_update_feb_2017: 'Solo Kills (since Feb 2017 update)', kills_since_update_feb_2017_teams: 'Teams Kills (since Feb 2017 update)',
    weekly_kills_a: 'Weekly Kills (A)', weekly_kills_b: 'Weekly Kills (B)', monthly_kills_a: 'Monthly Kills (A)', monthly_kills_b: 'Monthly Kills (B)',
    dash_power: 'Dash Power', dash_cooldown: 'Dash Cooldown',
    barrel: 'Barrel', case: 'Case', killsound: 'Kill Sound', muzzle: 'Muzzle', sight: 'Sight', trigger: 'Trigger', beam: 'Beam',
    hat: 'Hat', armor: 'Armor', boots: 'Boots', leggings: 'Leggings', selectedKillPrefix: 'Selected Kill Prefix', packages: 'Owned Packages',
    instantRespawn: 'Instant Respawn', showKillPrefix: 'Show Kill Prefix', compass_selected: 'Compass Selected', enable_sound: 'Sound Enabled',
    showDashCooldown: 'Show Dash Cooldown', alternativeGunCooldownIndicator: 'Alternative Gun Cooldown Indicator',
    godlikes: 'Godlikes', trigger_seconds: 'Trigger (seconds)', kill_prefix: 'Kill Prefix',
    kills_per_shot: 'Solo Kills per Shot', headshots_per_kill: 'Solo Headshots per Kill', kd: 'Solo K/D',
    kills_per_shot_teams: 'Teams Kills per Shot', headshots_per_kill_teams: 'Teams Headshots per Kill', kd_teams: 'Teams K/D',
    prefix: 'Kill Prefix Progress'
  };
  const QUAKE_BOARDS = [
    { id: 'quake.kills', label: 'Kills' },
    { id: 'quake.wins', label: 'Wins' },
    { id: 'quake.headshots', label: 'Headshots' },
    { id: 'quake.killstreaks', label: 'Killstreaks' },
    { id: 'quake.highest_killstreak', label: 'Highest Killstreak' },
    { id: 'quake.godlikes', label: 'Godlikes' },
    { id: 'quake.coins', label: 'Coins' },
    { id: 'quake.deaths', label: 'Deaths' }
  ];
  const QUAKE_TEAM_KEYS = ['wins_teams', 'kills_teams', 'deaths_teams', 'killstreaks_teams', 'kills_dm_teams', 'distance_travelled_teams', 'shots_fired_teams', 'headshots_teams', 'kills_per_shot_teams', 'headshots_per_kill_teams', 'kd_teams'];
  const QUAKE_TOURNEY_KEYS = ['wins_solo_tourney', 'kills_solo_tourney', 'deaths_solo_tourney', 'killstreaks_solo_tourney', 'distance_travelled_solo_tourney', 'shots_fired_solo_tourney', 'headshots_solo_tourney'];
  const QUAKE_SOLO_KEYS = ['wins', 'kills', 'deaths', 'killstreaks', 'kills_dm', 'distance_travelled', 'shots_fired', 'headshots', 'kills_per_shot', 'headshots_per_kill', 'kd'];
  const QUAKE_COSMETIC_KEYS = ['barrel', 'case', 'killsound', 'muzzle', 'sight', 'trigger', 'beam', 'hat', 'armor', 'boots', 'leggings', 'selectedKillPrefix', 'packages', 'instantRespawn', 'showKillPrefix', 'compass_selected', 'enable_sound', 'showDashCooldown', 'alternativeGunCooldownIndicator', 'dash_power', 'dash_cooldown', 'trigger_seconds', 'kill_prefix', 'prefix'];
  const QUAKE_PRIORITY_KEYS = ['wins', 'kills', 'deaths', 'headshots', 'shots_fired', 'killstreaks', 'highest_killstreak', 'godlikes', 'coins', 'wins_teams', 'kills_teams', 'deaths_teams', 'headshots_teams', 'shots_fired_teams', 'wins_solo_tourney', 'kills_solo_tourney', 'deaths_solo_tourney', 'kills_timeattack', 'distance_travelled', 'distance_travelled_teams', 'kills_per_shot', 'kills_per_shot_teams'];

  function quakeLabel(k) {
    if (QUAKE_LABELS[k]) return QUAKE_LABELS[k];
    if (k.indexOf('votes_') === 0) return 'Map votes: ' + k.slice(6).replace(/_/g, ' ');
    if (k.indexOf('message') === 0) return 'Message: ' + k.slice(7).replace(/([a-z])([A-Z])/g, '$1 $2').replace(/_/g, ' ');
    return String(k || '').replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
  }
  function qnum(stats, k) {
    const v = Number((stats || {})[k] || 0);
    return isFinite(v) ? v : 0;
  }
  function qdiv(a, b) { return b ? a / b : 0; }
  function qpct(a, b) { return b ? (a / b) * 100 : 0; }

  function qhas(raw, k) { return Object.prototype.hasOwnProperty.call(raw || {}, k) && raw[k] !== null && raw[k] !== undefined; }

  function quakeDerived(raw) {
    const s = raw || {};
    const n = (k) => qnum(s, k);
    const solo = { wins: n('wins'), kills: n('kills'), deaths: n('deaths'), killstreaks: n('killstreaks'), headshots: n('headshots'), shots: n('shots_fired'), distance: n('distance_travelled') };
    const teams = { wins: n('wins_teams'), kills: n('kills_teams'), deaths: n('deaths_teams'), killstreaks: n('killstreaks_teams'), headshots: n('headshots_teams'), shots: n('shots_fired_teams'), distance: n('distance_travelled_teams') };
    const tourney = { wins: n('wins_solo_tourney'), kills: n('kills_solo_tourney'), deaths: n('deaths_solo_tourney'), killstreaks: n('killstreaks_solo_tourney'), headshots: n('headshots_solo_tourney'), shots: n('shots_fired_solo_tourney'), distance: n('distance_travelled_solo_tourney') };
    const total = {
      wins: solo.wins + teams.wins, kills: solo.kills + teams.kills, deaths: solo.deaths + teams.deaths,
      killstreaks: solo.killstreaks + teams.killstreaks, headshots: solo.headshots + teams.headshots,
      shots: solo.shots + teams.shots, distance: solo.distance + teams.distance
    };
    const soloKps = n('kills_per_shot'), teamsKps = n('kills_per_shot_teams');
    const estShots = total.shots || ((soloKps ? solo.kills / soloKps : 0) + (teamsKps ? teams.kills / teamsKps : 0));
    const accuracy = total.shots ? qpct(total.kills, total.shots) : (estShots ? qpct(total.kills, estShots) : null);
    const accuracySolo = qhas(s, 'shots_fired') ? qpct(solo.kills, solo.shots) : (soloKps ? soloKps * 100 : null);
    const accuracyTeams = qhas(s, 'shots_fired_teams') ? qpct(teams.kills, teams.shots) : (teamsKps ? teamsKps * 100 : null);
    const accuracyTourney = qhas(s, 'shots_fired_solo_tourney') ? qpct(tourney.kills, tourney.shots) : null;
    const hasTourney = qhas(s, 'wins_solo_tourney') || qhas(s, 'kills_solo_tourney') || qhas(s, 'deaths_solo_tourney');
    const hasDistance = qhas(s, 'distance_travelled') || qhas(s, 'distance_travelled_teams');
    const hasWeekly = qhas(s, 'weekly_kills_a') || qhas(s, 'weekly_kills_b');
    const hasMonthly = qhas(s, 'monthly_kills_a') || qhas(s, 'monthly_kills_b');
    return {
      solo, teams, tourney, total, hasTourney, hasDistance, hasWeekly, hasMonthly,
      hasShots: !!total.shots || !!soloKps || !!teamsKps,
      kd: qdiv(total.kills, total.deaths), kdSolo: qdiv(solo.kills, solo.deaths), kdTeams: qdiv(teams.kills, teams.deaths), kdTourney: qdiv(tourney.kills, tourney.deaths),
      accuracy, accuracySolo, accuracyTeams, accuracyTourney,
      headshotPct: qpct(total.headshots, total.kills), headshotPctSolo: qpct(solo.headshots, solo.kills), headshotPctTeams: qpct(teams.headshots, teams.kills),
      headshotShotPct: total.shots ? qpct(total.headshots, total.shots) : null,
      coins: n('coins'), highestKillstreak: n('highest_killstreak'), godlikes: n('godlikes'), killsTimeattack: n('kills_timeattack'),
      weeklyKills: n('weekly_kills_a') + n('weekly_kills_b'), monthlyKills: n('monthly_kills_a') + n('monthly_kills_b')
    };
  }

  function quakeFmtRaw(key, v) {
    if (v === null || v === undefined) return '-';
    if (typeof v === 'boolean') return v ? 'Yes' : 'No';
    if (Array.isArray(v)) return v.length ? v.join(', ') : '(none)';
    if (key === 'prefix' && v && typeof v === 'object' && Array.isArray(v.runs)) {
      const txt = v.runs.map((r) => (r && r.text) || '').join('');
      return (txt || '(none)') + (v.score != null ? ' (score ' + fmtInt(v.score) + ')' : '');
    }
    if (typeof v === 'object') return JSON.stringify(v);
    if (typeof v === 'number') {
      if (/distance/.test(key)) return fmtInt(v) + ' blocks';
      return Number.isInteger(v) ? fmtInt(v) : fmtNum(v);
    }
    const s = String(v);
    return s === '' ? '(not set)' : s;
  }

  function quakeModeCard(title, raw, suffix, extra) {
    const f = (k) => qnum(raw, k + suffix);
    const has = (k) => qhas(raw, k + suffix);
    const kills = f('kills'), deaths = f('deaths'), shots = f('shots_fired'), hs = f('headshots'), kps = qnum(raw, 'kills_per_shot' + suffix);
    const acc = has('shots_fired') ? qpct(kills, shots).toFixed(1) + '%' : (has('kills_per_shot') ? (kps * 100).toFixed(1) + '%' : '—');
    const cells = [
      ['Wins', fmtInt(f('wins'))],
      ['Kills', fmtInt(kills)],
      ['Deaths', fmtInt(deaths)],
      ['K/D', qdiv(kills, deaths).toFixed(2)],
      ['Killstreaks', fmtInt(f('killstreaks'))],
      ['Headshots', fmtInt(hs)],
      ['Headshot % of kills', qpct(hs, kills).toFixed(1) + '%'],
      ['Shots Fired', has('shots_fired') ? fmtInt(shots) : '—'],
      [has('shots_fired') ? 'Accuracy' : (has('kills_per_shot') ? 'Accuracy (from Crafty kills/shot)' : 'Accuracy'), acc],
      ['Distance Travelled', has('distance_travelled') ? fmtInt(f('distance_travelled')) + ' blocks' : '—']
    ];
    (extra || []).forEach((pair) => cells.push([pair[0], has(pair[1]) ? fmtInt(qnum(raw, pair[1])) : '—']));
    return '<div class="card"><h3>' + esc(title) + '</h3><div class="stat-grid">' +
      cells.map((pair) => '<div class="stat-cell"><span class="sc-label">' + esc(pair[0]) + '</span><span class="sc-value">' + esc(pair[1]) + '</span></div>').join('') +
      '</div></div>';
  }

  function quakeAllStatsHtml(raw, partial) {
    const stats = raw || {};
    const used = {};
    const take = (keys) => keys.filter((k) => Object.prototype.hasOwnProperty.call(stats, k) && !used[k]).map((k) => { used[k] = true; return k; });
    const allKeys = Object.keys(stats);
    const groups = [
      { title: 'Solo stats', keys: take(QUAKE_SOLO_KEYS) },
      { title: 'Teams stats', keys: take(QUAKE_TEAM_KEYS) },
      { title: 'Solo Tournament stats', keys: take(QUAKE_TOURNEY_KEYS) },
      { title: 'Coins, godlikes, streaks, time attack & weekly/monthly kills', keys: take(['coins', 'godlikes', 'highest_killstreak', 'kills_timeattack', 'kills_since_update_feb_2017', 'kills_since_update_feb_2017_teams', 'weekly_kills_a', 'weekly_kills_b', 'monthly_kills_a', 'monthly_kills_b']) },
      { title: 'Map votes', keys: take(allKeys.filter((k) => k.indexOf('votes_') === 0)) },
      { title: 'Cosmetics, upgrades & settings', keys: take(QUAKE_COSMETIC_KEYS) },
      { title: 'Messages', keys: take(allKeys.filter((k) => k.indexOf('message') === 0)) },
      { title: 'Other raw stats.Quake fields', keys: take(allKeys) }
    ];
    const html = groups.filter((g) => g.keys.length).map((g) =>
      '<div class="stat-group"><h4>' + esc(g.title) + ' <span class="muted small">(' + g.keys.length + ')</span></h4><div class="stat-grid">' +
      g.keys.map((k) => '<div class="stat-cell"><span class="sc-label" title="Raw key: ' + esc(k) + '">' + esc(quakeLabel(k)) + '</span>' +
        '<span class="sc-value">' + esc(quakeFmtRaw(k, stats[k])) + '</span></div>').join('') +
      '</div></div>').join('');
    if (!html) return '<div class="empty">This player has no stats.Quake fields yet - they have not played Quakecraft.</div>';
    return html + '<div class="muted small" style="margin-top:10px">' +
      (partial
        ? 'These are the Quakecraft fields Crafty.gg exposes without an API key (mapped onto Hypixel <code>stats.Quake</code> names). Add a Hypixel API key in <a href="#/settings">Settings</a> for the complete raw object (shots fired, distance, tournament, map votes, cosmetics, settings, weekly/monthly kills).'
        : 'Every raw field from Hypixel\'s <code>stats.Quake</code> object is shown above (plus derived stats in the previous card).') +
      '</div>';
  }

  function quakeDerivedHtml(raw) {
    const d = quakeDerived(raw);
    const pct = (v) => v === null ? '—' : v.toFixed(1) + '%';
    const cells = [
      ['Overall Wins (Solo + Teams)', fmtInt(d.total.wins)],
      ['Overall Kills (Solo + Teams)', fmtInt(d.total.kills)],
      ['Overall Deaths (Solo + Teams)', fmtInt(d.total.deaths)],
      ['Overall K/D', d.kd.toFixed(2)],
      ['Solo K/D', d.kdSolo.toFixed(2)],
      ['Teams K/D', d.kdTeams.toFixed(2)],
      ['Tournament K/D', d.hasTourney ? d.kdTourney.toFixed(2) : '—'],
      ['Overall Headshots', fmtInt(d.total.headshots)],
      ['Headshot % of kills', d.headshotPct.toFixed(1) + '%'],
      ['Headshot % of shots', pct(d.headshotShotPct)],
      ['Overall Accuracy' + (d.hasShots && !qhas(raw, 'shots_fired') ? ' (from kills/shot)' : ''), pct(d.accuracy)],
      ['Solo Accuracy', pct(d.accuracySolo)],
      ['Teams Accuracy', pct(d.accuracyTeams)],
      ['Tournament Accuracy', pct(d.accuracyTourney)],
      ['Overall Killstreaks', fmtInt(d.total.killstreaks)],
      ['Highest Killstreak', fmtInt(d.highestKillstreak)],
      ['Godlikes', qhas(raw, 'godlikes') ? fmtInt(d.godlikes) : '—'],
      ['Overall Distance Travelled', d.hasDistance ? fmtInt(d.total.distance) + ' blocks' : '—'],
      ['Coins', fmtInt(d.coins)],
      ['Weekly Kills (A + B)', d.hasWeekly ? fmtInt(d.weeklyKills) : '—'],
      ['Monthly Kills (A + B)', d.hasMonthly ? fmtInt(d.monthlyKills) : '—'],
      ['Time Attack Kills', qhas(raw, 'kills_timeattack') ? fmtInt(d.killsTimeattack) : '—']
    ];
    return '<div class="stat-grid">' + cells.map((pair) =>
      '<div class="stat-cell"><span class="sc-label">' + esc(pair[0]) + '</span><span class="sc-value">' + esc(pair[1]) + '</span></div>').join('') + '</div>';
  }

  function quakeHistoryStats(history) {
    return (history || []).map((h) => (h && h.stats) ? h.stats : (h || {}));
  }

  function quakeTrackingHtml(history, raw) {
    const hist = quakeHistoryStats(history);
    const numericNow = {};
    Object.keys(raw || {}).forEach((k) => { const v = raw[k]; if (typeof v === 'number' && isFinite(v)) numericNow[k] = v; });
    const keySet = {};
    Object.keys(numericNow).forEach((k) => { keySet[k] = 1; });
    hist.forEach((h) => Object.keys(h || {}).forEach((k) => { if (typeof h[k] === 'number' && isFinite(h[k])) keySet[k] = 1; }));
    let keys = Object.keys(keySet);
    keys.sort((a, b) => {
      const ia = QUAKE_PRIORITY_KEYS.indexOf(a), ib = QUAKE_PRIORITY_KEYS.indexOf(b);
      if (ia !== -1 || ib !== -1) return (ia === -1 ? 999 : ia) - (ib === -1 ? 999 : ib);
      return quakeLabel(a).localeCompare(quakeLabel(b));
    });
    if (!keys.length) return '<div class="empty">No numeric Quakecraft stats to track yet.</div>';
    let stat = state.quakeStat;
    if (keys.indexOf(stat) === -1) stat = keys[0];
    const series = (k) => hist.map((h) => Number((h || {})[k] || 0));
    const vals = hist.length ? series(stat) : [qnum(numericNow, stat)];
    const first = vals.length ? vals[0] : 0;
    const latest = vals.length ? vals[vals.length - 1] : qnum(numericNow, stat);
    const prev = vals.length > 1 ? vals[vals.length - 2] : null;
    const delta = latest - first;
    const lastDelta = prev === null ? null : latest - prev;
    const fmtV = (n) => Number.isInteger(Number(n)) ? fmtInt(n) : fmtNum(n);
    const sign = (n) => (n > 0 ? '+' : '') + fmtV(n);
    const cls = (n) => (n > 0 ? 'up' : n < 0 ? 'down' : 'flat');
    const options = keys.map((k) => '<option value="' + esc(k) + '"' + (k === stat ? ' selected' : '') + '>' + esc(quakeLabel(k)) + '</option>').join('');
    const snapRows = hist.length ? hist.map((h, i) => {
      const st = h || {};
      const pst = i > 0 ? (hist[i - 1] || {}) : null;
      const dk = pst ? (Number(st.kills || 0) - Number(pst.kills || 0)) : 0;
      const dw = pst ? (Number(st.wins || 0) - Number(pst.wins || 0)) : 0;
      const dh = pst ? (Number(st.headshots || 0) - Number(pst.headshots || 0)) : 0;
      const dc = pst ? (Number(st.coins || 0) - Number(pst.coins || 0)) : 0;
      const snapTs = (history[i] && history[i].ts) || null;
      return '<tr><td>' + (snapTs ? new Date(Number(snapTs)).toLocaleString() : 'snapshot ' + (i + 1)) + '</td>' +
        '<td>' + fmtInt(st.kills || 0) + (pst ? ' <span class="' + cls(dk) + '">(' + sign(dk) + ')</span>' : '') + '</td>' +
        '<td>' + fmtInt(st.wins || 0) + (pst ? ' <span class="' + cls(dw) + '">(' + sign(dw) + ')</span>' : '') + '</td>' +
        '<td>' + fmtInt(st.headshots || 0) + (pst ? ' <span class="' + cls(dh) + '">(' + sign(dh) + ')</span>' : '') + '</td>' +
        '<td>' + fmtInt(st.coins || 0) + (pst ? ' <span class="' + cls(dc) + '">(' + sign(dc) + ')</span>' : '') + '</td>' +
        '<td>' + (qdiv(Number(st.kills || 0), Number(st.deaths || 0))).toFixed(2) + '</td></tr>';
    }).join('') : '';
    const statRows = keys.map((k) => {
      const vs = hist.length ? series(k) : [qnum(numericNow, k)];
      const f = vs.length ? vs[0] : 0;
      const l = vs.length ? vs[vs.length - 1] : 0;
      const p = vs.length > 1 ? vs[vs.length - 2] : null;
      const d = l - f;
      const ld = p === null ? null : l - p;
      return '<tr><td>' + esc(quakeLabel(k)) + '</td><td>' + fmtV(f) + '</td><td>' + fmtV(l) + '</td>' +
        '<td class="' + cls(d) + '">' + sign(d) + '</td><td class="' + (ld === null ? 'muted' : cls(ld)) + '">' + (ld === null ? '-' : sign(ld)) + '</td></tr>';
    }).join('');
    const prefsNote = (typeof window !== 'undefined' && window.PITTOOL_STATIC && !prefsEnabled())
      ? '<div class="notice" style="margin-bottom:10px">Browser preferences are off, so snapshots cannot be saved in this browser. Enable them in <a href="#/settings">Settings</a> to keep Quakecraft tracking history.</div>'
      : '';
    return prefsNote +
      '<div class="quake-track-top">' +
        '<div class="quake-track-pick"><span class="muted small">Track stat:</span> ' +
          '<select id="quakeStatSelect" data-help="Choose ANY Quakecraft stat to chart over time (every numeric stats.Quake field is tracked).">' + options + '</select>' +
        '</div>' +
        '<div class="quake-track-now"><span class="muted small">' + esc(quakeLabel(stat)) + '</span> <b>' + fmtV(latest) + '</b>' +
          (prev === null ? '' : ' <span class="' + cls(lastDelta) + '">(' + sign(lastDelta) + ' last)</span>') +
          ' <span class="muted small">first ' + fmtV(first) + ' &rarr; change <span class="' + cls(delta) + '">' + sign(delta) + '</span></span>' +
        '</div>' +
      '</div>' +
      sparkline(vals, '#7cc4ff') +
      '<div class="muted small" style="margin:6px 0 12px">' + hist.length + ' snapshot' + (hist.length === 1 ? '' : 's') + ' stored for this player. Every lookup / Refresh stores a new snapshot (the latest ' + 120 + ' are kept).</div>' +
      (snapRows ? '<h4>Snapshots</h4><div class="table-wrap"><table class="lb"><thead><tr><th>Time</th><th>Kills</th><th>Wins</th><th>Headshots</th><th>Coins</th><th>K/D</th></tr></thead><tbody>' + snapRows + '</tbody></table></div>' : '<div class="empty">No snapshots saved yet for this player.</div>') +
      '<h4 style="margin-top:16px">Every Quakecraft stat over time</h4>' +
      '<div class="table-wrap quake-stat-table"><table class="lb"><thead><tr><th>Stat</th><th>First snapshot</th><th>Latest</th><th>Change</th><th>Last change</th></tr></thead><tbody>' + statRows + '</tbody></table></div>';
  }

  function quakePlayerCard(p) {
    const mode = state.displayMode;
    const av = mode === 'names' ? avatarHtml(p.uuid, 'sm', false, 64) : '<div class="avatar sm demo">' + (mode === 'tags' ? '🆔' : '🕶️') + '</div>';
    const nm = mode === 'names' ? esc(p.name || '?')
      : (mode === 'tags' ? '<span class="owner-tag">' + esc(tagFor(p.uuid)) + '</span>' : obfBlocks(8));
    return '<a class="player-card" href="#/quake/' + encodeURIComponent(p.uuid || p.name || '') + '">' + av +
      '<div class="pc-body"><div class="pc-name">' + nm + '</div>' +
      '<div class="pc-meta">' + (p.ts ? 'last snapshot ' + timeAgo(p.ts) + ' ago' : 'tracked Quakecraft player') + '</div></div></a>';
  }

  function quakeKeyBoxHtml() {
    const info = state.info || {};
    const staticMode = !!info.static || !!window.PITTOOL_STATIC;
    if (staticMode) {
      return '<div class="card" style="margin-bottom:14px">' +
        '<h3>🔑 Optional: Hypixel API key for the FULL raw stats.Quake fields</h3>' +
        '<p class="muted small">Quakecraft already works <b>without a key</b> via <a href="https://crafty.gg/hypixel/quakecraft" target="_blank" rel="noopener">Crafty.gg</a> (solo/teams wins, kills, deaths, headshots, killstreaks, K/D, kills/shot, coins, godlikes, dash cooldown, trigger seconds, highest killstreak + leaderboards). Add a free key from <a href="https://developer.hypixel.net/" target="_blank" rel="noopener">developer.hypixel.net</a> to also see every raw Hypixel field (shots fired, distance, tournament, map votes, cosmetics, settings, weekly/monthly kills). It is stored <b>only in this browser</b> (<code>pt_hypixel_key</code>) and sent only to <code>api.hypixel.net</code>; clear it any time in <a href="#/settings">Settings</a>.</p>' +
        '<form id="quakeKeyForm" class="inline-form" autocomplete="off">' +
          '<input id="quakeKeyInput" type="password" placeholder="Paste your Hypixel API key (optional)" value="' + esc(browserHypixelKey()) + '" data-help="Optional free Hypixel API key. On the static GitHub Pages version it stays in this browser and is sent only to api.hypixel.net. Without it, Quakecraft uses keyless Crafty.gg data.">' +
          '<button class="btn" type="submit" data-help="Save the optional key in this browser and reload this player with the full raw stats.Quake fields.">Save key &amp; load full stats</button>' +
        '</form><div id="quakeKeyMsg"></div>' +
      '</div>';
    }
    if (info.serverless) {
      return '<div class="card" style="margin-bottom:14px"><h3>🔑 Optional: Hypixel API key for the FULL raw stats.Quake fields</h3>' +
        '<p class="muted small">Quakecraft works keylessly through Crafty.gg. For the complete raw Hypixel <code>stats.Quake</code> object (shots fired, distance, tournament, map votes, cosmetics, settings, weekly/monthly kills), set the <code>HYPIXEL_API_KEY</code> Worker secret with <code>wrangler secret put HYPIXEL_API_KEY</code>.</p></div>';
    }
    return '<div class="card" style="margin-bottom:14px"><h3>🔑 Optional: Hypixel API key for the FULL raw stats.Quake fields</h3>' +
      '<p class="muted small">Quakecraft works keylessly through Crafty.gg. For the complete raw Hypixel <code>stats.Quake</code> object, add a free key from <a href="https://developer.hypixel.net/" target="_blank" rel="noopener">developer.hypixel.net</a> in Settings. (Pit data also works keylessly from PitPanda.)</p>' +
      '<p><a class="btn" href="#/settings" data-help="Open Settings to save an optional Hypixel API key for the full raw Hypixel stats.">Open Settings</a></p></div>';
  }

  function wireQuakeKeyForm(app, ident) {
    const form = $('#quakeKeyForm');
    if (!form) return;
    form.onsubmit = (e) => {
      e.preventDefault();
      const val = ($('#quakeKeyInput') && $('#quakeKeyInput').value || '').trim();
      if (!val) { const m = $('#quakeKeyMsg'); if (m) m.innerHTML = '<div class="error">Paste a Hypixel API key first.</div>'; return; }
      saveBrowserHypixelKey(val);
      renderQuake(app, ident);
    };
  }

  function downloadQuakeJson(p, history) {
    const payload = { player: p, history: history || [] };
    const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = (p.name || 'player') + '-quakecraft.json';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  }

  async function loadQuakeLeaderboard(el) {
    if (!el) return;
    const board = QUAKE_BOARDS.some((b) => b.id === state.quakeBoard) ? state.quakeBoard : 'quake.kills';
    const page = Math.max(1, Number(state.quakeBoardPage) || 1);
    el.innerHTML = '<div class="spinner">Loading Quakecraft leaderboard…</div>';
    let res;
    try { res = await api('/api/quake/leaderboard?board=' + encodeURIComponent(board) + '&page=' + page); }
    catch (e) { res = { success: false, error: String(e) }; }
    if (!res.success) {
      el.innerHTML = '<div class="error">' + esc(res.error || 'Could not load the Quakecraft leaderboard.') + '</div>';
      return;
    }
    const players = res.players || [];
    const total = Number(res.total || 0);
    const maxPage = total ? Math.ceil(total / 50) : page;
    const options = QUAKE_BOARDS.map((b) => '<option value="' + esc(b.id) + '"' + (b.id === board ? ' selected' : '') + '>' + esc(b.label) + '</option>').join('');
    const rows = players.map((p) => {
      const nm = state.displayMode === 'names' ? esc(p.name)
        : (state.displayMode === 'tags' ? '<span class="owner-tag">' + esc(tagFor(p.uuid)) + '</span>' : obfBlocks(6));
      return '<tr>' +
        '<td><b>#' + fmtInt(p.position) + '</b></td>' +
        '<td><a href="#/quake/' + encodeURIComponent(p.uuid || p.name) + '" data-help="Open ' + esc(p.name) + '\'s Quakecraft stats and tracking.">' + nm + '</a>' + (p.rank ? ' <span class="muted small">' + esc(p.rank) + '</span>' : '') + '</td>' +
        '<td><b>' + fmtInt(p.value) + '</b></td>' +
        '<td>' + esc(p.guild || '') + '</td>' +
        '<td>' + (p.networkLevel != null ? fmtNum(p.networkLevel) : '') + '</td>' +
      '</tr>';
    }).join('');
    el.innerHTML =
      '<div class="quake-lb-controls">' +
        '<label class="muted small">Board: <select id="quakeBoardSelect" data-help="Choose which Quakecraft leaderboard to view (8 boards from Crafty.gg: Kills, Wins, Headshots, Killstreaks, Highest Killstreak, Godlikes, Coins, Deaths).">' + options + '</select></label>' +
        '<span class="muted small">Page ' + fmtInt(page) + (total ? ' of ' + fmtInt(maxPage) : '') + ' · ' + fmtInt(total) + ' ranked players</span>' +
        '<span class="quake-lb-btns">' +
          '<button class="btn ghost sm" id="quakeBoardPrev"' + (page <= 1 ? ' disabled' : '') + ' data-help="Load the previous page of this Quakecraft leaderboard.">← Prev</button>' +
          '<button class="btn ghost sm" id="quakeBoardNext"' + (page >= maxPage ? ' disabled' : '') + ' data-help="Load the next page of this Quakecraft leaderboard.">Next →</button>' +
        '</span>' +
      '</div>' +
      (rows ? '<div class="table-wrap"><table class="lb quake-lb-table"><thead><tr><th>#</th><th>Player</th><th>' + esc(res.boardLabel || 'Value') + '</th><th>Guild</th><th>Network level</th></tr></thead><tbody>' + rows + '</tbody></table></div>'
            : '<div class="empty">No players returned for this board page.</div>') +
      '<div class="muted small" style="margin-top:8px">Source: <a href="https://crafty.gg/hypixel/quakecraft" target="_blank" rel="noopener">Crafty.gg</a> Quakecraft leaderboards (keyless) · 50 players per page · click a player to open their stats + tracking.</div>';
    const sel = $('#quakeBoardSelect');
    if (sel) sel.onchange = () => { state.quakeBoard = sel.value; state.quakeBoardPage = 1; loadQuakeLeaderboard(el); };
    const prev = $('#quakeBoardPrev');
    if (prev) prev.onclick = () => { state.quakeBoardPage = Math.max(1, page - 1); loadQuakeLeaderboard(el); };
    const next = $('#quakeBoardNext');
    if (next) next.onclick = () => { state.quakeBoardPage = Math.min(maxPage, page + 1); loadQuakeLeaderboard(el); };
  }

  async function renderQuake(app, ident, query) {
    ident = String(ident || '').trim();
    if (!state.info) { try { state.info = await api('/api/info'); } catch (e) { /* ignore */ } }
    if (!ident) {
      const qb = query && query.get('board');
      if (qb && QUAKE_BOARDS.some((b) => b.id === qb)) state.quakeBoard = qb;
      if (!QUAKE_BOARDS.some((b) => b.id === state.quakeBoard)) state.quakeBoard = 'quake.kills';
      app.innerHTML =
        '<section class="hero quake-hero">' +
          '<h1>🔫 <span>Quakecraft</span> tracker</h1>' +
          '<p>Quakecraft is a Hypixel minigame. Look up any player to see their Quakecraft stats — <b>keyless via Crafty.gg</b> (solo/teams wins, kills, deaths, headshots, killstreaks, K/D, kills/shot, coins, godlikes, dash cooldown, trigger seconds, highest killstreak) plus 8 Quakecraft leaderboards and global rankings. Add an optional Hypixel API key for the <b>full raw <code>stats.Quake</code></b> object (shots fired, distance, tournament, map votes, cosmetics, settings, weekly/monthly kills). Every lookup is tracked over time with snapshots.</p>' +
          '<form id="quakeForm" class="hero-search" autocomplete="off">' +
            '<input id="quakeInput" type="text" placeholder="Enter a Minecraft username or UUID." aria-label="Minecraft username or UUID" data-help="Type the player whose Quakecraft stats you want to see and track.">' +
            '<button class="btn" type="submit" data-help="Look up this player\'s Quakecraft stats (Crafty.gg keyless, or full Hypixel stats.Quake when a key is set) and save a tracking snapshot.">Search Quakecraft</button>' +
          '</form>' +
        '</section>' +
        '<div id="quakeLanding"><div class="spinner">Loading tracked players.</div></div>';
      $('#quakeForm').onsubmit = (e) => {
        e.preventDefault();
        const q = $('#quakeInput').value.trim();
        if (q) { setGame('quake'); location.hash = '#/quake/' + encodeURIComponent(q); }
      };
      let res = { success: false };
      try { res = await api('/api/quake'); } catch (e) { res = { success: false }; }
      const recent = (res && res.recent) || [];
      const localRecent = quakeRecentList();
      const watch = quakeWatchList();
      let html = '';
      if (state.info && state.info.demo) {
        html += '<div class="notice">Demo mode is on - try the Quakecraft demo players: ' +
          ['PitPandaFan', 'DemoKnight', 'MysticCollector'].map((n) => '<a href="#/quake/' + encodeURIComponent(n) + '">' + n + '</a>').join(' · ') +
          '.</div>';
      }
      if (!state.info || (!state.info.hasKey && !state.info.demo && !(state.info.quake && state.info.quake.hasKey))) {
        html += quakeKeyBoxHtml();
      }
      html += '<div class="section-head"><h2>🏆 Quakecraft leaderboards</h2><span class="muted small">8 boards from Crafty.gg (keyless) — click a player to open their stats + tracking.</span></div>' +
        '<div class="card" style="margin-bottom:16px"><div id="quakeLeaderboard"><div class="spinner">Loading Quakecraft leaderboard…</div></div></div>';
      if (watch.length) {
        html += '<div class="section-head"><h2>⭐ Tracked Quakecraft players</h2><span class="muted small">Saved in this browser (pt_quake_watch) - click to open, or remove below.</span></div>' +
          '<div class="player-grid">' + watch.map((p) => quakePlayerCard(p) + '').join('') + '</div>' +
          '<div class="tool-actions" style="margin:6px 0 14px">' + watch.map((p) => '<button class="btn ghost sm quake-unwatch" data-uuid="' + esc(p.uuid) + '" data-help="Remove ' + esc(p.name || 'this player') + ' from your Quakecraft tracked players list.">Remove ' + esc(p.name || p.uuid) + '</button>').join('') + '</div>';
      }
      const rec = (recent.length ? recent : localRecent);
      if (rec.length) {
        html += '<div class="section-head"><h2>🕘 Recent Quakecraft lookups</h2><span class="muted small">Each lookup stores a snapshot so you can see gains over time.</span></div>' +
          '<div class="player-grid">' + rec.map(quakePlayerCard).join('') + '</div>';
      }
      html += '<div class="card" style="margin-top:16px">' +
        '<h3>📖 How Quakecraft tracking works</h3>' +
        '<ul class="source-list">' +
          '<li><b>Keyless (Crafty.gg):</b> player search and Quakecraft stats come from <a href="https://crafty.gg/hypixel/quakecraft" target="_blank" rel="noopener">Crafty.gg</a>\'s public API — the same data their Quakecraft site shows (solo/teams wins, kills, deaths, headshots, killstreaks, K/D, kills/shot, coins, godlikes, dash cooldown, trigger seconds, highest killstreak), plus their 8 leaderboards and your global positions on each board.</li>' +
          '<li><b>Optional Hypixel key:</b> adds the complete raw <code>stats.Quake</code> object — shots fired, distance travelled, solo tournament, map votes, cosmetics &amp; settings, messages, weekly/monthly kills. Set it in Settings (local/Render), as the <code>HYPIXEL_API_KEY</code> Worker secret, or paste a browser-only key on the static GitHub Pages version.</li>' +
          '<li><b>Tracking:</b> every lookup (and every press of Refresh) stores a snapshot of all numeric Quakecraft stats. The tracking card shows first vs latest, change since first, last change, a chart for any chosen stat, and a table of every stat over time.</li>' +
          '<li><b>Where snapshots live:</b> local server / Render = SQLite (<code>quake_snapshots</code>); Cloudflare Worker = D1 (<code>quake_snapshots</code>); static GitHub Pages = this browser\'s localStorage (<code>pt_quake_snaps</code>).</li>' +
        '</ul>' +
      '</div>';
      const el = $('#quakeLanding');
      if (el) el.innerHTML = html;
      wireQuakeKeyForm(app, '');
      loadQuakeLeaderboard($('#quakeLeaderboard'));
      $$('.quake-unwatch').forEach((btn) => {
        btn.onclick = () => {
          const list = quakeWatchList().filter((x) => x.uuid !== btn.dataset.uuid);
          prefSet('pt_quake_watch', JSON.stringify(list));
          renderQuake(app, '');
        };
      });
      return;
    }
    const wantRefresh = !!state.refreshNext;
    state.refreshNext = false;
    app.innerHTML = '<div class="spinner">Loading Quakecraft stats for ' + esc(ident) + '.</div>';
    let res;
    try {
      res = await api('/api/quake/' + encodeURIComponent(ident) + (wantRefresh ? '?refresh=1' : ''));
    } catch (err) {
      res = { success: false, error: 'Could not reach the server: ' + err };
    }
    if (!res.success) {
      app.innerHTML =
        '<div class="card narrow">' +
          '<h2>Couldn\'t load Quakecraft stats for ' + esc(ident) + '</h2>' +
          '<div class="error">' + esc(res.error || 'Unknown error') + '</div>' +
          (res.needsKey ? quakeKeyBoxHtml() : '') +
          '<div class="tool-actions" style="margin-top:12px">' +
            '<button class="btn" id="quakeRetry" data-help="Try loading this player\'s Quakecraft stats again.">Retry</button>' +
            '<a class="btn ghost" href="#/quake" data-help="Back to the Quakecraft tracker home.">Quakecraft home</a>' +
            '<a class="btn ghost" href="#/players/' + encodeURIComponent(ident) + '" data-help="Open this player\'s Pit profile instead.">Pit profile</a>' +
          '</div>' +
        '</div>';
      if (res.needsKey) wireQuakeKeyForm(app, ident);
      const retry = $('#quakeRetry');
      if (retry) retry.onclick = () => renderQuake(app, ident);
      return;
    }
    state.quake = res.data;
    state.quakeHistory = res.history || [];
    recordQuakeRecent(res.data);
    renderQuakeView(app, res.data, state.quakeHistory);
  }

  function renderQuakeView(app, p, history) {
    const raw = p.stats || {};
    const d = quakeDerived(raw);
    const gmode = state.displayMode;
    const nameHtml = gmode === 'names' ? esc(p.formattedName || p.name)
      : (gmode === 'tags' ? '<span class="owner-tag">' + esc(tagFor(p.uuid)) + '</span>' : obfBlocks(8));
    const avatarBlock = gmode === 'names' ? avatarHtml(p.uuid, 'lg', p.isDemo, 96)
      : '<div class="avatar lg demo">' + (gmode === 'tags' ? '🆔' : '🕶️') + '</div>';
    const watched = isQuakeWatched(p.uuid);
    const hist = quakeHistoryStats(history);
    const firstTs = history && history.length ? history[0].ts : null;
    const lastTs = history && history.length ? history[history.length - 1].ts : null;
    const modeCard = (title, suffix, extra) => quakeModeCard(title, raw, suffix, extra);
    const rankings = p.rankings || [];
    const boardLabel = (id, stat) => (QUAKE_BOARDS.find((b) => b.id === id) || {}).label || quakeLabel(stat);
    const rankCard = rankings.length ? '<div class="card"><h3>🌍 Global Quakecraft rankings</h3>' +
      rankings.map((r) => '<div class="kv"><span>' + esc(boardLabel(r.id, r.stat)) + '</span><b>#' + fmtInt(r.position) + ' <span class="muted small">of ' + fmtInt(r.out_of) + '</span></b></div>' +
        '<div class="muted small" style="margin:-4px 0 6px">' + fmtInt(r.value) + (r.ahead != null ? ' · ' + fmtInt(Math.max(0, Number(r.ahead) - Number(r.value))) + ' behind the player ahead' : '') + '</div>').join('') +
      '<div class="muted small">Global positions on Crafty.gg\'s Quakecraft boards.</div></div>' : '';
    const sourceNotice = p.source === 'crafty'
      ? '<div class="notice">🔓 <b>Keyless data from <a href="https://crafty.gg/hypixel/quakecraft" target="_blank" rel="noopener">Crafty.gg</a></b> — solo/teams wins, kills, deaths, headshots, killstreaks, K/D, kills/shot, coins, godlikes, dash cooldown, trigger seconds, highest killstreak, plus global board positions. Add an optional Hypixel API key in <a href="#/settings">Settings</a> for the full raw <code>stats.Quake</code> fields (shots fired, distance, tournament, map votes, cosmetics, settings, weekly/monthly kills).' + (p.warning ? ' <span class="bad">' + esc(p.warning) + '</span>' : '') + '</div>'
      : (p.warning ? '<div class="notice">' + esc(p.warning) + '</div>' : '');
    app.innerHTML =
      '<div class="layout">' +
        '<aside class="side">' +
          '<div class="card profile-card">' +
            '<div class="profile-top">' +
              avatarBlock +
              '<div>' +
                '<div class="pname">' + nameHtml + '</div>' +
                '<div class="pmeta">🔫 Quakecraft' + (p.rank ? ' · ' + esc(String(p.rank).replace(/_/g, ' ')) : '') + '</div>' +
                '<div class="pmeta gold">🪙 ' + fmtInt(d.coins) + ' coins</div>' +
                '<div class="pmeta">🏆 ' + fmtInt(d.total.wins) + ' wins · ' + fmtInt(d.total.kills) + ' kills</div>' +
              '</div>' +
            '</div>' +
            '<div class="btn-row">' +
              '<button class="btn ghost sm" id="quakeRefresh" data-help="Fetch fresh Quakecraft stats from Hypixel and store a new tracking snapshot.">↻ Refresh</button>' +
              '<button class="btn ghost sm" id="quakeWatch" data-help="Add or remove this player from your tracked Quakecraft players list (saved in this browser).">' + (watched ? '★ Tracked' : '☆ Track') + '</button>' +
              '<button class="btn ghost sm" id="quakeExport" data-help="Download this player\'s Quakecraft stats and snapshot history as a JSON file.">⬇ JSON</button>' +
              '<a class="btn ghost sm" href="#/players/' + encodeURIComponent(p.uuid) + '" data-help="Open this player\'s Pit profile (PitPanda stats, items, sessions).">🐼 Pit profile</a>' +
            '</div>' +
            '<div class="muted small" style="margin-top:10px">Updated ' + timeAgo(p.updatedAt) + ' ago' + (p.isDemo ? ' · demo data' : '') + '</div>' +
          '</div>' +
          '<div class="card">' +
            '<h3>Status &amp; source</h3>' +
            '<div class="status-line"><span class="dot ' + (p.online ? 'on' : 'off') + '"></span>' + (p.online ? 'Online' + (p.gameType ? ' · ' + esc(p.gameType) : '') : 'Offline') + '</div>' +
            '<div class="kv"><span>Last on Hypixel</span><b>' + ((p.lastLogout || p.lastLogin) ? timeAgo(p.lastLogout || p.lastLogin) + ' ago' : '-') + '</b></div>' +
            '<div class="kv"><span>Most recent game</span><b>' + esc(p.mostRecentGameType || '-') + '</b></div>' +
            '<div class="kv"><span>Network level</span><b>' + (p.networkLevel != null ? fmtNum(p.networkLevel) : fmtInt(p.networkExp || 0)) + '</b></div>' +
            '<div class="kv"><span>Achievement points</span><b>' + fmtInt(p.achievementPoints || 0) + '</b></div>' +
            '<div class="kv"><span>Karma</span><b>' + fmtInt(p.karma || 0) + '</b></div>' +
            '<div class="kv"><span>Source</span><b>' + (p.source === 'hypixel-browser' ? 'Hypixel API (browser key)' : p.source === 'demo' ? 'Demo data' : p.source === 'crafty' ? 'Crafty.gg (keyless)' : 'Hypixel API') + '</b></div>' +
            (p.craftyUrl ? '<div class="kv"><span>Crafty.gg page</span><b><a href="' + esc(p.craftyUrl) + '" target="_blank" rel="noopener" data-help="Open this player\'s Quakecraft page on Crafty.gg in a new tab (source of the keyless data).">Open ↗</a></b></div>' : '') +
            '<div class="kv"><span>Snapshots stored</span><b>' + hist.length + '</b></div>' +
            (firstTs ? '<div class="kv"><span>Tracking since</span><b>' + esc(new Date(Number(firstTs)).toLocaleDateString()) + '</b></div>' : '') +
            (lastTs ? '<div class="kv"><span>Latest snapshot</span><b>' + timeAgo(lastTs) + ' ago</b></div>' : '') +
          '</div>' +
          rankCard +
          '<div class="card">' +
            '<h3>Snapshot source</h3>' +
            '<div class="muted small">' + (p.isDemo ? 'Demo mode seeds 4 snapshots per demo player so the tracking tables are populated.' : 'Every lookup and Refresh stores one snapshot of all numeric Quakecraft stats (latest 120 kept). Re-open this page after playing to see the gains.') + '</div>' +
          '</div>' +
        '</aside>' +
        '<main class="main">' +
          sourceNotice +
          (p.hasPlayed === false ? '<div class="notice">This player has no <code>stats.Quake</code> data - they have not played Quakecraft yet. All values below are zeros.</div>' : '') +
          '<div class="stat-strip">' +
            miniStat('Overall Wins', fmtInt(d.total.wins)) +
            miniStat('Overall Kills', fmtInt(d.total.kills)) +
            miniStat('Overall K/D', d.kd.toFixed(2)) +
            miniStat('Headshots', fmtInt(d.total.headshots)) +
            miniStat('Headshot %', d.headshotPct.toFixed(1) + '%') +
            miniStat('Accuracy', d.accuracy === null ? '—' : d.accuracy.toFixed(1) + '%') +
            miniStat('Highest Killstreak', fmtInt(d.highestKillstreak)) +
            miniStat('Coins', fmtInt(d.coins)) +
          '</div>' +
          '<div class="quake-modes">' +
            modeCard('Solo', '', [['Solo Deathmatch Kills', 'kills_dm']]) +
            modeCard('Teams', '_teams', [['Teams Deathmatch Kills', 'kills_dm_teams']]) +
            (d.hasTourney ? modeCard('Solo Tournament', '_solo_tourney', []) : '') +
          '</div>' +
          '<div class="card">' +
            '<h3>🧮 Derived stats</h3>' +
            quakeDerivedHtml(raw) +
          '</div>' +
          '<div class="card">' +
            '<h3>📈 Stat tracking — every Quakecraft stat</h3>' +
            quakeTrackingHtml(history, raw) +
          '</div>' +
          '<div class="card">' +
            '<h3>📊 ALL Quakecraft stats <span class="muted small">(' + (p.partial || p.source === 'crafty' ? 'Crafty.gg keyless fields mapped to stats.Quake names' : 'raw stats.Quake') + ')</span></h3>' +
            quakeAllStatsHtml(raw, !!(p.partial || p.source === 'crafty')) +
          '</div>' +
        '</main>' +
      '</div>';

    const refresh = $('#quakeRefresh');
    if (refresh) refresh.onclick = () => { state.refreshNext = true; renderQuake(app, p.uuid || p.name); };
    const watch = $('#quakeWatch');
    if (watch) watch.onclick = () => {
      const nowWatched = toggleQuakeWatch(p);
      watch.textContent = nowWatched ? '★ Tracked' : '☆ Track';
    };
    const exp = $('#quakeExport');
    if (exp) exp.onclick = () => downloadQuakeJson(p, history);
    const sel = $('#quakeStatSelect');
    if (sel) sel.onchange = () => {
      state.quakeStat = sel.value;
      renderQuakeView(app, p, history);
    };
  }

  /* ---------------- Generic Hypixel game tracker (all Crafty.gg games) ---------------- */

  const GAME_STAT_LABELS = {
    wins: 'Wins', kills: 'Kills', deaths: 'Deaths', kd: 'K/D', wlr: 'W/L Ratio', fkdr: 'FKDR', bblr: 'BBLR',
    games: 'Games', losses: 'Losses', final_kills: 'Final Kills', final_deaths: 'Final Deaths', final_assists: 'Final Assists',
    beds_broken: 'Beds Broken', beds_lost: 'Beds Lost', winstreak: 'Winstreak', best_winstreak: 'Best Winstreak',
    current_winstreak: 'Current Winstreak', level: 'Level', star: 'Star', score: 'Score', coins: 'Coins', tokens: 'Tokens',
    heads: 'Heads', souls: 'Souls', opals: 'Opals', experience: 'Experience', assists: 'Assists', playtime: 'Playtime',
    damage: 'Damage', healing: 'Healing', damage_prevented: 'Damage Prevented', headshots: 'Headshots', round_wins: 'Round Wins',
    bow_kills: 'Bow Kills', knife_kills: 'Knife Kills', thrown_knife_kills: 'Thrown Knife Kills', trap_kills: 'Trap Kills',
    murderer_wins: 'Murderer Wins', detective_wins: 'Detective Wins', hero_wins: 'Hero Wins', kills_as_murderer: 'Kills as Murderer',
    gold_picked_up: 'Gold Picked Up', win_rate: 'Win Rate', wins_ctf: 'CTF Wins', wins_domination: 'Domination Wins',
    wins_team_deathmatch: 'Team Deathmatch Wins', flags_captured: 'Flags Captured', flags_returned: 'Flags Returned',
    repaired: 'Repaired', wither_damage: 'Wither Damage', defender_kills: 'Defender Kills', mythic_favor: 'Mythic Favor',
    heads_eaten: 'Heads Eaten', gold_trophies: 'Gold Trophies', silver_trophies: 'Silver Trophies', bronze_trophies: 'Bronze Trophies',
    laps: 'Laps', human_wins: 'Human Wins', vampire_wins: 'Vampire Wins', vampire_kills: 'Vampire Kills', human_kills: 'Human Kills',
    zombie_kills: 'Zombie Kills', kills_solo: 'Solo Kills', wins_solo: 'Solo Wins', wins_team: 'Team Wins',
    arrows_hit: 'Arrows Hit', arrows_shot: 'Arrows Shot', bow_accuracy: 'Bow Accuracy', melee_hits: 'Melee Hits',
    melee_swings: 'Melee Swings', melee_accuracy: 'Melee Accuracy', blocks_placed: 'Blocks Placed', eggs_thrown: 'Eggs Thrown',
    challenge_wins: 'Challenge Wins', ranked_wins: 'Ranked Wins', mega_wins: 'Mega Wins', mini_wins: 'Mini Wins',
    solo_normal_wins: 'Solo Normal Wins', solo_insane_wins: 'Solo Insane Wins', team_normal_wins: 'Team Normal Wins',
    team_insane_wins: 'Team Insane Wins', correct_guesses: 'Correct Guesses', super_votes: 'Super Votes', votes: 'Votes',
    network_level: 'Network Level', karma: 'Karma', achievement_points: 'Achievement Points', quests_completed: 'Quests Completed',
    ranks_gifted: 'Ranks Gifted', reward_streak: 'Reward Streak', best_reward_streak: 'Best Reward Streak',
    rewards_claimed: 'Rewards Claimed', daily_rewards_claimed: 'Daily Rewards Claimed', challenges_completed: 'Challenges Completed',
    tournament_tributes: 'Tournament Tributes', gifts_sent: 'Gifts Sent', gifts_received: 'Gifts Received',
    playtime_seconds: 'Playtime (seconds)', xp: 'XP', renown: 'Renown', prestige: 'Prestige', bounty: 'Bounty', joins: 'Joins',
    gold_earned: 'Gold Earned', max_streak: 'Max Streak', contracts_completed: 'Contracts Completed', damage_dealt: 'Damage Dealt',
    damage_received: 'Damage Received', sword_hits: 'Sword Hits', arrows_fired: 'Arrows Fired', blocks_broken: 'Blocks Broken',
    zombies_kills: 'Zombies Kills', best_round: 'Best Round', downs: 'Downs', revives: 'Revives', doors_opened: 'Doors Opened',
    windows_repaired: 'Windows Repaired', zombies_killed: 'Zombies Killed', playtime_minutes: 'Playtime (minutes)'
  };
  const GAME_HEADLINE_PRIORITY = [
    'network_level', 'star', 'level', 'prestige', 'score', 'wins', 'kills', 'deaths', 'kd', 'wlr', 'fkdr', 'bblr',
    'final_kills', 'beds_broken', 'winstreak', 'coins', 'games', 'heads', 'souls', 'opals', 'tokens', 'godlikes',
    'highest_killstreak', 'karma', 'achievement_points', 'quests_completed', 'gold_trophies', 'playtime', 'xp', 'renown'
  ];

  function gamePretty(s) {
    return String(s || '').replace(/_/g, ' ').replace(/-/g, ' ').trim().replace(/\b\w/g, (c) => c.toUpperCase());
  }
  function gameStatLabel(path) {
    const parts = String(path || '').split('.').filter(Boolean);
    if (!parts.length) return '';
    if (parts[0] === 'modes' && parts.length >= 3) return gamePretty(parts[1]) + ' · ' + gameStatLabel(parts.slice(2).join('.'));
    if (parts[0] === 'counters' && parts.length >= 2) return gameStatLabel(parts.slice(1).join('.'));
    const last = parts[parts.length - 1];
    if (GAME_STAT_LABELS[last]) {
      const pre = parts.length > 1 ? parts.slice(0, -1).map((p) => GAME_STAT_LABELS[p] || gamePretty(p)).join(' · ') + ' · ' : '';
      return pre + GAME_STAT_LABELS[last];
    }
    return parts.map((p) => GAME_STAT_LABELS[p] || gamePretty(p)).join(' · ');
  }
  function gameFmtValue(key, v) {
    if (v === null || v === undefined) return '—';
    if (typeof v === 'boolean') return v ? 'Yes' : 'No';
    if (typeof v === 'object') return JSON.stringify(v);
    if (typeof v === 'number') {
      const k = String(key || '').split('.').pop();
      if (/^(kd|wlr|fkdr|bblr|win_rate|accuracy|bow_accuracy|melee_accuracy|kills_per_shot|headshots_per_kill)$/.test(k)) return fmtNum(v);
      return Number.isInteger(v) ? fmtInt(v) : fmtNum(v);
    }
    const s = String(v);
    return s === '' ? '—' : s;
  }
  function gameFlattenStats(obj, prefix, out, depth) {
    out = out || {}; prefix = prefix || ''; depth = depth || 0;
    if (depth > 7) return out;
    if (Array.isArray(obj)) {
      for (let i = 0; i < obj.length; i++) {
        const item = obj[i];
        if (typeof item === 'number' && isFinite(item)) out[prefix ? prefix + '.' + i : String(i)] = item;
        else if (item && typeof item === 'object') gameFlattenStats(item, prefix ? prefix + '.' + i : String(i), out, depth + 1);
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
              gameFlattenStats(inner, key + '.' + ident, out, depth + 1);
            }
          });
        } else {
          v.forEach((item, i) => { if (typeof item === 'number' && isFinite(item)) out[key + '.' + i] = item; });
        }
      } else if (typeof v === 'object') gameFlattenStats(v, key, out, depth + 1);
    });
    return out;
  }
  function gameScalarEntries(obj) {
    const out = [];
    if (!obj || typeof obj !== 'object' || Array.isArray(obj)) return out;
    Object.keys(obj).forEach((k) => {
      const v = obj[k];
      if (v === null || v === undefined) return;
      if (typeof v === 'number' || typeof v === 'string' || typeof v === 'boolean') out.push([k, v]);
      else if (k === 'prefix' && v && typeof v === 'object' && Array.isArray(v.runs)) out.push([k, v.runs.map((r) => (r && r.text) || '').join('')]);
    });
    return out;
  }
  function gameScalarGrid(obj, skip) {
    const skipSet = {};
    (skip || []).forEach((k) => { skipSet[k] = 1; });
    const rows = gameScalarEntries(obj).filter(([k]) => !skipSet[k]);
    if (!rows.length) return '';
    return '<div class="stat-grid">' + rows.map(([k, v]) =>
      '<div class="stat-cell"><span class="sc-label">' + esc(gameStatLabel(k)) + '</span><span class="sc-value">' + esc(gameFmtValue(k, v)) + '</span></div>').join('') + '</div>';
  }
  function gameCountersHtml(counters) {
    if (!Array.isArray(counters) || !counters.length) return '';
    const rows = counters.filter((c) => c && c.id !== undefined && c.id !== null);
    if (!rows.length) return '';
    return '<div class="stat-grid" style="margin-top:8px">' + rows.map((c) =>
      '<div class="stat-cell"><span class="sc-label">' + esc(gameStatLabel(String(c.id))) + '</span><span class="sc-value">' + esc(gameFmtValue(c.id, c.value)) + '</span></div>').join('') + '</div>';
  }
  function gameModesHtml(stats) {
    const modes = Array.isArray(stats && stats.modes) ? stats.modes : [];
    if (!modes.length) return '';
    const cards = modes.map((m) => {
      if (!m || typeof m !== 'object') return '';
      const id = m.id !== undefined && m.id !== null ? String(m.id) : 'mode';
      const grid = gameScalarGrid(m, ['id', 'counters']);
      const counters = gameCountersHtml(m.counters);
      const nested = gameNestedHtml(m, ['id', 'counters'], 1);
      if (!grid && !counters && !nested) return '';
      return '<div class="card"><h3>' + esc(gamePretty(id)) + '</h3>' + grid + counters + nested + '</div>';
    }).filter(Boolean).join('');
    return cards ? '<div class="quake-modes">' + cards + '</div>' : '';
  }
  function gameNestedHtml(obj, skip, depth) {
    if (!obj || typeof obj !== 'object' || depth > 3) return '';
    const skipSet = {};
    (skip || []).forEach((k) => { skipSet[k] = 1; });
    const parts = [];
    Object.keys(obj).forEach((k) => {
      if (skipSet[k]) return;
      const v = obj[k];
      if (!v || typeof v !== 'object') return;
      if (Array.isArray(v)) {
        if (!v.length) return;
        if (v.every((x) => x && typeof x === 'object' && !Array.isArray(x))) {
          if (v.every((x) => x.id !== undefined && Object.keys(x).every((kk) => kk === 'id' || kk === 'value'))) {
            parts.push('<div class="game-subsection"><h4>' + esc(gameStatLabel(k)) + '</h4>' + gameCountersHtml(v) + '</div>');
          } else {
            const items = v.map((item, i) => {
              const title = item.id !== undefined && item.id !== null ? gamePretty(item.id) : ('#' + (i + 1));
              const grid = gameScalarGrid(item, ['id']);
              const inner = gameNestedHtml(item, ['id'], depth + 1);
              if (!grid && !inner) return '';
              return '<div class="card game-subcard"><h4>' + esc(title) + '</h4>' + grid + inner + '</div>';
            }).filter(Boolean).join('');
            if (items) parts.push('<div class="game-subsection"><h3>' + esc(gameStatLabel(k)) + '</h3><div class="quake-modes">' + items + '</div></div>');
          }
        } else if (v.every((x) => typeof x === 'string')) {
          parts.push('<div class="game-subsection"><h4>' + esc(gameStatLabel(k)) + '</h4><div class="chips">' + v.map((x) => '<span class="chip">' + esc(x) + '</span>').join('') + '</div></div>');
        }
      } else {
        const grid = gameScalarGrid(v, []);
        const inner = gameNestedHtml(v, [], depth + 1);
        if (grid || inner) parts.push('<div class="card game-subcard"><h3>' + esc(gameStatLabel(k)) + '</h3>' + grid + inner + '</div>');
      }
    });
    return parts.join('');
  }
  function gameAllStatsHtml(stats, p) {
    const top = gameScalarGrid(stats, ['modes']);
    const modes = gameModesHtml(stats);
    const nested = gameNestedHtml(stats, ['modes'], 0);
    let html = '';
    if (top) html += '<div class="stat-group"><h4>Overview</h4>' + top + '</div>';
    if (modes) html += '<div class="stat-group"><h4>Modes</h4>' + modes + '</div>';
    if (nested) html += '<div class="stat-group"><h4>Sections</h4>' + nested + '</div>';
    if (!html) html = '<div class="empty">No stats returned for this game yet.</div>';
    if (p && p.hypixelRaw) {
      html += '<details class="game-raw"><summary>Raw Hypixel stats.' + esc((gameDef(p.game) || {}).label || p.game) + ' (from your API key)</summary>' +
        '<pre class="json-pre">' + esc(JSON.stringify(p.hypixelRaw, null, 2)) + '</pre></details>';
    }
    return html + '<div class="muted small" style="margin-top:10px">' +
      (p && p.partial
        ? 'These are the fields Crafty.gg exposes without an API key. Add an optional Hypixel API key in <a href="#/settings">Settings</a> (or paste a browser-only key on this page) to also load the raw Hypixel <code>stats</code> object.'
        : 'Every field Crafty.gg returned is shown above, plus the raw Hypixel object from your API key.') + '</div>';
  }
  function pickGameHeadline(stats) {
    const picked = [];
    const top = {};
    if (stats && typeof stats === 'object' && !Array.isArray(stats)) {
      Object.keys(stats).forEach((k) => { const v = stats[k]; if (typeof v === 'number' && isFinite(v)) top[k] = v; });
    }
    const add = (label, v) => { if (picked.length < 8 && typeof v === 'number' && isFinite(v)) picked.push([label, v]); };
    GAME_HEADLINE_PRIORITY.forEach((k) => { if (Object.prototype.hasOwnProperty.call(top, k)) add(gameStatLabel(k), top[k]); });
    Object.keys(top).forEach((k) => { if (picked.length < 8 && GAME_HEADLINE_PRIORITY.indexOf(k) === -1) add(gameStatLabel(k), top[k]); });
    if (picked.length < 6 && stats && Array.isArray(stats.modes)) {
      stats.modes.slice(0, 2).forEach((m) => {
        if (!m || typeof m !== 'object') return;
        ['wins', 'kills', 'kd', 'wlr', 'fkdr', 'games'].forEach((k) => {
          if (picked.length < 8 && typeof m[k] === 'number') picked.push([gamePretty(m.id) + ' · ' + gameStatLabel(k), m[k]]);
        });
      });
    }
    return picked;
  }
  function gameTrackingHtml(history, flat, slug) {
    const hist = (history || []).map((h) => (h && h.stats) ? h.stats : (h || {}));
    const numericNow = {};
    Object.keys(flat || {}).forEach((k) => { if (typeof flat[k] === 'number' && isFinite(flat[k])) numericNow[k] = flat[k]; });
    const keySet = {};
    Object.keys(numericNow).forEach((k) => { keySet[k] = 1; });
    hist.forEach((h) => Object.keys(h || {}).forEach((k) => { if (typeof h[k] === 'number' && isFinite(h[k])) keySet[k] = 1; }));
    const keys = Object.keys(keySet);
    const prio = (k) => { const idx = GAME_HEADLINE_PRIORITY.indexOf(String(k).split('.').pop()); return idx === -1 ? 99 : idx; };
    keys.sort((a, b) => (prio(a) - prio(b)) || gameStatLabel(a).localeCompare(gameStatLabel(b)));
    if (!keys.length) return '<div class="empty">No numeric stats to track yet.</div>';
    let stat = state.gameStat;
    if (keys.indexOf(stat) === -1) stat = keys[0];
    const series = (k) => hist.map((h) => Number((h || {})[k] || 0));
    const vals = hist.length ? series(stat) : [qnum(numericNow, stat)];
    const first = vals.length ? vals[0] : 0;
    const latest = vals.length ? vals[vals.length - 1] : qnum(numericNow, stat);
    const prev = vals.length > 1 ? vals[vals.length - 2] : null;
    const delta = latest - first;
    const lastDelta = prev === null ? null : latest - prev;
    const fmtV = (n) => Number.isInteger(Number(n)) ? fmtInt(n) : fmtNum(n);
    const sign = (n) => (n > 0 ? '+' : '') + fmtV(n);
    const cls = (n) => (n > 0 ? 'up' : n < 0 ? 'down' : 'flat');
    const options = keys.map((k) => '<option value="' + esc(k) + '"' + (k === stat ? ' selected' : '') + '>' + esc(gameStatLabel(k)) + '</option>').join('');
    const snapCols = ['wins', 'kills', 'deaths', 'kd', 'coins', 'score', 'level', 'playtime'].filter((k) => keys.indexOf(k) !== -1).slice(0, 5);
    const snapRows = hist.length ? hist.map((h, i) => {
      const st = h || {};
      const snapTs = (history[i] && history[i].ts) || null;
      return '<tr><td>' + (snapTs ? new Date(Number(snapTs)).toLocaleString() : 'snapshot ' + (i + 1)) + '</td>' +
        snapCols.map((k) => '<td>' + fmtV(Number(st[k] || 0)) + '</td>').join('') + '</tr>';
    }).join('') : '';
    const statRows = keys.map((k) => {
      const vs = hist.length ? series(k) : [qnum(numericNow, k)];
      const f = vs.length ? vs[0] : 0;
      const l = vs.length ? vs[vs.length - 1] : 0;
      const p = vs.length > 1 ? vs[vs.length - 2] : null;
      const d = l - f;
      const ld = p === null ? null : l - p;
      return '<tr><td>' + esc(gameStatLabel(k)) + '</td><td>' + fmtV(f) + '</td><td>' + fmtV(l) + '</td>' +
        '<td class="' + cls(d) + '">' + sign(d) + '</td><td class="' + (ld === null ? 'muted' : cls(ld)) + '">' + (ld === null ? '-' : sign(ld)) + '</td></tr>';
    }).join('');
    const prefsNote = (typeof window !== 'undefined' && window.PITTOOL_STATIC && !prefsEnabled())
      ? '<div class="notice" style="margin-bottom:10px">Browser preferences are off, so snapshots cannot be saved in this browser. Enable them in <a href="#/settings">Settings</a> to keep tracking history.</div>'
      : '';
    return prefsNote +
      '<div class="quake-track-top">' +
        '<div class="quake-track-pick"><span class="muted small">Track stat:</span> ' +
          '<select id="gameStatSelect" data-help="Choose ANY numeric stat returned for this game to chart over time (all modes, counters and nested stats are tracked).">' + options + '</select>' +
        '</div>' +
        '<div class="quake-track-now"><span class="muted small">' + esc(gameStatLabel(stat)) + '</span> <b>' + fmtV(latest) + '</b>' +
          (prev === null ? '' : ' <span class="' + cls(lastDelta) + '">(' + sign(lastDelta) + ' last)</span>') +
          ' <span class="muted small">first ' + fmtV(first) + ' &rarr; change <span class="' + cls(delta) + '">' + sign(delta) + '</span></span>' +
        '</div>' +
      '</div>' +
      sparkline(vals, '#7cc4ff') +
      '<div class="muted small" style="margin:6px 0 12px">' + hist.length + ' snapshot' + (hist.length === 1 ? '' : 's') + ' stored for this player. Every lookup / Refresh stores a new snapshot (latest 120 kept).</div>' +
      (snapRows ? '<h4>Snapshots</h4><div class="table-wrap"><table class="lb"><thead><tr><th>Time</th>' + snapCols.map((k) => '<th>' + esc(gameStatLabel(k)) + '</th>').join('') + '</tr></thead><tbody>' + snapRows + '</tbody></table></div>' : '<div class="empty">No snapshots saved yet for this player.</div>') +
      '<h4 style="margin-top:16px">Every ' + esc((gameDef(slug) || {}).label || 'game') + ' stat over time</h4>' +
      '<div class="table-wrap quake-stat-table"><table class="lb"><thead><tr><th>Stat</th><th>First snapshot</th><th>Latest</th><th>Change</th><th>Last change</th></tr></thead><tbody>' + statRows + '</tbody></table></div>';
  }
  function gameKeyBoxHtml(slug) {
    const def = gameDef(slug) || { label: 'Hypixel' };
    const info = state.info || {};
    const staticMode = !!info.static || !!window.PITTOOL_STATIC;
    if (staticMode) {
      return '<div class="card" style="margin-bottom:14px">' +
        '<h3>🔑 Optional: Hypixel API key for the full raw ' + esc(def.label) + ' stats</h3>' +
        '<p class="muted small">' + esc(def.label) + ' stats already work <b>without a key</b> via <a href="https://crafty.gg/hypixel" target="_blank" rel="noopener">Crafty.gg</a>. Add a free key from <a href="https://developer.hypixel.net/" target="_blank" rel="noopener">developer.hypixel.net</a> to also see the raw Hypixel <code>stats</code> object for every game. It is stored <b>only in this browser</b> (<code>pt_hypixel_key</code>) and sent only to <code>api.hypixel.net</code>; clear it any time in <a href="#/settings">Settings</a>.</p>' +
        '<form id="gameKeyForm" class="inline-form" autocomplete="off">' +
          '<input id="gameKeyInput" type="password" placeholder="Paste your Hypixel API key (optional)" value="' + esc(browserHypixelKey()) + '" data-help="Optional free Hypixel API key. On static GitHub Pages it stays in this browser and is sent only to api.hypixel.net.">' +
          '<button class="btn" type="submit" data-help="Save the optional key in this browser and reload with the full raw Hypixel stats.">Save key &amp; load full stats</button>' +
        '</form><div id="gameKeyMsg"></div>' +
      '</div>';
    }
    if (info.serverless) {
      return '<div class="card" style="margin-bottom:14px"><h3>🔑 Optional: Hypixel API key for the full raw ' + esc(def.label) + ' stats</h3>' +
        '<p class="muted small">' + esc(def.label) + ' works keylessly through Crafty.gg. For the complete raw Hypixel <code>stats</code> object, set the <code>HYPIXEL_API_KEY</code> Worker secret with <code>wrangler secret put HYPIXEL_API_KEY</code>.</p></div>';
    }
    return '<div class="card" style="margin-bottom:14px"><h3>🔑 Optional: Hypixel API key for the full raw ' + esc(def.label) + ' stats</h3>' +
      '<p class="muted small">' + esc(def.label) + ' works keylessly through Crafty.gg. For the complete raw Hypixel <code>stats</code> object, add a free key from <a href="https://developer.hypixel.net/" target="_blank" rel="noopener">developer.hypixel.net</a> in <a href="#/settings">Settings</a>.</p></div>';
  }
  function wireGameKeyForm(app, slug, ident) {
    const form = $('#gameKeyForm');
    if (!form) return;
    form.onsubmit = (e) => {
      e.preventDefault();
      const val = ($('#gameKeyInput') && $('#gameKeyInput').value || '').trim();
      if (!val) { const m = $('#gameKeyMsg'); if (m) m.innerHTML = '<div class="error">Paste a Hypixel API key first.</div>'; return; }
      saveBrowserHypixelKey(val);
      renderGame(app, slug, ident);
    };
  }
  function downloadGameJson(p, history) {
    const blob = new Blob([JSON.stringify({ player: p, history: history || [] }, null, 2)], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = (p.name || 'player') + '-' + (p.game || 'game') + '.json';
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  }
  function gamePlayerCard(slug, p) {
    const mode = state.displayMode;
    const av = mode === 'names' ? avatarHtml(p.uuid, 'sm', false, 64) : '<div class="avatar sm demo">' + (mode === 'tags' ? '🆔' : '🕶️') + '</div>';
    const nm = mode === 'names' ? esc(p.name || '?')
      : (mode === 'tags' ? '<span class="owner-tag">' + esc(tagFor(p.uuid)) + '</span>' : obfBlocks(8));
    return '<a class="player-card" href="' + esc(gameRoute(slug, p.uuid || p.name || '')) + '">' + av +
      '<div class="pc-body"><div class="pc-name">' + nm + '</div>' +
      '<div class="pc-meta">' + (p.ts ? 'last snapshot ' + timeAgo(p.ts) + ' ago' : 'tracked ' + esc((gameDef(slug) || {}).label || '') + ' player') + '</div></div></a>';
  }
  async function loadGameLeaderboard(el, slug) {
    if (!el) return;
    const board = state.gameBoard || '';
    const page = Math.max(1, Number(state.gameBoardPage) || 1);
    el.innerHTML = '<div class="spinner">Loading ' + esc((gameDef(slug) || {}).label || '') + ' leaderboard…</div>';
    let res;
    try { res = await api('/api/game/' + encodeURIComponent(slug) + '/leaderboard?board=' + encodeURIComponent(board) + '&page=' + page); }
    catch (e) { res = { success: false, error: String(e) }; }
    if (!res.success) {
      el.innerHTML = '<div class="error">' + esc(res.error || 'Could not load leaderboard.') + '</div>';
      return;
    }
    const boards = res.boards && res.boards.length ? res.boards : [{ id: res.board, stat: res.board.split('.').slice(1).join('.'), hypixelTitle: res.boardLabel }];
    const active = res.board || board || boards[0].id;
    state.gameBoard = active;
    const players = res.players || [];
    const total = Number(res.total || 0);
    const maxPage = total ? Math.ceil(total / 50) : page;
    const options = boards.map((b) => '<option value="' + esc(b.id) + '"' + (b.id === active ? ' selected' : '') + '>' + esc(b.hypixelTitle || gameStatLabel(b.stat || b.id.split('.').slice(1).join('.'))) + '</option>').join('');
    const rows = players.map((p) => {
      const nm = state.displayMode === 'names' ? esc(p.name)
        : (state.displayMode === 'tags' ? '<span class="owner-tag">' + esc(tagFor(p.uuid)) + '</span>' : obfBlocks(6));
      return '<tr>' +
        '<td><b>#' + fmtInt(p.position) + '</b></td>' +
        '<td><a href="' + esc(gameRoute(slug, p.uuid || p.name)) + '" data-help="Open ' + esc(p.name) + '\'s ' + esc((gameDef(slug) || {}).label || '') + ' stats and tracking.">' + nm + '</a>' + (p.rank ? ' <span class="muted small">' + esc(p.rank) + '</span>' : '') + '</td>' +
        '<td><b>' + esc(gameFmtValue('value', p.value)) + '</b></td>' +
        '<td>' + esc(p.guild || '') + '</td>' +
        '<td>' + (p.networkLevel != null ? fmtNum(p.networkLevel) : '') + '</td>' +
      '</tr>';
    }).join('');
    el.innerHTML =
      '<div class="quake-lb-controls">' +
        '<label class="muted small">Board: <select id="gameBoardSelect" data-help="Choose which ' + esc((gameDef(slug) || {}).label || '') + ' leaderboard to view (from Crafty.gg).">' + options + '</select></label>' +
        '<span class="muted small">Page ' + fmtInt(page) + (total ? ' of ' + fmtInt(maxPage) : '') + ' · ' + fmtInt(total) + ' ranked players</span>' +
        '<span class="quake-lb-btns">' +
          '<button class="btn ghost sm" id="gameBoardPrev"' + (page <= 1 ? ' disabled' : '') + ' data-help="Load the previous page of this leaderboard.">← Prev</button>' +
          '<button class="btn ghost sm" id="gameBoardNext"' + (page >= maxPage ? ' disabled' : '') + ' data-help="Load the next page of this leaderboard.">Next →</button>' +
        '</span>' +
      '</div>' +
      (rows ? '<div class="table-wrap"><table class="lb quake-lb-table"><thead><tr><th>#</th><th>Player</th><th>' + esc(res.boardLabel || 'Value') + '</th><th>Guild</th><th>Network level</th></tr></thead><tbody>' + rows + '</tbody></table></div>'
            : '<div class="empty">No players returned for this board page.</div>') +
      '<div class="muted small" style="margin-top:8px">Source: <a href="https://crafty.gg/hypixel" target="_blank" rel="noopener">Crafty.gg</a> leaderboards (keyless) · 50 players per page · click a player to open their stats + tracking.</div>';
    const sel = $('#gameBoardSelect');
    if (sel) sel.onchange = () => { state.gameBoard = sel.value; state.gameBoardPage = 1; loadGameLeaderboard(el, slug); };
    const prev = $('#gameBoardPrev');
    if (prev) prev.onclick = () => { state.gameBoardPage = Math.max(1, page - 1); loadGameLeaderboard(el, slug); };
    const next = $('#gameBoardNext');
    if (next) next.onclick = () => { state.gameBoardPage = Math.min(maxPage, page + 1); loadGameLeaderboard(el, slug); };
  }

  async function renderGame(app, slug, ident, query) {
    slug = String(slug || '').trim().toLowerCase();
    ident = String(ident || '').trim();
    const def = gameDef(slug);
    if (!def) { app.innerHTML = '<div class="card narrow"><h2>Unknown game</h2><p><a href="#/games">← All games</a></p></div>'; return; }
    if (!state.info) { try { state.info = await api('/api/info'); } catch (e) { /* ignore */ } }
    if (state.gameSlug !== slug) { state.gameSlug = slug; state.gameStat = null; state.gameBoard = null; state.gameBoardPage = 1; }
    if (!ident) {
      const qb = query && query.get('board');
      if (qb) state.gameBoard = qb;
      app.innerHTML =
        '<section class="hero quake-hero">' +
          '<h1>' + esc(def.icon) + ' <span>' + esc(def.label) + '</span> tracker</h1>' +
          '<p>' + esc(def.desc) + ' <b>Keyless stats, leaderboards and global rankings come from <a href="https://crafty.gg/hypixel" target="_blank" rel="noopener">Crafty.gg</a></b> — no Hypixel key needed. Add an optional Hypixel key for the full raw Hypixel <code>stats</code> object. Every lookup is tracked over time with snapshots.</p>' +
          '<form id="gameForm" class="hero-search" autocomplete="off">' +
            '<input id="gameInput" type="text" placeholder="Enter a Minecraft username or UUID." aria-label="Minecraft username or UUID" data-help="Type the player whose ' + esc(def.label) + ' stats you want to see and track.">' +
            '<button class="btn" type="submit" data-help="Look up this player\'s ' + esc(def.label) + ' stats (keyless Crafty.gg, plus full Hypixel raw stats when a key is set) and save a tracking snapshot.">Search ' + esc(def.label) + '</button>' +
          '</form>' +
        '</section>' +
        '<div id="gameLanding"><div class="spinner">Loading ' + esc(def.label) + ' tracker…</div></div>';
      $('#gameForm').onsubmit = (e) => {
        e.preventDefault();
        const q = $('#gameInput').value.trim();
        if (q) { setGame(slug); location.hash = gameRoute(slug, q); }
      };
      let res = { success: false };
      try { res = await api('/api/game/' + encodeURIComponent(slug)); } catch (e) { res = { success: false }; }
      const boards = (res && res.boards) || [];
      if (!state.gameBoard) state.gameBoard = (res && res.defaultBoard) || (boards[0] && boards[0].id) || '';
      const recent = (res && res.recent) || [];
      const localRecent = gameRecentList(slug);
      const watch = gameWatchList(slug);
      let html = '';
      if (!state.info || (!state.info.hasKey && !state.info.demo && !(state.info.games && state.info.games.keyless))) {
        html += gameKeyBoxHtml(slug);
      } else if (!state.info.hasKey && !state.info.demo) {
        html += gameKeyBoxHtml(slug);
      }
      html += '<div class="section-head"><h2>🏆 ' + esc(def.label) + ' leaderboards</h2><span class="muted small">Keyless boards from Crafty.gg — click a player to open their stats + tracking.</span></div>' +
        '<div class="card" style="margin-bottom:16px"><div id="gameLeaderboard"><div class="spinner">Loading leaderboard…</div></div></div>';
      if (watch.length) {
        html += '<div class="section-head"><h2>⭐ Tracked ' + esc(def.label) + ' players</h2><span class="muted small">Saved in this browser (pt_game_watch).</span></div>' +
          '<div class="player-grid">' + watch.map((p) => gamePlayerCard(slug, p)).join('') + '</div>' +
          '<div class="tool-actions" style="margin:6px 0 14px">' + watch.map((p) => '<button class="btn ghost sm game-unwatch" data-uuid="' + esc(p.uuid) + '" data-help="Remove ' + esc(p.name || 'this player') + ' from your tracked ' + esc(def.label) + ' players.">Remove ' + esc(p.name || p.uuid) + '</button>').join('') + '</div>';
      }
      const rec = recent.length ? recent : localRecent;
      if (rec.length) {
        html += '<div class="section-head"><h2>🕘 Recent ' + esc(def.label) + ' lookups</h2><span class="muted small">Each lookup stores a snapshot so you can see gains over time.</span></div>' +
          '<div class="player-grid">' + rec.map((p) => gamePlayerCard(slug, p)).join('') + '</div>';
      }
      html += '<div class="card" style="margin-top:16px">' +
        '<h3>📖 How ' + esc(def.label) + ' tracking works</h3>' +
        '<ul class="source-list">' +
          '<li><b>Keyless (Crafty.gg):</b> player search, ' + esc(def.label) + ' stats, leaderboards and your global positions on each board come from <a href="https://crafty.gg/hypixel" target="_blank" rel="noopener">Crafty.gg</a>\'s public API.</li>' +
          '<li><b>Optional Hypixel key:</b> adds the raw Hypixel <code>stats</code> object for this game (set it in Settings, as the <code>HYPIXEL_API_KEY</code> Worker secret, or as a browser-only key on static Pages). If the key fails, the page falls back to keyless Crafty.gg data.</li>' +
          '<li><b>Tracking:</b> every lookup / Refresh stores a snapshot of every numeric field (including modes, counters and nested maps). Pick any stat to chart, see first → latest, change, last change, snapshot history and a table of every stat over time.</li>' +
          '<li><b>Where snapshots live:</b> local server / Render = SQLite (<code>game_snapshots</code>); Cloudflare Worker = D1 (<code>game_snapshots</code>); static GitHub Pages = this browser\'s localStorage (<code>pt_game_snaps</code>).</li>' +
        '</ul>' +
      '</div>';
      const el = $('#gameLanding');
      if (el) el.innerHTML = html;
      wireGameKeyForm(app, slug, '');
      loadGameLeaderboard($('#gameLeaderboard'), slug);
      $$('.game-unwatch').forEach((btn) => {
        btn.onclick = () => {
          const list = gameWatchList(slug).filter((x) => x.uuid !== btn.dataset.uuid);
          try { const all = JSON.parse(prefGet('pt_game_watch', '{}')) || {}; all[slug] = list; prefSet('pt_game_watch', JSON.stringify(all)); } catch (e) { /* ignore */ }
          renderGame(app, slug, '', query);
        };
      });
      return;
    }
    const wantRefresh = !!state.refreshNext;
    state.refreshNext = false;
    app.innerHTML = '<div class="spinner">Loading ' + esc(def.label) + ' stats for ' + esc(ident) + '.</div>';
    let res;
    try { res = await api('/api/game/' + encodeURIComponent(slug) + '/' + encodeURIComponent(ident) + (wantRefresh ? '?refresh=1' : '')); }
    catch (err) { res = { success: false, error: 'Could not reach the server: ' + err }; }
    if (!res.success) {
      app.innerHTML =
        '<div class="card narrow">' +
          '<h2>Couldn\'t load ' + esc(def.label) + ' stats for ' + esc(ident) + '</h2>' +
          '<div class="error">' + esc(res.error || 'Unknown error') + '</div>' +
          gameKeyBoxHtml(slug) +
          '<div class="tool-actions" style="margin-top:12px">' +
            '<button class="btn" id="gameRetry" data-help="Try loading this player\'s ' + esc(def.label) + ' stats again.">Retry</button>' +
            '<a class="btn ghost" href="' + esc(gameRoute(slug, '')) + '" data-help="Back to the ' + esc(def.label) + ' tracker home.">' + esc(def.label) + ' home</a>' +
            '<a class="btn ghost" href="#/players/' + encodeURIComponent(ident) + '" data-help="Open this player\'s Pit profile instead.">Pit profile</a>' +
          '</div>' +
        '</div>';
      wireGameKeyForm(app, slug, ident);
      const retry = $('#gameRetry');
      if (retry) retry.onclick = () => renderGame(app, slug, ident);
      return;
    }
    recordGameRecent(slug, res.data);
    renderGameView(app, slug, res.data, res.history || []);
  }

  function renderGameView(app, slug, p, history) {
    const def = gameDef(slug) || { label: slug, icon: '🎮' };
    const raw = p.stats || {};
    const flat = gameFlattenStats(raw);
    const headline = pickGameHeadline(raw);
    const rankings = p.rankings || [];
    const hist = (history || []).map((h) => (h && h.stats) ? h.stats : (h || {}));
    const firstTs = history && history.length ? history[0].ts : null;
    const lastTs = history && history.length ? history[history.length - 1].ts : null;
    const gmode = state.displayMode;
    const nameHtml = gmode === 'names' ? esc(p.formattedName || p.name)
      : (gmode === 'tags' ? '<span class="owner-tag">' + esc(tagFor(p.uuid)) + '</span>' : obfBlocks(8));
    const avatarBlock = gmode === 'names' ? avatarHtml(p.uuid, 'lg', p.isDemo, 96)
      : '<div class="avatar lg demo">' + (gmode === 'tags' ? '🆔' : '🕶️') + '</div>';
    const watched = isGameWatched(slug, p.uuid);
    const sourceNotice = p.source === 'crafty+hypixel'
      ? '<div class="notice">🔓 <b>Keyless stats + rankings from <a href="https://crafty.gg/hypixel" target="_blank" rel="noopener">Crafty.gg</a></b>, plus the raw Hypixel <code>stats</code> object from your API key.' + (p.warning ? ' <span class="bad">' + esc(p.warning) + '</span>' : '') + '</div>'
      : (p.warning
          ? '<div class="notice">🔓 <b>Keyless data from <a href="https://crafty.gg/hypixel" target="_blank" rel="noopener">Crafty.gg</a></b>. <span class="bad">' + esc(p.warning) + '</span></div>'
          : '<div class="notice">🔓 <b>Keyless data from <a href="https://crafty.gg/hypixel" target="_blank" rel="noopener">Crafty.gg</a></b> — stats, global board positions and leaderboards. Add an optional Hypixel API key in <a href="#/settings">Settings</a> (or paste a browser-only key on the tracker home) for the full raw Hypixel <code>stats</code> object for this game.</div>');
    const rankCard = rankings.length ? '<div class="card"><h3>🌍 Global ' + esc(def.label) + ' rankings</h3>' +
      rankings.map((r) => '<div class="kv"><span>' + esc(gameStatLabel(r.stat || String(r.id || '').split('.').pop())) + '</span><b>#' + fmtInt(r.position) + ' <span class="muted small">of ' + fmtInt(r.out_of) + '</span></b></div>' +
        '<div class="muted small" style="margin:-4px 0 6px">' + esc(gameFmtValue('value', r.value)) + (r.ahead != null ? ' · ' + esc(gameFmtValue('value', Math.max(0, Number(r.ahead) - Number(r.value)))) + ' behind the player ahead' : '') + '</div>').join('') +
      '<div class="muted small">Global positions on Crafty.gg\'s ' + esc(def.label) + ' boards.</div></div>' : '';
    const guildName = p.guild && typeof p.guild === 'object' ? (p.guild.name || '') : '';
    app.innerHTML =
      '<div class="layout">' +
        '<aside class="side">' +
          '<div class="card profile-card">' +
            '<div class="profile-top">' +
              avatarBlock +
              '<div>' +
                '<div class="pname">' + nameHtml + '</div>' +
                '<div class="pmeta">' + esc(def.icon + ' ' + def.label) + (p.rank ? ' · ' + esc(String(p.rank).replace(/_/g, ' ')) : '') + '</div>' +
                '<div class="pmeta">🌐 Network level ' + (p.networkLevel != null ? fmtNum(p.networkLevel) : '—') + '</div>' +
                (p.networkLevel == null && p.networkExp ? '<div class="pmeta">XP ' + fmtInt(p.networkExp) + '</div>' : '') +
              '</div>' +
            '</div>' +
            '<div class="btn-row">' +
              '<button class="btn ghost sm" id="gameRefresh" data-help="Fetch fresh ' + esc(def.label) + ' stats from Crafty.gg (and Hypixel if a key is set) and store a new tracking snapshot.">↻ Refresh</button>' +
              '<button class="btn ghost sm" id="gameWatch" data-help="Add or remove this player from your tracked ' + esc(def.label) + ' players list (saved in this browser).">' + (watched ? '★ Tracked' : '☆ Track') + '</button>' +
              '<button class="btn ghost sm" id="gameExport" data-help="Download this player\'s ' + esc(def.label) + ' stats and snapshot history as a JSON file.">⬇ JSON</button>' +
              '<a class="btn ghost sm" href="#/players/' + encodeURIComponent(p.uuid) + '" data-help="Open this player\'s Pit profile (PitPanda stats, items, sessions).">🐼 Pit profile</a>' +
              (slug !== 'quake' ? '<a class="btn ghost sm" href="#/quake/' + encodeURIComponent(p.uuid) + '" data-help="Open this player\'s Quakecraft tracker.">🔫 Quakecraft</a>' : '') +
            '</div>' +
            '<div class="muted small" style="margin-top:10px">Updated ' + timeAgo(p.updatedAt) + ' ago</div>' +
          '</div>' +
          '<div class="card">' +
            '<h3>Status &amp; source</h3>' +
            '<div class="status-line"><span class="dot ' + (p.online ? 'on' : 'off') + '"></span>' + (p.online ? 'Online' + (p.gameType ? ' · ' + esc(p.gameType) : '') : 'Offline') + '</div>' +
            '<div class="kv"><span>Last seen</span><b>' + ((p.lastSeen || p.lastLogout || p.lastLogin) ? timeAgo(p.lastSeen || p.lastLogout || p.lastLogin) + ' ago' : '-') + '</b></div>' +
            '<div class="kv"><span>Network level</span><b>' + (p.networkLevel != null ? fmtNum(p.networkLevel) : '—') + '</b></div>' +
            '<div class="kv"><span>Achievement points</span><b>' + fmtInt(p.achievementPoints || 0) + '</b></div>' +
            '<div class="kv"><span>Karma</span><b>' + fmtInt(p.karma || 0) + '</b></div>' +
            (guildName ? '<div class="kv"><span>Guild</span><b>' + esc(guildName) + '</b></div>' : '') +
            '<div class="kv"><span>Source</span><b>' + (p.source === 'crafty+hypixel' ? 'Crafty.gg + Hypixel API key' : 'Crafty.gg (keyless)') + '</b></div>' +
            (p.craftyUrl ? '<div class="kv"><span>Crafty.gg page</span><b><a href="' + esc(p.craftyUrl) + '" target="_blank" rel="noopener" data-help="Open this player\'s ' + esc(def.label) + ' page on Crafty.gg in a new tab (source of the keyless data).">Open ↗</a></b></div>' : '') +
            '<div class="kv"><span>Snapshots stored</span><b>' + hist.length + '</b></div>' +
            (firstTs ? '<div class="kv"><span>Tracking since</span><b>' + esc(new Date(Number(firstTs)).toLocaleDateString()) + '</b></div>' : '') +
            (lastTs ? '<div class="kv"><span>Latest snapshot</span><b>' + timeAgo(lastTs) + ' ago</b></div>' : '') +
          '</div>' +
          rankCard +
          '<div class="card">' +
            '<h3>Snapshot source</h3>' +
            '<div class="muted small">Every lookup and Refresh stores one snapshot of all numeric ' + esc(def.label) + ' stats (latest 120 kept). Re-open after playing to see the gains.</div>' +
          '</div>' +
        '</aside>' +
        '<main class="main">' +
          sourceNotice +
          (p.hasPlayed === false ? '<div class="notice">This player has no ' + esc(def.label) + ' stats yet (never played). All values below are zeros.</div>' : '') +
          (headline.length ? '<div class="stat-strip">' + headline.map((pair) => miniStat(pair[0], Number.isInteger(pair[1]) ? fmtInt(pair[1]) : fmtNum(pair[1]))).join('') + '</div>' : '') +
          (gameModesHtml(raw) || '') +
          '<div class="card">' +
            '<h3>📈 Stat tracking — every ' + esc(def.label) + ' stat</h3>' +
            gameTrackingHtml(history, flat, slug) +
          '</div>' +
          '<div class="card">' +
            '<h3>📊 ALL ' + esc(def.label) + ' stats <span class="muted small">(Crafty.gg' + (p.hypixelRaw ? ' + raw Hypixel' : ' keyless') + ')</span></h3>' +
            gameAllStatsHtml(raw, p) +
          '</div>' +
        '</main>' +
      '</div>';

    const refresh = $('#gameRefresh');
    if (refresh) refresh.onclick = () => { state.refreshNext = true; renderGame(app, slug, p.uuid || p.name); };
    const watch = $('#gameWatch');
    if (watch) watch.onclick = () => {
      const nowWatched = toggleGameWatch(slug, p);
      watch.textContent = nowWatched ? '★ Tracked' : '☆ Track';
    };
    const exp = $('#gameExport');
    if (exp) exp.onclick = () => downloadGameJson(p, history);
    const sel = $('#gameStatSelect');
    if (sel) sel.onchange = () => {
      state.gameStat = sel.value;
      renderGameView(app, slug, p, history);
    };
  }

  function renderGamesIndex(app) {
    const cards = GAME_DEFS.map((g) => {
      const route = gameRoute(g.slug, '');
      return '<a class="game-card game-index-card" href="' + esc(route) + '" data-help="Open the ' + esc(g.label) + ' tracker: ' + esc(g.desc) + '">' +
        '<div class="gc-icon">' + esc(g.icon) + '</div>' +
        '<div><b>' + esc(g.label) + '</b><span>' + esc(g.desc) + '</span></div>' +
        '<span class="gc-go">Open →</span>' +
      '</a>';
    }).join('');
    app.innerHTML =
      '<section class="hero quake-hero">' +
        '<h1>🎮 <span>All Hypixel games</span> in one place</h1>' +
        '<p>Pick any Hypixel game. <b>Keyless stats, leaderboards and global rankings come from <a href="https://crafty.gg/hypixel" target="_blank" rel="noopener">Crafty.gg</a></b> — no Hypixel API key needed. Pit and Quakecraft keep their dedicated trackers (Pit includes items, prices, mystics and item tracking). Add an optional Hypixel API key for the complete raw Hypixel stats object for any game.</p>' +
        '<form id="gamesFilterForm" class="hero-search" autocomplete="off">' +
          '<input id="gamesFilter" type="text" placeholder="Filter games (e.g. bed, sky, duels, arcade)…" aria-label="Filter games" data-help="Type to filter the list of Hypixel games.">' +
        '</form>' +
      '</section>' +
      '<div class="games-grid" id="gamesGrid">' + cards + '</div>';
    const inp = $('#gamesFilter');
    if (inp) inp.addEventListener('input', () => {
      const q = inp.value.trim().toLowerCase();
      $$('#gamesGrid .game-index-card').forEach((el) => {
        el.style.display = !q || el.textContent.toLowerCase().indexOf(q) !== -1 ? '' : 'none';
      });
    });
  }

  /* ---------------- Home ---------------- */
  async function renderHome(app) {
    app.innerHTML =
      '<section class="hero">' +
        '<h1>🐼 PitPanda <span>Local</span></h1>' +
        '<p>The advanced Hypixel Pit stats grabber — running on your own machine.</p>' +
        '<form id="heroSearch" class="hero-search" autocomplete="off">' +
          '<input id="heroInput" type="text" placeholder="Enter a Minecraft username or UUID…" aria-label="Minecraft username or UUID">' +
          '<button class="btn" type="submit">Search</button>' +
        '</form>' +
      '</section>' +
      '<div class="game-picker" id="homeGamePicker">' +
        '<a class="game-card pit" data-game="pit" href="#/players" data-help="Open the Pit tracker: PitPanda stats, mystics, items, prices, leaderboards and tracking.">' +
          '<div class="gc-icon">⛏️</div><div><b>Pit</b><span>The Pit tracker: stats, mystics, item search, price check, leaderboards &amp; item tracking.</span></div><span class="gc-go">Open Pit →</span>' +
        '</a>' +
        '<a class="game-card quake" data-game="quake" href="#/quake" data-help="Open the Quakecraft tracker: ALL Quakecraft stats (solo, teams, tournament, headshots, accuracy, votes, cosmetics) plus stat tracking over time.">' +
          '<div class="gc-icon">🔫</div><div><b>Quakecraft</b><span>Quakecraft tracker: ALL stats (solo, teams, tournament, headshots, accuracy, kills, distance, coins, votes, cosmetics) + snapshot tracking.</span></div><span class="gc-go">Open Quakecraft →</span>' +
        '</a>' +
      '</div>' +
      '<div class="games-cta"><a class="btn ghost" href="#/games" data-help="Browse every Hypixel game tracker: Bed Wars, SkyWars, Duels, Murder Mystery, Build Battle, UHC, Arcade, TNT Games, Warlords, Wool Wars, Paintball, Turbo Kart Racers and more — all keyless via Crafty.gg.">🎮 Browse all 25 Hypixel games →</a></div>' +
      '<div id="homeContent"><div class="spinner">Loading…</div></div>';

    const heroForm = $('#heroSearch');
    if (heroForm) {
      heroForm.onsubmit = (e) => {
        e.preventDefault();
        const q = $('#heroInput').value.trim();
        if (!q) return;
        if (state.game === 'quake') location.hash = '#/quake/' + encodeURIComponent(q);
        else location.hash = '#/search?q=' + encodeURIComponent(q);
      };
    }
    $$('#homeGamePicker .game-card').forEach((card) => {
      card.onclick = () => setGame(card.dataset.game);
    });

    const homeStats = homeLbPrefs();
    let info, recent, topKills, topGold, tracking;
    try {
      const results = await Promise.all([
        api('/api/info'), api('/api/recent?limit=12'),
        api('/api/leaderboard?stat=' + encodeURIComponent(homeStats[0]) + '&per_page=10'),
        api('/api/leaderboard?stat=' + encodeURIComponent(homeStats[1]) + '&per_page=10'),
        api('/api/tracking?limit=6')
      ]);
      info = results[0]; recent = results[1]; topKills = results[2]; topGold = results[3]; tracking = results[4];
    } catch (err) {
      $('#homeContent').innerHTML = '<div class="error">Could not reach the local server: ' + esc(err) + '</div>';
      return;
    }
    state.info = info;

    let html = '';
    if (info.static) {
      html += '<div class="notice">🌐 <b>GitHub Pages static version.</b> Live PitPanda player data, global leaderboards, similar items, skin history (Crafty.gg), price check, currency table, enchant guide, seed tools and the offline slime finder all work here. ' +
              '<b>Every Hypixel game</b> (Bed Wars, SkyWars, Duels, Murder Mystery, Build Battle, UHC, Arcade, Quakecraft and more) works <b>keyless via Crafty.gg</b> — stats, leaderboards and global rankings. Paste an optional Hypixel API key on a game page / Settings for the full raw stats. ' +
              'Local-only features (item tracking/passports, local cache, inventory-wide global search) need the Python server — run <code>python server.py</code> locally.</div>';
    } else if (info.serverless) {
      html += '<div class="notice">☁️ <b>Cloudflare Worker + D1 version.</b> Live player data comes from PitPanda\'s public API. Item tracking, passports, enchant history, local-cache leaderboards, global item search and online sessions are stored in Cloudflare D1 — everything works here, always on, no server needed. <b>Every Hypixel game</b> works keylessly via Crafty.gg (optional <code>HYPIXEL_API_KEY</code> secret for full raw stats).</div>';
    } else if (!info.hasKey && !info.demo) {
      html += '<div class="notice">No Hypixel API key set yet. <a href="#/settings">Add one in Settings</a> to look up live Pit players and the full raw Hypixel stats for any game — ' +
              'every game already works keylessly via Crafty.gg, or restart the server with <code>--demo</code> to explore with sample data.</div>';
    } else if (info.demo) {
      html += '<div class="notice">Demo mode is on — sample Pit players are loaded so you can click around without an API key. ' +
              'Add a key in <a href="#/settings">Settings</a> to look up real Pit players; all other games work keylessly via Crafty.gg. Quakecraft demo players: ' +
              ['PitPandaFan', 'DemoKnight', 'MysticCollector'].map((n) => '<a href="#/quake/' + encodeURIComponent(n) + '">' + n + '</a>').join(' · ') + '.</div>';
    }
    html += '<div class="section-head"><h2>Recent lookups</h2><button class="btn ghost sm" id="randomBtn">🎲 Random cached player</button></div>';
    if (recent.players && recent.players.length) {
      html += '<div class="player-grid">' + recent.players.map(playerCard).join('') + '</div>';
    } else {
      html += '<div class="card empty">No players cached yet. Search for a player above to get started.</div>';
    }
    const homeRes = [topKills, topGold];
    for (let i = 0; i < 2; i++) {
      const stat = homeStats[i];
      if (GLOBAL_LB_STATS.indexOf(stat) === -1) continue;
      if (!homeRes[i] || homeRes[i].total < 3) {
        try {
          const g = await api('/api/leaderboard?stat=' + encodeURIComponent(stat) + '&scope=global&per_page=10');
          if (g.success && g.rows.length) { g.global = true; homeRes[i] = g; }
        } catch (e) { /* ignore */ }
      }
    }
    html += '<div class="home-cols">' +
      miniLeaderboard(homeStats[0], homeRes[0], 0) +
      miniLeaderboard(homeStats[1], homeRes[1], 1) +
    '</div>';
    if (tracking && tracking.events && tracking.events.length) {
      html += '<div class="card" style="margin-top:16px">' +
        '<div class="section-head" style="margin-bottom:8px"><h2 style="font-size:16px">🔎 Recent Item Activity</h2>' +
        '<a class="btn ghost sm" href="#/tracking">View all tracking →</a></div>' +
        '<div class="event-list">' + tracking.events.map(trackingRow).join('') + '</div>' +
      '</div>';
    }
    $('#homeContent').innerHTML = html;

    $$('.home-lb-select').forEach((sel) => {
      sel.onchange = () => {
        const prefs = homeLbPrefs();
        prefs[Number(sel.dataset.slot)] = sel.value;
        prefSet('pt_home_lbs', JSON.stringify(prefs));
        rerender();
      };
    });

    const randomBtn = $('#randomBtn');
    if (randomBtn) {
      randomBtn.onclick = async () => {
        const r = await api('/api/random');
        if (r.success) location.hash = '#/players/' + encodeURIComponent(r.uuid);
        else alert(r.error || 'No cached players yet.');
      };
    }
  }

  function homeLbPrefs() {
    let arr = ['kills', 'lifetimeGold'];
    try {
      const saved = JSON.parse(prefGet('pt_home_lbs', 'null'));
      if (Array.isArray(saved) && saved.length === 2 && saved.every((s) => LB_STATS.indexOf(s) !== -1)) arr = saved;
    } catch (e) { /* ignore */ }
    return arr;
  }

  function miniLeaderboard(stat, res, slot) {
    const title = STAT_LABELS[stat] || stat;
    const scope = (res && res.global) ? '&scope=global' : '';
    const statSelect = '<select class="home-lb-select" data-slot="' + slot + '" data-help="Choose which leaderboard is shown in this home-page card. Your choice is saved in this browser (clear it in Settings → Privacy).">' +
      LB_GROUPS.map((g) => {
        const items = g[1].filter((s) => LB_STATS.indexOf(s) !== -1);
        if (!items.length) return '';
        return '<optgroup label="' + esc(g[0]) + '">' + items.map((s) =>
          '<option value="' + s + '"' + (s === stat ? ' selected' : '') + '>' + esc(STAT_LABELS[s] || s) + '</option>').join('') + '</optgroup>';
      }).join('') + '</select>';
    const seeAll = '<a class="btn ghost sm" href="#/leaderboard?stat=' + encodeURIComponent(stat) + scope + '" data-help="Open the full ' + esc(title) + ' leaderboard page — all stats, categories, local/global scope and 25/50/100 rows per page.">View full leaderboard →</a>';
    const header = '<div class="toolbar">' +
        '<a class="lb-title-link" href="#/leaderboard?stat=' + encodeURIComponent(stat) + scope + '" data-help="Open the full ' + esc(title) + ' leaderboard page."><h3>' + esc(title) + (res && res.global ? ' · Global' : '') + ' →</h3></a>' +
        seeAll +
      '</div>' +
      '<div class="home-lb-pick"><span class="muted small">Show:</span>' + statSelect + '</div>';
    if (!res || !res.rows || !res.rows.length) {
      return '<div class="card">' + header + '<div class="muted small">No cached players yet.</div></div>';
    }
    return '<div class="card">' + header + '<div class="mini-lb scroll">' +
      res.rows.map((r, i) =>
        '<a class="mini-lb-row" href="#/players/' + encodeURIComponent(r.uuid) + '" data-help="Open ' + esc(r.name) + '\'s profile.">' +
          '<span class="ml-rank">#' + (i + 1) + '</span>' +
          '<span class="ml-name">' + (state.displayMode === 'names'
            ? mcText(r.formattedName || r.name)
            : (state.displayMode === 'tags' ? '<span class="owner-tag">' + esc(tagFor(r.uuid)) + '</span>' : obfBlocks(6))) + '</span>' +
          '<span class="ml-val">' + esc(fmtStat(stat, r.value)) + '</span>' +
          '<span class="ml-go">↗</span>' +
        '</a>').join('') +
    '</div>' + (res.global ? '<div class="muted small" style="margin-top:8px">Global top players from PitPanda\'s public API.</div>' : '') +
    '<div class="muted small" style="margin-top:6px">Click a player name to open their profile · scroll the list · “View full leaderboard” shows everything.</div></div>';
  }

  /* ---------------- Player ---------------- */
  async function renderPlayer(app, ident) {
    state.activeTab = 'inventory';
    state.player = null;
    state.history = [];
    state.positions = {};
    state.itemHistory = {};
    state.presence = null;
    app.innerHTML = '<div class="spinner">Loading ' + esc(ident) + '…</div>';
    let res;
    try {
      res = await api('/api/player/' + encodeURIComponent(ident) + (state.refreshNext ? '?refresh=1' : ''));
    } catch (err) {
      res = { success: false, error: 'Could not reach the local server: ' + err };
    }
    state.refreshNext = false;
    if (!res.success) {
      if (!state.info) { try { state.info = await api('/api/info'); } catch (err) { /* ignore */ } }
      renderPlayerError(app, ident, res.error);
      return;
    }
    state.player = res.data;
    state.history = res.history || [];
    state.positions = res.positions || {};
    state.itemHistory = res.itemHistory || {};
    state.presence = res.presence || null;
    recordRecentPlayer(res.data);
    renderPlayerView(app, res.data);
  }

  function renderPlayerError(app, ident, error) {
    let extra = '';
    const info = state.info || {};
    if (error && /api key/i.test(error)) {
      extra += '<p><a class="btn" href="#/settings">Open Settings</a></p>';
    }
    if (info.demo) {
      extra += '<p class="muted">Demo players: ' +
        ['PitPandaFan', 'DemoKnight', 'MysticCollector'].map((n) =>
          '<a href="#/players/' + encodeURIComponent(n) + '">' + n + '</a>').join(' · ') + '</p>';
    }
    app.innerHTML =
      '<div class="card narrow">' +
        '<h2>Couldn\'t load ' + esc(ident) + '</h2>' +
        '<div class="error">' + esc(error || 'Unknown error') + '</div>' +
        extra +
        '<p><a href="#/">← Back home</a></p>' +
      '</div>';
  }

  function renderPlayerView(app, p) {
    const st = p.stats || {};
    const pr = state.presence || {};
    const onlineNow = pr.tracked ? !!pr.online : !!p.online;
    const bountyText = p.bounty ? (p.bounty + 'g' + (p.bounties && p.bounties.length ? ' (' + p.bounties.length + ' bump' + (p.bounties.length === 1 ? '' : 's') + ')' : '')) : null;
    const gmode = state.displayMode;
    const nameHtml = gmode === 'names' ? mcText(p.formattedName)
      : (gmode === 'tags' ? '<span class="owner-tag">' + esc(tagFor(p.uuid)) + '</span>' : obfBlocks(8));
    const avatarBlock = gmode === 'names' ? avatarHtml(p.uuid, 'lg', p.isDemo, 96)
      : '<div class="avatar lg demo">' + (gmode === 'tags' ? '🏷' : '👤') + '</div>';
    app.innerHTML =
      '<div class="layout">' +
        '<aside class="side">' +
          '<div class="card profile-card">' +
            '<div class="profile-top">' +
              avatarBlock +
              '<div>' +
                '<div class="pname">' + nameHtml + '</div>' +
                '<div class="pmeta">' + mcText(p.formattedLevel) + '</div>' +
                '<div class="pmeta gold">💰 ' + fmtGold(p.gold) + '</div>' +
                '<div class="pmeta">⏱ ' + fmtPlaytime(p.playtime) + '</div>' +
              '</div>' +
            '</div>' +
            '<div class="btn-row">' +
              '<button class="btn ghost sm" id="refreshBtn">↻ Refresh</button>' +
              '<button class="btn ghost sm" id="cardBtn">🖼 Card</button>' +
              '<button class="btn ghost sm" id="compareBtn">⚖ Compare</button>' +
              '<button class="btn ghost sm" id="exportBtn">⬇ JSON</button>' +
              '<button class="btn ghost sm" id="favBtn">' + (isFavorite(p.uuid) ? '★ Favorited' : '☆ Favorite') + '</button>' +
              '<a class="btn ghost sm" href="#/wrapped?q=' + encodeURIComponent(p.uuid) + '" data-help="Open this player’s Year in the Pit recap: playtime, kills, XP, gold, combat, sessions, mystic items and favourite enchants.">📅 Year in the Pit</a>' +
              '<a class="btn ghost sm" href="#/quake/' + encodeURIComponent(p.uuid) + '" data-help="Open this player’s Quakecraft tracker: ALL Quakecraft stats (solo, teams, tournament, headshots, accuracy, votes, cosmetics) plus snapshot tracking.">🔫 Quakecraft stats</a>' +
            '</div>' +
            '<div class="muted small" style="margin-top:10px">Updated ' + timeAgo(p.updatedAt) + ' ago' + (p.isDemo ? ' · demo data' : '') + '</div>' +
          '</div>' +
          ((!p.isDemo && gmode === 'names') ? '<div class="card skin-card">' +
            '<h3>Skin</h3>' +
            '<div class="skin-preview"><img class="skin-body" src="/api/body/' + encodeURIComponent(p.uuid) + '.png" alt="Player skin" onerror="this.style.display=\'none\'"></div>' +
            '<button class="btn ghost sm" id="skinBtn">🔍 View skin</button>' +
          '</div>' : '') +
          '<div class="card">' +
            '<h3>Status</h3>' +
            '<div class="status-line"><span class="dot ' + (onlineNow ? 'on' : 'off') + '"></span>' +
              (onlineNow ? 'Online' + (p.gameType ? ' · ' + esc(p.gameType) : '') : 'Offline') + '</div>' +
            '<div class="kv"><span>Last seen in The Pit</span><b>' + (p.lastSave ? timeAgo(p.lastSave) + ' ago' : '—') + '</b></div>' +
            '<div class="kv"><span>Last in Pit (PitPanda)</span><b>' + (p.lastInPit ? timeAgo(p.lastInPit) + ' ago' : '—') + '</b></div>' +
            '<div class="kv"><span>Last on Hypixel</span><b>' + ((p.lastLogout || p.lastLogin) ? timeAgo(p.lastLogout || p.lastLogin) + ' ago' : '—') + '</b></div>' +
            '<div class="kv"><span>Last online (tracked)</span><b>' + (pr.lastOnline ? timeAgo(pr.lastOnline) + ' ago' : '—') + '</b></div>' +
            '<div class="kv"><span>Tracked sessions</span><b>' + (pr.sessionCount || 0) + '</b></div>' +
            (bountyText ? '<div class="kv"><span>Bounty</span><b class="gold">' + esc(bountyText) + '</b></div>' : '') +
            (p.discord ? '<div class="kv"><span>Discord</span><b>' + esc(p.discord) + '</b></div>' : '') +
            '<div class="kv"><span>Source</span><b>' + (p.source === 'pitpanda' ? 'PitPanda public API' : 'Hypixel API' + (p.sources && p.sources.indexOf('pitpanda') !== -1 ? ' + PitPanda' : '')) + '</b></div>' +
          '</div>' +
          uuidCardHtml(p) +
          (p.flag ? '<div class="card flag-card">' +
            '<h3>⚠ Scammer Flag</h3>' +
            '<div class="flag-type">' + esc(p.flag.type || 'flagged') + '</div>' +
            (p.flag.notes ? '<div class="flag-notes">' + esc(p.flag.notes) + '</div>' : '') +
            '<div class="muted small" style="margin-top:6px">Source: PitPanda / Trade Center records.</div>' +
          '</div>' : '') +
          '<div class="card">' +
            '<h3>Progress</h3>' +
            progressBar('Prestige XP', p.xpProgress.value, p.xpProgress.max, 'xp') +
            ((p.goldProgress && p.goldProgress.max && (p.source !== 'pitpanda' || Number(p.goldProgress.value) > 0))
              ? progressBar('Prestige Gold', p.goldProgress.value, p.goldProgress.max, 'gold') : '') +
            ((p.renownProgress && p.renownProgress.max)
              ? progressBar('Renown Shop', p.renownProgress.value, p.renownProgress.max, 'renown')
              : '<div class="kv"><span>Renown</span><b>' + fmtInt(p.renown) + '</b></div>') +
          '</div>' +
          positionsCard(p) +
          historyCard(p) +
        '</aside>' +
        '<main class="main">' +
          (p.source === 'pitpanda' ? '<div class="notice">Showing PitPanda\'s public cache (no Hypixel API key set). Stats, inventories, loadout, prestige history, global ranks and scammer flags come from PitPanda\'s public API. Add a free Hypixel API key in <a href="#/settings">Settings</a> for live refreshes, online status, and item tracking from your own lookups.</div>' : '') +
          '<div class="stat-strip">' +
            miniStat('Kills', fmtInt(st.kills)) +
            miniStat('K/D', Number(st.kdr || 0).toFixed(2)) +
            miniStat('K+A/D', Number(st.kadr || 0).toFixed(2)) +
            miniStat('Best Streak', fmtInt(st.highestStreak)) +
            miniStat('Lifetime Gold', fmtGold(st.lifetimeGold)) +
            miniStat('Playtime', fmtPlaytime(st.playtime)) +
          '</div>' +
          '<div class="card">' +
            '<div class="tabs" id="playerTabs">' +
              tabBtn('inventory', 'Inventory') +
              tabBtn('enderchest', 'Ender Chest') +
              tabBtn('stash', 'Stash / Well') +
              tabBtn('loadout', 'Loadout') +
              tabBtn('itemhistory', 'Item History') +
              tabBtn('sessions', 'Sessions') +
              tabBtn('achievements', '🏆 Achievements') +
              tabBtn('skins', 'Skin History') +
              tabBtn('prestige', 'Prestige') +
              tabBtn('stats', 'All Stats') +
            '</div>' +
            '<div id="tabContent"></div>' +
          '</div>' +
        '</main>' +
      '</div>';

    const refreshBtn = $('#refreshBtn');
    if (refreshBtn) refreshBtn.onclick = () => { state.refreshNext = true; renderPlayer(app, p.uuid); };
    const cardBtn = $('#cardBtn');
    if (cardBtn) cardBtn.onclick = () => openCardModal(p);
    const compareBtn = $('#compareBtn');
    if (compareBtn) compareBtn.onclick = () => { location.hash = '#/compare?a=' + encodeURIComponent(p.name); };
    const favBtn = $('#favBtn');
    if (favBtn) favBtn.onclick = () => {
      const added = toggleFavorite(p);
      favBtn.textContent = added ? '★ Favorited' : '☆ Favorite';
    };
    const skinBtn = $('#skinBtn');
    if (skinBtn) skinBtn.onclick = () => openSkinModal(p);
    $$('.uuid-copy').forEach((btn) => {
      btn.onclick = () => {
        copyText(btn.dataset.copy).then(() => {
          const old = btn.textContent;
          btn.textContent = 'Copied!';
          setTimeout(() => { btn.textContent = old; }, 1200);
        });
      };
    });
    const exportBtn = $('#exportBtn');
    if (exportBtn) exportBtn.onclick = () => downloadJson(p);

    $$('#playerTabs .tab').forEach((btn) => {
      btn.onclick = () => {
        state.activeTab = btn.dataset.tab;
        $$('#playerTabs .tab').forEach((b) => b.classList.toggle('active', b === btn));
        renderPlayerTab(p);
      };
    });
    renderPlayerTab(p);
  }

  function tabBtn(id, label) {
    return '<button class="tab' + (state.activeTab === id ? ' active' : '') + '" data-tab="' + id + '">' + label + '</button>';
  }

  function slotHtml(it) {
    if (!it) return '<div class="slot empty"></div>';
    const idx = state.tipItems.push(it) - 1;
    return '<div class="slot" data-tip="' + idx + '">' + itemImgHtml(it) +
      (it.mystic ? '<span class="star">✦</span>' : '') +
    '</div>';
  }

  function invGrid(items, cols) {
    const list = items || [];
    return '<div class="inv-grid" style="grid-template-columns:repeat(' + cols + ',1fr)">' +
      list.map(slotHtml).join('') + '</div>';
  }

  function renderPlayerTab(p) {
    const el = $('#tabContent');
    if (!el) return;
    state.tipItems = [];
    const inv = p.inventories || {};

    if (state.activeTab === 'stats') {
      el.innerHTML = renderAllStats(p);
      return;
    }

    const invTabEmpty = ['inventory', 'enderchest', 'stash'].indexOf(state.activeTab) !== -1 &&
      !['main', 'armor', 'enderchest', 'stash', 'well'].some((k) => (inv[k] || []).some(Boolean));
    const loadoutEmpty = state.activeTab === 'loadout' &&
      !(p.perks && p.perks.length) && !(p.killstreaks && p.killstreaks.length);
    if (p.source === 'pitpanda' && (invTabEmpty || loadoutEmpty)) {
      el.innerHTML = '<div class="empty">PitPanda\'s cache didn\'t include this player\'s inventories or loadout. Add a Hypixel API key in <a href="#/settings">Settings</a> and hit Refresh for live data.</div>';
      return;
    }

    if (state.activeTab === 'loadout') {
      el.innerHTML = renderLoadoutTab(p);
      return;
    }

    if (state.activeTab === 'prestige') {
      el.innerHTML = renderPrestigeTab(p);
      return;
    }

    if (state.activeTab === 'itemhistory') {
      el.innerHTML = renderItemHistoryTab(p);
      return;
    }

    if (state.activeTab === 'sessions') {
      el.innerHTML = renderSessionsTab(p);
      return;
    }

    if (state.activeTab === 'achievements') {
      el.innerHTML = renderAchievementsTab(p);
      loadAchievementsTab(p);
      return;
    }

    if (state.activeTab === 'skins') {
      if (state.displayMode !== 'names') {
        el.innerHTML = '<div class="empty">Skin history is hidden in ' + esc(MODE_LABELS[state.displayMode]) + ' mode. Switch the page toggle to Names to view skins.</div>';
        return;
      }
      el.innerHTML = '<div id="skinHistBody" class="spinner">Loading skin history from 7 sources (Crafty.gg, Mineskin, MinecraftAPI.net, MCProfiles, names.amplitudes.me, PitPal, NameMC)… this can take a few seconds the first time.</div>';
      loadSkinHistory(p);
      return;
    }

    if (state.activeTab === 'inventory') {
      el.innerHTML =
        '<div class="inv-section">' +
          '<div class="inv-title">Inventory</div>' +
          '<div class="inv-row">' +
            invGrid(inv.main, 9) +
            '<div class="inv-grid armor">' + (inv.armor || []).map(slotHtml).join('') + '</div>' +
          '</div>' +
        '</div>' +
        '<p class="muted small">Hover for lore, click an item for details. ✦ marks a mystic item.</p>';
    } else if (state.activeTab === 'enderchest') {
      el.innerHTML =
        '<div class="inv-section">' +
          '<div class="inv-title">Ender Chest</div>' +
          invGrid(inv.enderchest, 9) +
        '</div>';
    } else if (state.activeTab === 'stash') {
      el.innerHTML =
        '<div class="inv-section">' +
          '<div class="inv-title">Item Stash</div>' +
          invGrid(inv.stash, 9) +
        '</div>' +
        '<div class="inv-section">' +
          '<div class="inv-title">Mystic Well</div>' +
          ((inv.well || []).length ? invGrid(inv.well, 9) : '<div class="empty">Nothing in the well.</div>') +
        '</div>';
    }

    $$('#tabContent .slot[data-tip]').forEach((slot) => {
      slot.onclick = () => {
        const it = state.tipItems[Number(slot.dataset.tip)];
        if (it) openItemModal(it);
      };
    });
  }

  function renderLoadoutTab(p) {
    const perks = p.perks || [];
    const ks = p.killstreaks || [];
    const renown = p.renownUnlocks || [];
    const itemHtml = (x, extra) =>
      '<div class="loadout-item">' +
        '<div class="loadout-name">' + esc(x.name) + (extra || '') + '</div>' +
        (x.description && x.description.length
          ? '<div class="loadout-desc">' + x.description.map((l) => '<div>' + mcText(l) + '</div>').join('') + '</div>'
          : '') +
      '</div>';
    return '<div class="inv-section">' +
        '<div class="inv-title">Equipped Perks</div>' +
        '<div class="loadout-grid">' + perks.map((x) =>
          x.key === 'none' ? '<div class="loadout-item empty-loadout">Empty slot</div>' : itemHtml(x)).join('') + '</div>' +
      '</div>' +
      '<div class="inv-section">' +
        '<div class="inv-title">Equipped Killstreaks</div>' +
        '<div class="loadout-grid">' + ks.map((x) =>
          x.key === 'none' ? '<div class="loadout-item empty-loadout">Empty slot</div>' :
          itemHtml(x, x.interval ? ' <span class="chip">every ' + esc(x.interval) + ' kills</span>' : '')).join('') + '</div>' +
      '</div>' +
      '<div class="inv-section">' +
        '<div class="inv-title">Renown Shop Unlocks (' + renown.length + ')</div>' +
        (renown.length
          ? '<div class="chips big">' + renown.map((u) =>
              '<span class="chip">' + esc(u.name) + (typeof u.tier === 'number' ? ' ' + roman(u.tier + 1) : '') + '</span>').join('') + '</div>'
          : '<div class="empty">No renown unlocks.</div>') +
      '</div>' +
      '<div class="inv-section">' +
        '<div class="inv-title">Upgrades</div>' +
        ((p.upgrades && p.upgrades.length)
          ? '<div class="chips big">' + p.upgrades.map((u) =>
              '<span class="chip">' + esc(u.name) + '</span>').join('') + '</div>'
          : '<div class="empty">No upgrades recorded.</div>') +
      '</div>';
  }

  function renderPrestigeTab(p) {
    const hist = (p.prestigeHistory || []).slice().reverse();
    if (!hist.length) return '<div class="empty">No prestige history recorded yet.</div>';
    return '<div class="timeline">' + hist.map((h) => {
      const label = h.prestige === 0 ? 'First run' : 'Prestige ' + h.prestige;
      const date = fmtDate(h.timestamp);
      return '<div class="timeline-item">' +
        '<div class="timeline-dot"></div>' +
        '<div class="timeline-head">' +
          '<b>' + esc(label) + '</b>' +
          (date ? '<span class="muted small">' + esc(date) + '</span>' : '') +
          (h.gold ? '<span class="gold small">' + fmtGold(h.gold) + ' earned</span>' : '') +
        '</div>' +
        (h.unlocks && h.unlocks.length
          ? '<div class="chips">' + h.unlocks.map((u) =>
              '<span class="chip">' + esc(u.name) + (typeof u.tier === 'number' ? ' ' + roman(u.tier + 1) : '') + '</span>').join('') + '</div>'
          : '<div class="muted small">No unlocks recorded.</div>') +
      '</div>';
    }).join('') + '</div>';
  }

  function fmtDateTime(ms) {
    if (!ms) return '—';
    try {
      return new Date(Number(ms)).toLocaleString('en-US', { month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' });
    } catch (e) { return '—'; }
  }

  function fmtDuration(ms) {
    ms = Math.max(0, Number(ms) || 0);
    const m = Math.floor(ms / 60000);
    if (m < 60) return m + 'm';
    const h = Math.floor(m / 60);
    if (h < 24) return h + 'h ' + (m % 60) + 'm';
    const d = Math.floor(h / 24);
    return d + 'd ' + (h % 24) + 'h';
  }

  /* ---------------- Achievements + activity signals ---------------- */
  let ACH_CATALOGUE = null;
  async function loadAchievementCatalogue() {
    if (ACH_CATALOGUE) return ACH_CATALOGUE;
    try { ACH_CATALOGUE = await api('/api/achievements'); } catch (e) { ACH_CATALOGUE = { success: false, error: String(e) }; }
    return ACH_CATALOGUE;
  }

  function activitySignalsHtml(p) {
    const pr = state.presence || {};
    const hist = state.history || [];
    const pitpalSnaps = hist.filter((h) => h && h.source === 'pitpal.rocks');
    const rows = [];
    const line = (label, val, note) => {
      if (!val) return;
      rows.push('<div class="kv"><span>' + esc(label) + '</span><b>' + val + (note ? ' <span class="muted small">' + esc(note) + '</span>' : '') + '</b></div>');
    };
    if (p.lastInPit) line('Last seen in The Pit (PitPanda)', timeAgo(p.lastInPit) + ' ago', fmtDateTime(p.lastInPit));
    if (p.lastSave) line('Last saved to PitPanda', timeAgo(p.lastSave) + ' ago', fmtDateTime(p.lastSave));
    if (p.firstLogin) line('First Hypixel login', fmtDateTime(p.firstLogin), '');
    if (p.lastLogin) line('Last Hypixel login', timeAgo(p.lastLogin) + ' ago', fmtDateTime(p.lastLogin));
    if (p.lastLogout) line('Last Hypixel logout', timeAgo(p.lastLogout) + ' ago', fmtDateTime(p.lastLogout));
    if (pr.lastOnline) line('Last online (tracked here)', timeAgo(pr.lastOnline) + ' ago', fmtDateTime(pr.lastOnline));
    line('Tracked sessions here', String(pr.sessionCount || 0), pr.totalTrackedMs ? '· ' + fmtDuration(pr.totalTrackedMs) + ' online' : '');
    if (pitpalSnaps.length) {
      const sorted = pitpalSnaps.slice().sort((a, b) => (b.ts || 0) - (a.ts || 0));
      line('PitPal history snapshots', String(pitpalSnaps.length), 'latest ' + timeAgo(sorted[0].ts) + ' ago');
    }
    const pt = (p.prestigeTimes || []).filter(Boolean).slice().sort((a, b) => a - b);
    if (pt.length) line('Prestige dates (PitPanda)', String(pt.length), 'first ' + fmtDateTime(pt[0]) + ' · last ' + fmtDateTime(pt[pt.length - 1]));
    return '<div class="card" style="margin-bottom:12px"><h3>🕒 Activity signals <span class="muted small">(when this player was last around — from public data + this site’s tracking)</span></h3>' +
      (rows.length ? rows.join('') : '<div class="muted small">No activity data available yet.</div>') + '</div>';
  }

  function renderAchievementsTab(p) {
    const ach = p.achievements;
    const hasLive = !!(ach && (ach.points != null || (ach.oneTime && ach.oneTime.length) || (ach.tiered && Object.keys(ach.tiered).length)));
    let html = activitySignalsHtml(p);
    if (hasLive) {
      html += '<div class="card"><h3>🏆 Achievements <span class="muted small">(live from the Hypixel API)</span></h3>' +
        '<div class="stat-strip" style="margin-bottom:8px">' +
          miniStat('Achievement points', fmtInt(ach.points || 0)) +
          miniStat('One-time achievements unlocked', fmtInt((ach.oneTime || []).length)) +
          miniStat('Tiered achievements tracked', fmtInt(Object.keys(ach.tiered || {}).length)) +
        '</div>' +
        '<div id="achCatalogue" class="spinner">Loading Pit achievements…</div></div>';
    } else {
      html += '<div class="card"><h3>🏆 Achievements</h3>' +
        '<div class="notice">🔑 <b>Per-player achievements need a free Hypixel API key.</b> PitPanda’s public cache doesn’t include them. Add a key in <a href="#/settings">Settings</a> (or run the local Python server with a key) and refresh this player to see which achievements they’ve unlocked and their progress. Below is the full <b>Pit achievement catalogue</b> from Hypixel’s public (keyless) achievements resource — it works on every hosting option.</div>' +
        '<div id="achCatalogue" class="spinner">Loading Pit achievements…</div></div>';
    }
    return html;
  }

  async function loadAchievementsTab(p) {
    const data = await loadAchievementCatalogue();
    const el = $('#achCatalogue');
    if (!el || !el.isConnected) return;
    el.classList.remove('spinner');
    if (!data || !data.success) { el.innerHTML = '<div class="error">' + esc((data && data.error) || 'Could not load the achievement catalogue.') + '</div>'; return; }
    const ach = p.achievements;
    const hasLive = !!(ach && (ach.points != null || (ach.oneTime && ach.oneTime.length) || (ach.tiered && Object.keys(ach.tiered).length)));
    const oneUnlocked = new Set(((ach && ach.oneTime) || []).map((s) => String(s).toLowerCase()));
    const tieredLive = (ach && ach.tiered) || {};

    let html = '<div class="sim-section"><h3>Tiered Pit achievements <span class="muted small">(' + data.tiered.length + ')</span></h3>';
    html += data.tiered.map((a) => {
      const liveVal = Number(tieredLive['pit_' + a.key.toLowerCase()] != null ? tieredLive['pit_' + a.key.toLowerCase()] : (tieredLive['PIT_' + a.key] != null ? tieredLive['PIT_' + a.key] : 0)) || 0;
      let curTier = 0;
      let earned = 0;
      let next = null;
      let prevAmount = 0;
      (a.tiers || []).forEach((t) => {
        if (liveVal >= Number(t.amount || 0)) { curTier = Math.max(curTier, t.tier); earned += t.points; prevAmount = Math.max(prevAmount, Number(t.amount || 0)); }
        else if (!next) next = t;
      });
      const nextAmount = next ? Number(next.amount) : (prevAmount || 1);
      const pct = next ? Math.max(0, Math.min(100, Math.round(100 * (liveVal - prevAmount) / Math.max(nextAmount - prevAmount, 1)))) : 100;
      const desc = String(a.description || '').replace(/%%value%%/g, next ? fmtInt(next.amount) : '—');
      return '<div class="ach-row' + (hasLive && curTier > 0 ? ' unlocked' : '') + '">' +
        '<div class="ach-head"><b>' + esc(a.name) + '</b> <span class="chip">Tier ' + curTier + ' / ' + (a.tiers || []).length + '</span> <span class="chip">' + fmtInt(earned) + ' / ' + fmtInt(a.maxPoints) + ' pts</span>' +
        (hasLive ? ' <span class="muted small">progress: <b>' + fmtInt(liveVal) + '</b>' + (next ? ' / ' + fmtInt(next.amount) : ' (maxed)') + '</span>' : '') + '</div>' +
        '<div class="muted small">' + esc(desc) + '</div>' +
        (hasLive && next ? '<div class="ach-bar"><div class="ach-bar-fill" style="width:' + pct + '%"></div></div>' : '') +
        '<div class="chips" style="margin-top:4px">' + (a.tiers || []).map((t) => '<span class="chip' + (liveVal >= Number(t.amount || 0) ? ' warn' : '') + '">' + esc(fmtInt(t.amount || 0)) + ' → ' + t.points + ' pts</span>').join('') + '</div>' +
      '</div>';
    }).join('') + '</div>';

    const unlockedList = [];
    const lockedList = [];
    data.oneTime.forEach((a) => {
      const lk = a.key.toLowerCase();
      const keys = ['pit_' + lk, 'pit_' + lk.replace(/_/g, ''), lk];
      const got = hasLive && keys.some((k) => oneUnlocked.has(k));
      (got ? unlockedList : lockedList).push({ a, got });
    });
    const oneRow = (x) => '<div class="ach-row' + (x.got ? ' unlocked' : '') + '">' +
      '<div class="ach-head">' + (x.got ? '✅' : '⬜') + ' <b>' + esc(x.a.name) + '</b> <span class="chip">' + fmtInt(x.a.points) + ' pts</span>' +
      (x.a.gamePercentUnlocked != null ? '<span class="muted small">' + (Math.round(Number(x.a.gamePercentUnlocked) * 10) / 10) + '% of Pit players have it</span>' : '') + '</div>' +
      '<div class="muted small">' + esc(x.a.description || '') + '</div></div>';
    html += '<div class="sim-section"><h3>One-time Pit achievements <span class="muted small">(' + data.oneTime.length + (hasLive ? ' · ' + unlockedList.length + ' unlocked by this player' : '') + ')</span></h3>';
    if (hasLive && unlockedList.length) html += '<h4 style="margin:6px 0 4px">✅ Unlocked (' + unlockedList.length + ')</h4>' + unlockedList.map(oneRow).join('');
    html += '<details' + (hasLive && unlockedList.length ? '' : ' open') + '><summary>' + (hasLive ? 'Not unlocked yet' : 'All one-time Pit achievements') + ' (' + lockedList.length + ') — click to expand</summary>' + lockedList.map(oneRow).join('') + '</details></div>';
    html += '<div class="muted small">Source: Hypixel public achievements resource (keyless) · ' + esc(data.source || '') + ' · catalogue max: ' + fmtInt(data.totalPoints || 0) + ' points. ' +
      (hasLive ? 'Player values from the Hypixel API.' : 'Add a Hypixel API key in Settings to check this player’s unlocks.') + '</div>';
    el.innerHTML = html;
  }

  function renderSessionsTab(p) {
    const pr = state.presence || {};
    const sessions = pr.sessions || [];
    const head = '<div class="stat-strip" style="margin-bottom:16px">' +
      miniStat('Sessions tracked', String(pr.sessionCount || 0)) +
      miniStat('Total tracked online', fmtDuration(pr.totalTrackedMs || 0)) +
      miniStat('Last online', pr.lastOnline ? timeAgo(pr.lastOnline) + ' ago' : '—') +
      miniStat('Currently', pr.online ? 'Online' : 'Offline') +
    '</div>';
    const note = '<p class="muted small">Sessions are recorded whenever this server sees the player online — on lookups and via the background poller. ' +
      'Hypixel does not expose login history, so sessions from before tracking started can\'t be recovered.</p>';
    if (!sessions.length) {
      return head + note + '<div class="empty">No sessions recorded yet. The poller checks tracked players every few minutes (see <code>--poll-interval</code>).</div>';
    }
    const rows = sessions.map((s) =>
      '<tr>' +
        '<td>' + fmtDateTime(s.start) + '</td>' +
        '<td>' + (s.ongoing ? '<span class="chip">ongoing</span>' : fmtDateTime(s.end)) + '</td>' +
        '<td>' + fmtDuration(s.duration) + '</td>' +
        '<td class="muted small">' + esc(s.source || '') + '</td>' +
      '</tr>').join('');
    return activitySignalsHtml(p) + head + note +
      '<div class="table-wrap"><table class="lb"><thead><tr><th>Started</th><th>Ended</th><th>Duration</th><th>Source</th></tr></thead><tbody>' +
      rows + '</tbody></table></div>';
  }

  function openTabForPlayer(p, tab) {
    state.activeTab = tab;
    $$('#playerTabs .tab').forEach((b) => b.classList.toggle('active', b.dataset.tab === tab));
    renderPlayerTab(p);
  }

  /* Render a face (8x8 head) and a full body PNG from a raw skin data-URL on a canvas.
     Used for historical skins returned by the Worker backend, which sends raw skin textures. */
  function skinFaceDataUrl(img) {
    const c = document.createElement('canvas'); c.width = 64; c.height = 64;
    const x = c.getContext('2d'); x.imageSmoothingEnabled = false;
    x.drawImage(img, 8, 8, 8, 8, 0, 0, 64, 64);
    if (img.width >= 64 && img.height >= 64) x.drawImage(img, 40, 8, 8, 8, 0, 0, 64, 64);
    return c.toDataURL('image/png');
  }
  function skinBodyDataUrl(img) {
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
  function skinRenderDataUrls(skinUrl) {
    return new Promise((resolve) => {
      const img = new Image();
      img.onload = () => {
        try { resolve({ face: skinFaceDataUrl(img), body: skinBodyDataUrl(img) }); }
        catch (e) { resolve({ face: skinUrl, body: skinUrl }); }
      };
      img.onerror = () => resolve({ face: skinUrl, body: skinUrl });
      img.src = skinUrl;
    });
  }

  async function loadSkinHistory(p) {
    const el = $('#skinHistBody');
    if (!el) return;
    let res = null;
    let lastErr = '';
    for (let attempt = 0; attempt < 3; attempt++) {
      try {
        const r = await fetch('/api/skinhistory/' + encodeURIComponent(p.uuid), { headers: { 'Accept': 'application/json' } });
        res = await r.json();
        break;
      } catch (err) {
        lastErr = String(err);
        if (attempt < 2) await new Promise((resolve) => setTimeout(resolve, 800));
      }
    }
    if (!el.isConnected) return;
    el.classList.remove('spinner');
    if (!res || !res.success) {
      const msg = (res && res.error) ? res.error : ('Could not reach the local server (' + lastErr + '). Make sure python server.py is still running.');
      el.innerHTML = '<div class="error">' + esc(msg) + ' <button class="btn ghost sm" id="skinHistRetry" data-help="Try loading the skin history again.">Retry</button></div>';
      const btn = $('#skinHistRetry');
      if (btn) btn.onclick = () => { el.innerHTML = '<div class="spinner">Loading skin history…</div>'; loadSkinHistory(p); };
      return;
    }
    const skins = res.skins || [];
    const names = res.names || [];
    for (const s of skins) {
      if ((!s.bodyUrl || !s.faceUrl) && s.skinUrl) {
        const imgs = await skinRenderDataUrls(s.skinUrl);
        if (!s.bodyUrl) s.bodyUrl = imgs.body;
        if (!s.faceUrl) s.faceUrl = imgs.face;
      }
    }
    if (!skins.length) { el.innerHTML = '<div class="empty">No skin history could be retrieved.</div>'; return; }
    const asc = skins.slice().sort((a, b) => (a.firstSeen || a.changedAt || 0) - (b.firstSeen || b.changedAt || 0));
    const now = Date.now();
    const durByHash = {};
    asc.forEach((s, i) => {
      const start = s.firstSeen || s.changedAt;
      const next = asc[i + 1];
      const end = next ? (next.firstSeen || next.changedAt) : (s.active ? now : (s.lastSeen || now));
      if (start && end && end > start) durByHash[s.hash] = end - start;
    });
    const cards = skins.map((s) => {
      const start = s.firstSeen || s.changedAt;
      const dur = durByHash[s.hash];
      return '<div class="skin-hist-card' + (s.active ? ' active' : '') + '">' +
        '<div class="skin-hist-stage">' +
          '<img src="' + s.bodyUrl + '" alt="Skin render" onerror="this.style.display=\'none\'">' +
          '<img class="skin-hist-face" src="' + s.faceUrl + '" alt="Face" onerror="this.style.display=\'none\'">' +
        '</div>' +
        '<div class="skin-hist-info">' +
          '<div class="skin-hist-title">' +
            (s.active ? '<span class="chip">current</span>' : '') +
            (s.model ? '<span class="chip">' + esc(s.model) + '</span>' : '') +
            '<span class="muted small">' + esc(String(s.hash || '').slice(0, 12)) + '…</span>' +
          '</div>' +
          '<div class="kv"><span>First seen</span><b>' + (start ? fmtDateTime(start) + ' (' + timeAgo(start) + ' ago)' : '—') + '</b></div>' +
          (s.changedAt ? '<div class="kv"><span>Applied / changed</span><b>' + fmtDateTime(s.changedAt) + '</b></div>' : '') +
          '<div class="kv"><span>Last seen</span><b>' + (s.active ? 'currently worn' : (s.lastSeen ? fmtDateTime(s.lastSeen) : '—')) + '</b></div>' +
          (dur ? '<div class="kv"><span>Estimated time worn</span><b>' + fmtDuration(dur) + '</b></div>' : '') +
          '<div class="kv"><span>Sources</span><b>' + (s.sources || []).map((x) => '<span class="chip">' + esc(x) + '</span>').join(' ') + '</b></div>' +
          '<div class="modal-actions"><a class="btn ghost sm" href="' + s.skinUrl + '" download="skin-' + esc(String(s.hash || '').slice(0, 12)) + '.png">⬇ Download skin</a></div>' +
        '</div>' +
      '</div>';
    }).join('');
    const namesHtml = names.length
      ? '<div class="inv-section" style="margin-top:18px"><div class="inv-title">Name History</div>' +
        '<div class="table-wrap"><table class="lb"><thead><tr><th>Name</th><th>Changed</th><th>Sources</th></tr></thead><tbody>' +
        names.map((n) => '<tr><td><b>' + esc(n.name) + '</b></td><td>' + (n.changedAt ? fmtDateTime(n.changedAt) : '—') + '</td>' +
          '<td class="muted small">' + esc((n.sources || []).join(', ')) + '</td></tr>').join('') +
        '</tbody></table></div></div>'
      : '';
    const prov = res.providers || {};
    const activeSkin = skins.find((s) => s.active) || {};
    const srcSet = new Set();
    skins.forEach((s) => (s.sources || []).forEach((x) => srcSet.add(x)));
    names.forEach((n) => (n.sources || []).forEach((x) => srcSet.add(x)));
    const usedCount = (prov.used && prov.used.length) ? prov.used.length : srcSet.size;
    const failedCount = (prov.failed || []).length;
    el.innerHTML =
      '<div class="stat-strip" style="margin-bottom:16px">' +
        miniStat('Skins found', String(skins.length)) +
        miniStat('Current model', esc(activeSkin.model || '—')) +
        miniStat('Names found', String(names.length)) +
        miniStat('Sources', String(usedCount) + (failedCount ? ' (+' + failedCount + ' down)' : '')) +
      '</div>' +
      '<p class="muted small">Aggregated from Crafty.gg, names.amplitudes.me, Mineskin, MinecraftAPI.net, MCProfiles, PitPal (name history), NameMC (when reachable), Mojang\'s session server and this server\'s own observations. ' +
      'Mojang publishes no skin history, so dates are when a source first saw a skin and "time worn" is an estimate. Skin creators are not published by these APIs.</p>' +
      '<div class="skin-hist-grid">' + cards + '</div>' +
      namesHtml +
      ((prov.failed || []).length ? '<p class="muted small">Some sources were unavailable: ' + esc(prov.failed.join(', ')) + '</p>' : '');
  }

  function renderItemHistoryTab(p) {
    const hist = state.itemHistory || {};
    const inv = p.inventories || {};
    const items = [];
    const seenKeys = new Set();
    Object.keys(inv).forEach((loc) => (inv[loc] || []).forEach((it) => {
      if (!it) return;
      const k = itemKey(it);
      if (seenKeys.has(k)) return;
      seenKeys.add(k);
      items.push(it);
    }));
    if (!items.length) return '<div class="empty">No items in this player\'s inventories.</div>';
    items.sort((a, b) => ((b.nonce != null) ? 1 : 0) - ((a.nonce != null) ? 1 : 0));
    return '<p class="muted small">Every item is tracked: <b>mystic items</b> by their unique nonce (ownership changes + modifications), <b>regular items</b> by item type per player (first/last seen + count/lore changes). Click any item to open its history passport.</p>' +
      '<div class="table-wrap"><table class="lb"><thead><tr><th>Item</th><th>Key</th><th>Owners</th><th>Flags</th><th>First seen</th></tr></thead><tbody>' +
      items.map((m) => {
        const key = itemKey(m);
        const h = hist[key] || {};
        const mode = modeFor(key);
        const plain = (m.nonce === null || m.nonce === undefined || m.nonce === '');
        const flags = [];
        if (h.traded) flags.push('<span class="chip warn">traded</span>');
        if (h.changed) flags.push('<span class="chip">modified</span>');
        if (h.previousOwners && h.previousOwners.length) {
          flags.push('<span class="chip warn">' + (plain ? 'also seen on ' : 'previously: ') + h.previousOwners.map((o) => playerNameHtml(o.uuid, o.name, mode)).join(', ') + '</span>');
        }
        const keyCell = mode === 'obf' ? obfBlocks(6)
          : (plain ? '<span class="owner-tag">' + esc(key) + '</span>' : '<code>' + esc(key) + '</code>');
        return '<tr>' +
          '<td><a href="#/item/' + encodeURIComponent(key) + '">' + mcText(m.name) + '</a> <span class="muted small">' + esc(LOC_LABELS[m.location] || '') + (plain ? ' · regular item' : '') + '</span></td>' +
          '<td>' + keyCell + '</td>' +
          '<td>' + esc(h.ownersCount || 1) + '</td>' +
          '<td>' + (flags.join(' ') || '<span class="muted small">clean</span>') + ' ' + modeButtonHtml(key) + '</td>' +
          '<td>' + (h.firstSeen ? timeAgo(h.firstSeen) + ' ago' : '—') + '</td>' +
        '</tr>';
      }).join('') + '</tbody></table></div>';
  }

  function renderAllStats(p) {
    return STAT_GROUPS.map((group) => {
      const cells = group.keys.map((key) => {
        const v = statValue(p, key);
        return '<div class="stat-cell"><span class="sc-label">' + esc(STAT_LABELS[key] || key) + '</span>' +
          '<span class="sc-value">' + esc(fmtStat(key, v)) + '</span></div>';
      }).join('');
      return '<div class="stat-group"><h4>' + esc(group.title) + '</h4><div class="stat-grid">' + cells + '</div></div>';
    }).join('');
  }

  /* ---------------- Compare ---------------- */
  async function renderCompare(app, query) {
    const a = query.get('a') || '';
    const b = query.get('b') || '';
    app.innerHTML =
      '<div class="card">' +
        '<h2>⚖ Compare Players</h2>' +
        '<p class="muted small">Put two Pit players head-to-head. Stats come from cache or are fetched live.</p>' +
        '<form id="cmpForm" class="inline-form" autocomplete="off">' +
          '<input id="cmpA" placeholder="Player A" value="' + esc(a) + '">' +
          '<input id="cmpB" placeholder="Player B" value="' + esc(b) + '">' +
          '<button class="btn" type="submit">Compare</button>' +
        '</form>' +
        '<div id="cmpResults"></div>' +
      '</div>';
    $('#cmpForm').onsubmit = (e) => {
      e.preventDefault();
      const va = $('#cmpA').value.trim(), vb = $('#cmpB').value.trim();
      if (va && vb) location.hash = '#/compare?a=' + encodeURIComponent(va) + '&b=' + encodeURIComponent(vb);
    };
    if (!a || !b) {
      $('#cmpResults').innerHTML = '<div class="empty">Enter two players to compare.</div>';
      return;
    }
    $('#cmpResults').innerHTML = '<div class="spinner">Loading both players…</div>';
    const results = await Promise.all([
      api('/api/player/' + encodeURIComponent(a)),
      api('/api/player/' + encodeURIComponent(b))
    ]);
    const ra = results[0], rb = results[1];
    if (!ra.success || !rb.success) {
      const errs = [];
      if (!ra.success) errs.push(a + ': ' + ra.error);
      if (!rb.success) errs.push(b + ': ' + rb.error);
      $('#cmpResults').innerHTML = '<div class="error">' + errs.map(esc).join('<br>') + '</div>';
      return;
    }
    renderCompareResults($('#cmpResults'), ra.data, rb.data);
  }

  function renderCompareResults(el, A, B) {
    const keys = ['prestige', 'level', 'kills', 'deaths', 'kdr', 'kadr', 'assists', 'highestStreak', 'damageDealt', 'damageRatio', 'lifetimeGold', 'gold', 'xp', 'playtime', 'renown', 'tierThrees', 'bountiesClaimed', 'contracts', 'gapples', 'gheads', 'soups', 'leftClicks', 'blocksBroken', 'wheatFarmed', 'bounty'];
    const mode = state.displayMode;
    const head = (p) =>
      '<a class="cmp-head" href="#/players/' + encodeURIComponent(p.uuid) + '">' +
        (mode === 'names' ? avatarHtml(p.uuid, 'sm', p.isDemo, 64) : '<div class="avatar sm demo">' + (mode === 'tags' ? '🏷' : '👤') + '</div>') +
        '<div><div class="pc-name">' + (mode === 'names' ? mcText(p.formattedName)
          : (mode === 'tags' ? '<span class="owner-tag">' + esc(tagFor(p.uuid)) + '</span>' : obfBlocks(8))) + '</div>' +
        '<div class="pc-meta">' + mcText(p.formattedLevel) + ' · ' + fmtGold(p.gold) + '</div></div>' +
      '</a>';
    const rows = keys.map((key) => {
      const va = Number(statValue(A, key) || 0), vb = Number(statValue(B, key) || 0);
      const aw = va > vb, bw = vb > va;
      return '<tr>' +
        '<td class="cmp-val' + (aw ? ' win' : '') + '">' + esc(fmtStat(key, statValue(A, key))) + '</td>' +
        '<td class="cmp-label">' + esc(STAT_LABELS[key] || key) + '</td>' +
        '<td class="cmp-val' + (bw ? ' win' : '') + '">' + esc(fmtStat(key, statValue(B, key))) + '</td>' +
      '</tr>';
    }).join('');
    el.innerHTML =
      '<div class="cmp-heads">' + head(A) + '<span class="cmp-vs">VS</span>' + head(B) + '</div>' +
      '<div class="table-wrap"><table class="lb cmp-table">' +
        '<thead><tr><th style="text-align:right">' + (mode === 'names' ? esc(A.name) : (mode === 'tags' ? esc(tagFor(A.uuid)) : '██████')) + '</th><th style="text-align:center">Stat</th><th>' + (mode === 'names' ? esc(B.name) : (mode === 'tags' ? esc(tagFor(B.uuid)) : '██████')) + '</th></tr></thead>' +
        '<tbody>' + rows + '</tbody>' +
      '</table></div>';
  }

  /* ---------------- Leaderboard ---------------- */
  async function renderLeaderboard(app, query) {
    const scope = query.get('scope') === 'global' ? 'global' : 'local';
    if (scope === 'local' && state.info && state.info.static) {
      location.hash = '#/leaderboard?scope=global&stat=' + encodeURIComponent(query.get('stat') || 'kills');
      return;
    }
    const statsList = scope === 'global' ? GLOBAL_LB_STATS : LB_STATS;
    let stat = query.get('stat') || 'kills';
    if (statsList.indexOf(stat) === -1) stat = 'kills';
    const page = Math.max(1, parseInt(query.get('page') || '1', 10) || 1);
    let perPage = parseInt(query.get('per_page') || '25', 10) || 25;
    if ([25, 50, 100].indexOf(perPage) === -1) perPage = 25;
    const scopeParam = (scope === 'global' ? 'scope=global&' : '') + (perPage !== 25 ? 'per_page=' + perPage + '&' : '');

    const groupedOptions = (() => {
      const used = new Set();
      let html = '';
      LB_GROUPS.forEach((g) => {
        const items = g[1].filter((s) => statsList.indexOf(s) !== -1);
        if (!items.length) return;
        items.forEach((s) => used.add(s));
        html += '<optgroup label="' + esc(g[0]) + '">' + items.map((s) =>
          '<option value="' + s + '"' + (s === stat ? ' selected' : '') + '>' + esc(STAT_LABELS[s] || s) + '</option>').join('') + '</optgroup>';
      });
      const rest = statsList.filter((s) => !used.has(s));
      if (rest.length) {
        html += '<optgroup label="Other">' + rest.map((s) =>
          '<option value="' + s + '"' + (s === stat ? ' selected' : '') + '>' + esc(STAT_LABELS[s] || s) + '</option>').join('') + '</optgroup>';
      }
      return html;
    })();

    app.innerHTML =
      '<div class="card">' +
        '<h2>Leaderboards</h2>' +
        '<p class="muted small">' + (scope === 'global'
          ? 'Live global leaderboard from PitPanda\'s public API — 100 players per page. Press <b>Next</b>, jump to any page (ranks go into the hundreds of thousands), or use <b>Find a player’s rank</b> to look up anyone by name.'
          : 'Computed from players cached on this server. Look up more players to fill them out, or switch to the global leaderboard.') + '</p>' +
        '<div class="lb-controls">' +
          '<div class="scope-toggle">' +
            '<a class="btn ' + (scope === 'local' ? '' : 'ghost') + ' sm" data-help="Show the leaderboard built from players looked up on this server." href="#/leaderboard?' + (perPage !== 25 ? 'per_page=' + perPage + '&' : '') + 'stat=' + encodeURIComponent(stat) + '">Local cache</a>' +
            '<a class="btn ' + (scope === 'global' ? '' : 'ghost') + ' sm" data-help="Show the global top 100 for this stat from PitPanda\'s public leaderboard API." href="#/leaderboard?scope=global&' + (perPage !== 25 ? 'per_page=' + perPage + '&' : '') + 'stat=' + encodeURIComponent(stat) + '">🌍 Global (PitPanda)</a>' +
          '</div>' +
          '<label class="muted small">Category &amp; stat:</label>' +
          '<select id="lbStat" data-help="Choose a leaderboard category (Combat, Economy, Items & Resources, Activity & Misc) and the stat to rank by.">' + groupedOptions + '</select>' +
          '<label class="muted small">Per page:</label>' +
          '<select id="lbPerPage" data-help="How many rows to show per page: 25, 50 or 100.">' +
            [25, 50, 100].map((n) => '<option value="' + n + '"' + (n === perPage ? ' selected' : '') + '>' + n + ' rows</option>').join('') +
          '</select>' +
          '<span id="lbCount" class="muted small"></span>' +
        '</div>' +
        '<div class="lb-find">' +
          '<input id="lbFindInput" type="text" placeholder="Find a player’s rank — IGN or UUID…" autocomplete="off" data-help="Type any player name or UUID to look up their global rank for the selected stat (works for any rank, not just the top 100). Uses PitPal rank positions and a PitPanda page search as fallback.">' +
          '<button class="btn ghost sm" id="lbFindBtn" type="button" data-help="Look up this player’s global rank for the selected stat.">🔎 Find rank</button>' +
        '</div>' +
        '<div id="lbPlayerResult"></div>' +
        '<div id="lbBody" class="spinner">Loading…</div>' +
      '</div>';

    $('#lbStat').onchange = (e) => {
      location.hash = '#/leaderboard?' + scopeParam + 'stat=' + encodeURIComponent(e.target.value);
    };
    $('#lbPerPage').onchange = (e) => {
      const pp = e.target.value;
      location.hash = '#/leaderboard?' + (scope === 'global' ? 'scope=global&' : '') + (pp !== '25' ? 'per_page=' + pp + '&' : '') + 'stat=' + encodeURIComponent(stat) + '&page=1';
    };

    let res;
    try {
      res = await api('/api/leaderboard?stat=' + encodeURIComponent(stat) + '&page=' + page + '&per_page=' + perPage + (scope === 'global' ? '&scope=global' : ''));
    } catch (err) {
      $('#lbBody').innerHTML = '<div class="error">Could not load leaderboard: ' + esc(err) + '</div>';
      return;
    }
    const body = $('#lbBody');
    body.classList.remove('spinner');
    if (!res.success) {
      body.innerHTML = '<div class="error">' + esc(res.error || 'Could not load leaderboard.') + ' <button class="btn ghost sm" id="lbRetry" type="button" data-help="Try loading this leaderboard page again.">Retry</button></div>';
      const rb = $('#lbRetry');
      if (rb) rb.onclick = () => route();
      return;
    }
    const startRank = res.startRank || ((page - 1) * perPage + 1);
    const isGlobal = scope === 'global';
    const hasMore = isGlobal ? (res.hasMore !== undefined ? !!res.hasMore : res.rows.length === perPage) : (startRank + res.rows.length - 1 < res.total);
    const totalPages = isGlobal ? null : Math.max(1, Math.ceil(res.total / perPage));
    $('#lbCount').textContent = isGlobal
      ? (res.rows.length
          ? 'Page ' + page + ' · ranks ' + startRank + '–' + (startRank + res.rows.length - 1) + ' · 100 players per page'
          : 'Page ' + page + ' · no players on this page')
      : res.total + ' cached player' + (res.total === 1 ? '' : 's') + ' with this stat';
    const baseHash = '#/leaderboard?' + scopeParam + 'stat=' + encodeURIComponent(stat) + '&page=';

    // ---- Find a player's rank (works for ANY rank, not just the top 100) ----
    const runFindRank = async () => {
      const input = $('#lbFindInput');
      const out = $('#lbPlayerResult');
      if (!input || !out) return;
      const ident = input.value.trim();
      if (!ident) { out.innerHTML = '<div class="error">Type a player name or UUID first.</div>'; return; }
      out.innerHTML = '<div class="spinner">Looking up ' + esc(ident) + '’s ' + esc(STAT_LABELS[stat] || stat) + ' rank…</div>';
      let r;
      try {
        r = await api('/api/leaderboard/player?ident=' + encodeURIComponent(ident) + '&stat=' + encodeURIComponent(stat));
      } catch (err) {
        r = { success: false, error: String(err) };
      }
      if (!r.success) { out.innerHTML = '<div class="error">' + esc(r.error || 'Could not look up that player.') + '</div>'; return; }
      const rk = r.rank;
      const label = STAT_LABELS[stat] || stat;
      const pos = r.positions || [];
      const nameHtml = state.displayMode === 'names' ? mcText(r.formattedName || r.name || ident) : ownerLinkHtml(r.uuid, r.name || ident, state.displayMode, false);
      let html = '<div class="lb-rank-card">' +
        '<div class="lb-rank-head">' +
          '<a href="#/players/' + encodeURIComponent(r.uuid) + '"><b>' + nameHtml + '</b></a>' +
          '<span class="muted small">' + esc(label) + ': <b>' + esc(fmtStat(stat, r.value)) + '</b></span>' +
          (rk && rk.rank ? '<span class="chip warn">🌍 Global rank #' + fmtInt(rk.rank) + '</span>' : '') +
          (rk && rk.source ? '<span class="muted small">source: ' + esc(rk.source) + '</span>' : '') +
        '</div>';
      if (!rk || !rk.rank) {
        html += '<div class="muted small">' + esc(r.note || 'Global rank for this stat was not found in the rank sources (the player may be unranked for it, or the stat has no public global ranking).') + '</div>';
      } else {
        html += '<div class="muted small">' + esc(label) + ' global rank <b>#' + fmtInt(rk.rank) + '</b> (value ' + esc(fmtStat(stat, rk.value)) + ')' +
          (r.trackedPlayers ? ' · rank sources index up to ~' + fmtInt(r.trackedPlayers) + '+ players' : '') + '.</div>';
      }
      if (pos.length) {
        const sorted = pos.slice().sort((a, b) => (a.rank || 9999999) - (b.rank || 9999999));
        html += '<details class="sbs-table-wrap" style="margin-top:6px"><summary>All ' + pos.length + ' tracked global ranks for this player (best first)</summary>' +
          '<div class="table-wrap"><table class="lb"><thead><tr><th>Stat</th><th>Rank</th><th class="val">Value</th></tr></thead><tbody>' +
          sorted.map((p) => '<tr><td>' + esc(p.label || p.type) + '</td><td class="rank">#' + fmtInt(p.rank) + '</td><td class="val">' + esc(p.value == null ? '—' : (p.type === 'playtime' ? fmtPlaytime(p.value) + ' (' + fmtInt(p.value) + ' min)' : fmtInt(p.value))) + '</td></tr>').join('') +
          '</tbody></table></div></details>';
      }
      html += '<div class="tool-actions"><a class="btn ghost sm" href="#/players/' + encodeURIComponent(r.uuid) + '">Open profile →</a>' +
        '<button class="btn ghost sm" type="button" id="lbRankClear" data-help="Hide this rank result.">Clear</button></div></div>';
      out.innerHTML = html;
      const clr = $('#lbRankClear');
      if (clr) clr.onclick = () => { out.innerHTML = ''; };
    };
    const findBtn = $('#lbFindBtn');
    if (findBtn) findBtn.onclick = runFindRank;
    const findInput = $('#lbFindInput');
    if (findInput) findInput.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); runFindRank(); } };

    if (!res.rows.length) {
      body.innerHTML = '<div class="empty">' + (isGlobal
        ? 'No players on page ' + page + ' — the global leaderboard ends before rank ' + startRank + '. <a href="' + baseHash + Math.max(1, page - 1) + '">← Go back to page ' + Math.max(1, page - 1) + '</a>'
        : 'No cached players have this stat yet.') + '</div>';
      return;
    }
    const rows = res.rows.map((r, i) =>
      '<tr>' +
        '<td class="rank">#' + fmtInt(r.rank || (startRank + i)) + '</td>' +
        '<td>' + (state.displayMode === 'names'
          ? '<a href="#/players/' + encodeURIComponent(r.uuid) + '">' + (isGlobal ? mcText(r.formattedName || r.name) : esc(r.name)) + '</a>'
          : ownerLinkHtml(r.uuid, r.name, state.displayMode, false)) + '</td>' +
        '<td class="val">' + esc(fmtStat(stat, r.value)) + '</td>' +
      '</tr>').join('');
    const pager =
      '<div class="pager">' +
        '<button class="btn ghost sm" id="prevPage"' + (page <= 1 ? ' disabled' : '') + ' data-help="Go to the previous page of the leaderboard.">← Prev</button>' +
        '<span class="muted small">Page ' + page + (isGlobal ? '' : ' of ' + totalPages) + '</span>' +
        '<button class="btn ghost sm" id="nextPage"' + (hasMore ? '' : ' disabled') + ' data-help="Load the next page — global pages load on demand from PitPanda, so you can keep going past the top 100.">Next →</button>' +
        (isGlobal
          ? '<span class="lb-jump"><input id="lbJumpPage" type="number" min="1" placeholder="page #" data-help="Jump to any leaderboard page (each page = 100 players; e.g. page 50 = ranks 4,901–5,000)."><button class="btn ghost sm" id="lbJumpBtn" type="button" data-help="Load that page of the global leaderboard.">Go</button></span>'
          : '') +
      '</div>';
    const staleNote = isGlobal && (res.stale || res.fallback)
      ? '<div class="notice" style="margin-bottom:8px">⚠ ' + (res.fallback
          ? 'PitPanda was rate-limited — showing the top 100 from <b>' + esc(res.fallback) + '</b> instead.'
          : 'PitPanda rate-limited this request — showing a cached copy' + (res.cachedAt ? ' from ' + timeAgo(res.cachedAt) + ' ago' : '') + '. It refreshes automatically once PitPanda allows requests again.') + '</div>'
      : '';
    body.innerHTML = staleNote +
      '<div class="table-wrap"><table class="lb">' +
        '<thead><tr><th>Rank</th><th>Player</th><th class="val">' + esc(STAT_LABELS[stat] || stat) + '</th></tr></thead>' +
        '<tbody>' + rows + '</tbody>' +
      '</table></div>' + pager;
    const prev = $('#prevPage'), next = $('#nextPage');
    if (prev) prev.onclick = () => { if (page > 1) location.hash = baseHash + (page - 1); };
    if (next) next.onclick = () => { if (hasMore) location.hash = baseHash + (page + 1); };
    const jumpBtn = $('#lbJumpBtn'), jumpInput = $('#lbJumpPage');
    const doJump = () => {
      const p = Math.max(1, parseInt(jumpInput && jumpInput.value, 10) || 1);
      location.hash = baseHash + p;
    };
    if (jumpBtn) jumpBtn.onclick = doJump;
    if (jumpInput) jumpInput.onkeydown = (e) => { if (e.key === 'Enter') { e.preventDefault(); doJump(); } };
  }

  /* ---------------- Item search ---------------- */
  function itemCard(it) {
    const key = 'n' + (it.nonce || it.uuid || '');
    const mode = modeFor(key);
    const lore = (it.lore || []).map((l) => '<div>' + mcText(l) + '</div>').join('');
    const chips = (it.enchants || []).map((e) =>
      '<span class="chip">' + esc(String(e.key || '').replace(/_/g, ' ')) + (e.tier ? ' ' + esc(roman(e.tier)) : '') + '</span>').join('');
    const meta = [];
    const loc = LOC_LABELS[it.location] || it.location || '';
    if (loc) meta.push(esc(loc));
    const nt = nonceText(it.nonce, mode);
    if (nt) meta.push(nt);
    return '<div class="item-card">' +
      '<div class="ic-head">' +
        '<div class="tex-box sm">' + itemImgHtml(it) + '</div>' +
        '<div class="ic-name">' + mcText(it.name) + '</div>' +
      '</div>' +
      (chips ? '<div class="chips">' + chips + '</div>' : '') +
      '<div class="ic-lore">' + lore + '</div>' +
      '<div class="ic-foot">' +
        '<span>' + ownerLinkHtml(it.uuid, it.player, mode, true) + '</span>' +
        '<span>' + meta.join(' · ') + '</span>' +
      '</div>' +
      '<div class="ic-actions">' +
        '<a class="btn ghost sm" href="#/item/' + encodeURIComponent(it.key || itemKey(it)) + '" data-help="Open this item\'s history passport: first/last seen, ownership or state changes, and every player seen with it.">📜 Item history</a>' +
        modeButtonHtml(key) +
      '</div>' +
    '</div>';
  }

  async function renderItems(app, query) {
    const q = query.get('q') || '';
    const itemType = query.get('type') || '';
    const tier = query.get('tier') || '';
    const typeOpts = [['', 'Any type'], ['sword', 'Sword'], ['bow', 'Bow'], ['pants', 'Pants'], ['other', 'Other']];
    const tierOpts = [['', 'Any tier'], ['1', 'Tier I+'], ['2', 'Tier II+'], ['3', 'Tier III']];
    app.innerHTML =
      '<div class="card">' +
        '<h2>Mystic Item Search</h2>' +
        '<p class="muted small">Search cached mystic items by enchant, item name, or owner. Only players who have been looked up on this server are indexed.</p>' +
        '<form id="itemSearchForm" autocomplete="off">' +
          '<div class="inline-form" style="margin-bottom:4px">' +
            '<input id="itemSearchInput" placeholder="e.g. gamble, sweaty, perun, mystic sword" value="' + esc(q) + '">' +
            '<button class="btn" type="submit">Search</button>' +
          '</div>' +
          '<div class="item-filters">' +
            '<select id="itemType">' + typeOpts.map((o) =>
              '<option value="' + o[0] + '"' + (o[0] === itemType ? ' selected' : '') + '>' + o[1] + '</option>').join('') + '</select>' +
            '<select id="itemTier">' + tierOpts.map((o) =>
              '<option value="' + o[0] + '"' + (o[0] === tier ? ' selected' : '') + '>' + o[1] + '</option>').join('') + '</select>' +
          '</div>' +
        '</form>' +
        '<div id="itemResults" class="spinner">Loading…</div>' +
      '</div>';

    const apply = () => {
      const v = $('#itemSearchInput').value.trim();
      const t = $('#itemType').value;
      const tr = $('#itemTier').value;
      const params = new URLSearchParams();
      if (v) params.set('q', v);
      if (t) params.set('type', t);
      if (tr) params.set('tier', tr);
      const qs = params.toString();
      location.hash = '#/items' + (qs ? '?' + qs : '');
    };
    $('#itemSearchForm').onsubmit = (e) => { e.preventDefault(); apply(); };
    $('#itemType').onchange = apply;
    $('#itemTier').onchange = apply;

    let res;
    try {
      res = await api('/api/items?q=' + encodeURIComponent(q) + '&type=' + encodeURIComponent(itemType) + '&tier=' + encodeURIComponent(tier));
    } catch (err) {
      $('#itemResults').innerHTML = '<div class="error">Could not load items: ' + esc(err) + '</div>';
      return;
    }
    const el = $('#itemResults');
    el.classList.remove('spinner');
    if (!res.success) { el.innerHTML = '<div class="error">' + esc(res.error || 'Failed to load items') + '</div>'; return; }
    if (!res.items.length) {
      el.innerHTML = '<div class="empty">No mystic items matched' + (q ? ' “' + esc(q) + '”' : '') +
        '. Look up a player first, or try another search.</div>';
      return;
    }
    el.innerHTML =
      '<div class="muted small">' + res.count + ' item' + (res.count === 1 ? '' : 's') + (q ? ' matching “' + esc(q) + '”' : '') + '</div>' +
      '<div class="item-grid">' + res.items.map(itemCard).join('') + '</div>';
  }

  /* ---------------- Item tracking ---------------- */
  function eventBadge(type) {
    const map = {
      first_seen: ['First seen', 'ev-first'],
      owner_change: ['Owner changed', 'ev-owner'],
      state_change: ['Item changed', 'ev-state']
    };
    const m = map[type] || [type, ''];
    return '<span class="ev-badge ' + m[1] + '">' + m[0] + '</span>';
  }

  function diffLore(prevState, state) {
    const prev = (prevState && prevState.lore) || [];
    const cur = (state && state.lore) || [];
    return {
      added: cur.filter((l) => prev.indexOf(l) === -1),
      removed: prev.filter((l) => cur.indexOf(l) === -1)
    };
  }

  function parseLoreInfo(state) {
    const lore = (state && state.lore) || [];
    const info = { name: (state && state.name) || '', lives: null, enchants: [], other: [] };
    const seen = new Set();
    lore.forEach((raw) => {
      const plain = String(raw).replace(/\u00a7./g, '').trim();
      if (!plain) return;
      let m = plain.match(/^Lives:\s*(\d+)\s*\/\s*(\d+)/i);
      if (m) { info.lives = m[1] + '/' + m[2]; return; }
      m = plain.match(/^(.*?)\s+(III|II|IV|V|I)$/);
      if (m) {
        const nm = m[1].replace(/^RARE!\s*/i, '').replace(/!$/, '').trim();
        const key = nm.toLowerCase();
        if (key && !seen.has(key)) {
          seen.add(key);
          info.enchants.push({ name: nm, rare: /RARE!/.test(m[1]), tier: m[2] });
        }
        return;
      }
      if (/^(Tier:|Nonce:|As strong as|Kept on death|Requires )/i.test(plain)) info.other.push(plain);
    });
    return info;
  }

  const ROMAN_INDEX = { I: 1, II: 2, III: 3, IV: 4, V: 5 };

  function parseLivesStr(s) {
    const m = String(s || '').match(/^(\d+)\/(\d+)$/);
    return m ? { cur: Number(m[1]), max: Number(m[2]) } : null;
  }

  function stateChangeHtml(prevState, state) {
    const a = parseLoreInfo(prevState);
    const b = parseLoreInfo(state);
    const rows = [];
    const notes = [];
    if ((a.name || '') !== (b.name || '')) {
      rows.push({ label: 'Item name', before: a.name || '—', after: b.name || '—' });
      let n = '<span class="chg-badge">Name changed</span> ' + mcText(a.name) + ' → ' + mcText(b.name);
      if (/malding/i.test(a.name) && !/malding/i.test(b.name)) {
        n += ' — the “Malding” prefix only appears on Rage Pants with a tier III rage enchant, so it disappeared when the enchant changed.';
      }
      notes.push(n);
    }
    if ((a.lives || '') !== (b.lives || '')) {
      rows.push({ label: 'Lives', before: a.lives || '—', after: b.lives || '—' });
      const la = parseLivesStr(a.lives), lb = parseLivesStr(b.lives);
      let n = '<span class="chg-badge">Lives changed</span> ';
      if (la && lb) {
        const dc = lb.cur - la.cur, dm = lb.max - la.max;
        n += '<b>' + esc(a.lives) + '</b> → <b>' + esc(b.lives) + '</b> (current lives ' + (dc >= 0 ? '+' : '') + dc + ', max lives ' + (dm >= 0 ? '+' : '') + dm + '). ';
        if (dc > 0) n += 'Lives go up when the item is repaired (e.g. with Chunk of Vile) or re-enchanted. ';
        if (dc < 0) n += 'Lives go down by 1 each time you die while carrying the item. ';
        if (dm !== 0) n += 'The maximum lives changed — that happens when the item is re-enchanted at the Mystic Well (Rage Pants can be re-rolled by sacrificing another pair of Rage Pants). ';
      } else {
        n += '<b>' + esc(a.lives || '—') + '</b> → <b>' + esc(b.lives || '—') + '</b>. ';
      }
      notes.push(n);
    }
    const mapA = new Map(a.enchants.map((e) => [e.name.toLowerCase(), e]));
    const mapB = new Map(b.enchants.map((e) => [e.name.toLowerCase(), e]));
    const names = Array.from(new Set(Array.from(mapA.keys()).concat(Array.from(mapB.keys()))));
    names.forEach((k) => {
      const ea = mapA.get(k), eb = mapB.get(k);
      if (ea && eb) {
        if (ea.tier !== eb.tier) {
          const up = (ROMAN_INDEX[eb.tier] || 0) > (ROMAN_INDEX[ea.tier] || 0);
          rows.push({ label: 'Enchant', before: (ea.rare ? 'RARE! ' : '') + ea.name + ' ' + ea.tier, after: (eb.rare ? 'RARE! ' : '') + eb.name + ' ' + eb.tier });
          notes.push('<span class="chg-badge ' + (up ? 'ok' : 'warn') + '">Enchant ' + (up ? 'upgraded ↑' : 'downgraded ↓') + '</span> <b>' + esc(ea.name) + '</b> went ' + (up ? 'up' : 'down') + ' from tier ' + ea.tier + ' → ' + eb.tier + '.');
        }
      } else if (eb) {
        rows.push({ label: 'Enchant added', before: '—', after: (eb.rare ? 'RARE! ' : '') + eb.name + ' ' + eb.tier, added: true });
        notes.push('<span class="chg-badge ok">Enchant added</span> <b>' + esc((eb.rare ? 'RARE! ' : '') + eb.name + ' ' + eb.tier) + '</b> is now on the item.');
      } else {
        rows.push({ label: 'Enchant removed', before: (ea.rare ? 'RARE! ' : '') + ea.name + ' ' + ea.tier, after: '—', removed: true });
        notes.push('<span class="chg-badge warn">Enchant removed</span> <b>' + esc((ea.rare ? 'RARE! ' : '') + ea.name + ' ' + ea.tier) + '</b> is no longer on the item. Enchants can disappear when an item is re-enchanted at the Mystic Well (Rage Pants can be re-rolled, which replaces their enchants).');
      }
    });
    const setA = new Set(a.other), setB = new Set(b.other);
    a.other.forEach((l) => { if (!setB.has(l)) { rows.push({ label: 'Removed', before: l, after: '—', removed: true }); notes.push('<span class="chg-badge warn">Removed</span> ' + esc(l)); } });
    b.other.forEach((l) => { if (!setA.has(l)) { rows.push({ label: 'Added', before: '—', after: l, added: true }); notes.push('<span class="chg-badge ok">Added</span> ' + esc(l)); } });
    if (!rows.length) return '';
    const rowsHtml = rows.map((r) =>
      '<div class="sbs-row">' +
        '<div class="sbs-label">' + esc(r.label) + '</div>' +
        '<div class="sbs-before' + (r.removed ? ' old' : '') + '">' + mcText(r.before) + '</div>' +
        '<div class="sbs-arrow">→</div>' +
        '<div class="sbs-after' + (r.added ? ' new' : '') + '">' + mcText(r.after) + '</div>' +
      '</div>').join('');
    return '<div class="sbs">' +
      '<div class="sbs-item">' + mcText(b.name || a.name || 'Item') + ' — ' + rows.length + ' change' + (rows.length === 1 ? '' : 's') + '</div>' +
      '<div class="sbs-sub">What changed (plain English):</div>' +
      '<ul class="chg-list">' + notes.map((n) => '<li>' + n + '</li>').join('') + '</ul>' +
      '<details class="sbs-table-wrap" open><summary>Before → After table</summary>' +
        '<div class="sbs-row sbs-header"><div class="sbs-label"></div><div class="sbs-before">Before</div><div class="sbs-arrow"></div><div class="sbs-after">After</div></div>' +
        rowsHtml +
      '</details>' +
      '<div class="muted small chg-help">ℹ️ <b>How to read this:</b> the tracker compares the item\'s lore from the previous lookup with now. Mystic items can be re-enchanted at the Mystic Well — for Rage Pants, sacrificing another pair of Rage Pants re-rolls the enchants and lives, so enchants can change tier, be removed or added, and max lives can change. Lives drop by 1 when you die with the item and go up when repaired (Chunk of Vile). The tracker only sees the before/after lore, not the exact action that caused it.</div>' +
    '</div>';
  }

  function eventDesc(ev, mode) {
    mode = mode || state.displayMode;
    if (ev.event === 'first_seen') {
      return 'First seen on ' + ownerLinkHtml(ev.uuid, ev.playerName, mode, false);
    }
    if (ev.event === 'owner_change') {
      return ownerLinkHtml(ev.prevUuid, ev.prevPlayerName, mode, false) + ' → ' +
        ownerLinkHtml(ev.uuid, ev.playerName, mode, false);
    }
    return ownerLinkHtml(ev.uuid, ev.playerName, mode, false) + ' modified it';
  }

  function trackingRow(ev) {
    const key = 'n' + ev.nonce;
    const mode = modeFor(key);
    const st = ev.state || {};
    const chips = (st.enchants || []).map((e) =>
      '<span class="chip">' + esc(String(e.key || '').replace(/_/g, ' ')) + (e.tier ? ' ' + roman(e.tier) : '') + '</span>').join('');
    return '<div class="event-row">' +
      '<div class="ev-main">' + eventBadge(ev.event) +
        '<a class="ev-name" href="#/item/' + encodeURIComponent(ev.nonce) + '">' + mcText(st.name || 'Unknown item') + '</a>' +
        '<span class="muted small">' + nonceText(ev.nonce, mode) + '</span>' +
        modeButtonHtml(key) +
      '</div>' +
      '<div class="ev-desc">' + eventDesc(ev, mode) + (chips ? ' ' + chips : '') + '</div>' +
      '<div class="ev-time muted small">' + fmtDate(ev.ts) + ' · ' + timeAgo(ev.ts) + ' ago</div>' +
    '</div>';
  }

  async function renderTracking(app, query) {
    const type = query.get('type') || '';
    const filters = [['', 'All events'], ['owner_change', 'Ownership changes'], ['state_change', 'Item changes'], ['first_seen', 'First seen']];
    app.innerHTML =
      '<div class="card">' +
        '<h2>🔎 Item Tracking</h2>' +
        '<p class="muted small">Every mystic item with a nonce is tracked as players are looked up: first sightings, ownership changes, and item modifications. Click an item to open its passport.</p>' +
        '<div class="lb-controls">' + filters.map((f) =>
          '<a class="btn ' + (f[0] === type ? '' : 'ghost') + ' sm" href="#/tracking' + (f[0] ? '?type=' + f[0] : '') + '">' + f[1] + '</a>').join('') + '</div>' +
        '<div id="trackBody" class="spinner">Loading…</div>' +
      '</div>';
    let res;
    try {
      res = await api('/api/tracking?type=' + encodeURIComponent(type) + '&limit=100');
    } catch (err) {
      res = { success: false, error: String(err) };
    }
    const body = $('#trackBody');
    body.classList.remove('spinner');
    if (!res.success) { body.innerHTML = '<div class="error">' + esc(res.error) + '</div>'; return; }
    if (!res.events.length) { body.innerHTML = '<div class="empty">No events recorded yet. Look up some players first.</div>'; return; }
    body.innerHTML = '<div class="event-list">' + res.events.map(trackingRow).join('') + '</div>';
  }

  async function renderItemPassport(app, nonce) {
    app.innerHTML = '<div class="spinner">Loading item history…</div>';
    let res;
    try {
      res = await api('/api/item/' + encodeURIComponent(nonce));
    } catch (err) {
      res = { success: false, error: String(err) };
    }
    if (!res.success) {
      app.innerHTML =
        '<div class="card narrow"><h2>Item History</h2>' +
          '<div class="error">' + esc(res.error || 'Not found') + '</div>' +
          '<p><a href="#/tracking">← Item tracking</a></p>' +
        '</div>';
      return;
    }
    const cur = res.current;
    const st = cur.state || {};
    const isPlain = res.kind === 'plain' || String(res.nonce || '').startsWith('p:');
    const mode = modeFor('n' + res.nonce);
    const chips = (st.enchants || []).map((e) =>
      '<span class="chip">' + esc(String(e.key || '').replace(/_/g, ' ')) + (e.tier ? ' ' + roman(e.tier) : '') + '</span>').join('');
    const loreHtml = (st.lore || []).map((l) => '<div>' + mcText(l) + '</div>').join('');
    const holders = res.holders || [];
    const multi = holders.length > 1;
    const events = res.events.slice().reverse();
    const timeline = events.map((ev) => {
      const s = ev.state || {};
      const body = eventDesc(ev, mode);
      let diff = '';
      if (ev.event === 'state_change' && ev.prevState) {
        diff += stateChangeHtml(ev.prevState, s);
      }
      if (ev.prevState) {
        const d = diffLore(ev.prevState, s);
        if (d.added.length || d.removed.length) {
          diff += '<details class="ev-details"><summary>Show full lore diff (before → after)</summary><div class="ev-diff">' +
            d.removed.map((l) => '<div class="diff-del">− ' + mcText(l) + '</div>').join('') +
            d.added.map((l) => '<div class="diff-add">+ ' + mcText(l) + '</div>').join('') +
          '</div></details>';
        }
      }
      return '<div class="timeline-item">' +
        '<div class="timeline-dot' + (ev.event === 'owner_change' ? ' owner' : '') + '"></div>' +
        '<div class="timeline-head">' + eventBadge(ev.event) + '<span>' + body + '</span>' +
          '<span class="muted small">' + fmtDate(ev.ts) + ' · last seen ' + timeAgo(ev.lastSeenTs) + ' ago</span>' +
        '</div>' + diff +
      '</div>';
    }).join('');

    app.innerHTML =
      '<div class="layout">' +
        '<aside class="side">' +
          '<div class="card">' +
            '<h3>Item Passport</h3>' +
            '<div class="modal-item-name">' + mcText(st.name || 'Unknown item') + '</div>' +
            (chips ? '<div class="chips">' + chips + '</div>' : '') +
            '<div class="modal-lore">' + loreHtml + '</div>' +
            '<div class="kv"><span>' + (isPlain ? 'Item key' : 'Nonce') + '</span><b>' + (mode === 'obf' ? obfBlocks(6) : '<code>' + esc(res.nonce) + '</code>') + '</b></div>' +
            '<div class="kv"><span>' + (isPlain ? 'Latest seen on' : 'Current holder') + '</span><b>' + (cur.uuid ? ownerLinkHtml(cur.uuid, cur.playerName, mode, true) : '—') + '</b></div>' +
            '<div style="margin-top:8px">' + modeButtonHtml('n' + res.nonce) + '</div>' +
            '<div class="kv"><span>First seen</span><b>' + fmtDate(res.firstSeen) + ' (' + timeAgo(res.firstSeen) + ' ago)</b></div>' +
            '<div class="kv"><span>Last seen</span><b>' + timeAgo(res.lastSeen) + ' ago</b></div>' +
            '<div class="kv"><span>' + (isPlain ? 'Players seen with it' : 'Owners tracked') + '</span><b>' + res.owners.length + '</b></div>' +
          '</div>' +
          '<div class="card">' +
            '<h3>' + (isPlain ? 'Seen in inventories of' : 'Known Owners') + '</h3>' +
            '<ol class="owner-chain">' + res.owners.map((o, i) => {
              const tags = [];
              if (i === 0) tags.push('first seen');
              if (o.current) tags.push('latest / current');
              const when = [];
              if (o.firstSeen) when.push('first ' + timeAgo(o.firstSeen) + ' ago');
              if (o.lastSeen) when.push('last ' + timeAgo(o.lastSeen) + ' ago');
              if (o.events) when.push(o.events + ' event' + (o.events === 1 ? '' : 's'));
              return '<li class="owner-step' + (o.current ? ' current' : '') + '">' +
                (mode === 'names' ? '<a href="#/players/' + encodeURIComponent(o.uuid) + '">' + esc(o.name) + '</a>' : playerNameHtml(o.uuid, o.name, mode)) +
                (tags.length ? ' <span class="chip">' + esc(tags.join(' · ')) + '</span>' : '') +
                '<div class="muted small">' + esc(when.join(' · ')) + '</div>' +
              '</li>';
            }).join('') + '</ol>' +
            '<div class="muted small" style="margin-top:6px">Order = first seen → latest. Click a name to open their profile.</div>' +
            (isPlain
              ? (holders.length > 1
                ? '<div class="info-box">ℹ️ <b>Regular item — this is normal.</b> ' + esc(st.name || 'This item') + ' has been seen in the inventories of ' + holders.length +
                  ' cached players (' + holders.map((h) => ownerLinkHtml(h.uuid, h.name, mode, false)).join(', ') + '). Any number of players can own the same regular item, so this is not a duplicate or a scam — they simply all have one.' +
                  ' <span class="muted">"Cached players" = players whose data has been looked up on this server.</span></div>'
                : '<div class="info-box">ℹ️ <b>Regular item.</b> It has no unique nonce, so it is tracked by item type + name. <span class="muted">"Cached players" = players whose data has been looked up on this server.</span></div>')
              : (multi ? '<div class="warn-box">⚠ <b>Same nonce seen on ' + holders.length + ' players.</b> A mystic nonce is a unique item ID, so the same nonce appearing in two cached players\' inventories is unusual: ' +
                  holders.map((h) => ownerLinkHtml(h.uuid, h.name, mode, false)).join(', ') +
                  '. One may be holding a copy (duped/stale cache), or the item changed hands between lookups. Check carefully. <span class="muted">"Cached players" = players whose data has been looked up on this server.</span></div>' : '')) +
            '<div class="muted small" style="margin-top:10px">' + (isPlain
              ? 'This is a regular (non-mystic) item, so it has no unique nonce. Its history is tracked by item type + name for each cached player: when it was first/last seen, in which inventory slot, and any count or lore changes. The same item type can exist in many players\' inventories at once.'
              : 'Ownership changes are detected when the item is seen in another player\'s inventory between lookups. The Hypixel API does not expose trade logs, so exact trade contents cannot be recovered automatically — treat this as evidence, not proof.') + '</div>' +
          '</div>' +
        '</aside>' +
        '<main class="main">' +
          '<div class="card">' +
            '<h2>📜 History Timeline</h2>' +
            '<div class="timeline">' + timeline + '</div>' +
          '</div>' +
        '</main>' +
      '</div>';
  }

  /* ---------------- Similar items (exact enchant match) ---------------- */
  function enchantChips(enchants) {
    return (enchants || []).map((e) =>
      '<span class="chip">' + esc(String(e.key || '').replace(/_/g, ' ')) + (e.tier ? ' ' + roman(e.tier) : '') + '</span>').join('');
  }

  function similarCard(it) {
    const key = 'n' + (it.nonce || it.uuid || '');
    const mode = modeFor(key);
    const lore = (it.lore || []).map((l) => '<div>' + mcText(l) + '</div>').join('');
    let chips = enchantChips(it.enchants);
    if (it.tokens !== undefined && it.tokens !== null) chips += '<span class="chip" data-help="Tokens = the total enchant tiers on an item (sum of every enchant tier). Max 8 on a normal Tier III item.">' + esc(it.tokens) + ' tokens</span>';
    if (it.enchCount !== undefined && it.enchCount !== null) chips += '<span class="chip">' + esc(it.enchCount) + ' enchants</span>';
    if (it.rare) chips += '<span class="chip warn">RARE!</span>';
    const when = it.source === 'pitpanda'
      ? (it.lastSeen ? 'Last seen ' + timeAgo(it.lastSeen) + ' ago' : '')
      : (it.updatedAt ? 'Cached ' + timeAgo(it.updatedAt) + ' ago' : '');
    const loc = it.location ? esc(LOC_LABELS[it.location] || it.location) : '';
    const metaBits = [];
    if (loc) metaBits.push(loc);
    const nt = nonceText(it.nonce, mode);
    if (nt) metaBits.push(nt);
    if (when) metaBits.push(when);
    const pi = priceInfoForItem(it);
    const priceLine = pi
      ? '<div class="ic-price">💰 ' + priceLineHtml(pi, true) + '</div>'
      : '';
    return '<div class="item-card">' +
      '<div class="ic-head"><div class="tex-box sm">' + itemImgHtml(it) + '</div>' +
      '<div class="ic-name">' + mcText(it.name) + '</div></div>' +
      (chips ? '<div class="chips">' + chips + '</div>' : '') +
      '<div class="ic-lore">' + lore + '</div>' +
      priceLine +
      '<div class="ic-foot">' +
        '<span>' + ownerLinkHtml(it.uuid, it.player, mode, true) + '</span>' +
        '<span>' + metaBits.join(' · ') + '</span>' +
      '</div>' +
      '<div class="ic-actions">' +
        '<a class="btn ghost sm" href="#/item/' + encodeURIComponent(it.key || itemKey(it)) + '" data-help="Open this item\'s history passport: first/last seen, ownership or state changes, and every player seen with it.">📜 Item history</a>' +
        '<a class="btn ghost sm" href="#/prices?q=' + encodeURIComponent(priceQueryForItem(it, pi)) + '" data-help="Open Price Check for this item: community prices in gold/vile/PB/water with sources, dates and links.">💰 View prices</a>' +
        modeButtonHtml(key) +
      '</div>' +
    '</div>';
  }

  async function renderSimilar(app, query) {
    const e = query.get('e') || '';
    const nonce = query.get('nonce') || '';
    const parsed = e.split(',').map((s) => s.trim()).filter(Boolean).map((s) => {
      const i = s.lastIndexOf(':');
      return i > 0 ? { key: s.slice(0, i), tier: Number(s.slice(i + 1)) } : null;
    }).filter(Boolean);
    if (!parsed.length) {
      app.innerHTML = '<div class="card narrow"><h2>Similar items</h2><div class="empty">No enchants given.</div></div>';
      return;
    }
    app.innerHTML =
      '<div class="card">' +
        '<h2>🔍 Similar Items</h2>' +
        '<p class="muted small">Items are considered similar only when they have the <b>exact same enchantments and tiers</b>.</p>' +
        '<div class="chips big">' + parsed.map((x) => '<span class="chip">' + esc(x.key.replace(/_/g, ' ')) + ' ' + roman(x.tier) + '</span>').join('') + '</div>' +
        '<div id="simBody" class="spinner">Searching local cache and PitPanda\'s global item database…</div>' +
      '</div>';
    let res;
    try {
      res = await api('/api/similar?e=' + encodeURIComponent(e) + '&nonce=' + encodeURIComponent(nonce));
    } catch (err) {
      res = { success: false, error: String(err) };
    }
    const body = $('#simBody');
    body.classList.remove('spinner');
    if (!res.success) { body.innerHTML = '<div class="error">' + esc(res.error || 'Search failed') + '</div>'; return; }
    const section = (title, note, items) => {
      if (!items || !items.length) return '';
      return '<div class="sim-section"><h3>' + esc(title) + ' <span class="muted small">(' + items.length + ')</span></h3>' +
        (note ? '<p class="muted small">' + note + '</p>' : '') +
        '<div class="item-grid">' + items.map(similarCard).join('') + '</div></div>';
    };
    let html = '';
    html += section('Exact matches in your local cache', 'Items seen in players you have looked up on this server.', res.local);
    html += section('Exact matches from PitPanda\'s global item database',
      'Owners from PitPanda\'s public mystic index (query: <code>' + esc(res.query) + '</code>).', res.external);
    if (res.externalError) html += '<div class="error">PitPanda global search failed: ' + esc(res.externalError) + '</div>';
    html += section('Close matches in your local cache', 'Same enchant keys, different tiers.', res.close);
    if (!res.local.length && !res.external.length && !res.close.length) {
      html += '<div class="empty">No items with these exact enchantments were found in the local cache or PitPanda\'s global database.</div>';
    }
    body.innerHTML = html;
  }

  /* ---------------- Global search page ---------------- */
  function searchPlayerCard(p) {
    const mode = state.displayMode;
    const av = mode === 'names' ? avatarHtml(p.uuid, 'sm', false, 64) : '<div class="avatar sm demo">' + (mode === 'tags' ? '🏷' : '👤') + '</div>';
    const nm = mode === 'names' ? mcText(p.formattedName || p.name) : (mode === 'tags' ? '<span class="owner-tag">' + esc(tagFor(p.uuid)) + '</span>' : obfBlocks(8));
    const lvl = p.formattedLevel || p.levelText || '';
    return '<a class="player-card" href="#/players/' + encodeURIComponent(p.uuid || p.name || '') + '">' + av +
      '<div class="pc-body"><div class="pc-name">' + nm + '</div>' +
      '<div class="pc-meta">' + (lvl ? mcText(lvl) + ' · ' : '') + '<span class="ok">open profile →</span></div></div></a>';
  }

  async function renderSearch(app, query) {
    const q = query.get('q') || '';
    const mode = (query.get('mode') || 'all').toLowerCase();
    const VALID_MODES = ['all', 'players', 'items', 'enchants', 'prices', 'pages'];
    const curMode = VALID_MODES.indexOf(mode) === -1 ? 'all' : mode;
    const modeOn = (m) => curMode === 'all' || curMode === m;
    const player = query.get('player') || '';
    const tier = query.get('tier') || '';
    const minEnch = query.get('min_ench') || '';
    const maxEnch = query.get('max_ench') || '';
    const type = query.get('type') || '';
    const rare = query.get('rare') || '';
    const minTokens = query.get('min_tokens') || '';
    const maxTokens = query.get('max_tokens') || '';

    const params = new URLSearchParams();
    if (q) params.set('q', q);
    if (player) params.set('player', player);
    if (tier) params.set('tier', tier);
    if (minEnch) params.set('min_ench', minEnch);
    if (maxEnch) params.set('max_ench', maxEnch);
    if (type) params.set('type', type);
    if (rare) params.set('rare', '1');
    if (minTokens) params.set('min_tokens', minTokens);
    if (maxTokens) params.set('max_tokens', maxTokens);
    const qs = params.toString();

    const selHtml = (id, opts, val) => '<select id="' + id + '">' + opts.map((o) =>
      '<option value="' + o[0] + '"' + (String(o[0]) === String(val) ? ' selected' : '') + '>' + esc(o[1]) + '</option>').join('') + '</select>';

    const MODE_LABELS = { all: '🔎 Global Search', players: '👤 Player Search', items: '📦 Item Search', enchants: '✨ Enchant Search', prices: '💰 Price Search', pages: '📄 Page Search' };
    const MODE_INTRO = {
      all: 'Search everything at once: players, every item in cached inventories (mystics and regular items like bread), enchantments (try <code>exe</code>, <code>tier 3 exe</code>, <code>sweaty</code>), prices, leaderboards and pages.',
      players: 'Search for a player: type any Pit player name or UUID (e.g. <code>axe2grind</code>) and press Search — you get their live profile card plus matching-player suggestions. The top-bar dropdown also has a <b>👤 Players</b> option and the search box autocompletes any Pit player.',
      items: 'Search every item in cached inventories by name, lore, nonce or owner (e.g. <code>bread</code>, <code>diamond chestplate</code>, <code>gamble</code>, <code>regularity</code>).',
      enchants: 'Search enchantments by name or slang (e.g. <code>exe</code>, <code>tier 3 exe</code>, <code>sweaty</code>, <code>cf</code>) — shows matching enchants and the items that have them.',
      prices: 'Search the price guide, glossary and currency table (e.g. <code>vile</code>, <code>fresh sword</code>, <code>exe 3</code>, <code>water</code>, <code>pb</code>).',
      pages: 'Search pages &amp; tools on this site.',
    };
    const showFilters = curMode === 'all' || curMode === 'items' || curMode === 'enchants';
    const modeChips = [['all', '🔎 All'], ['players', '👤 Players'], ['items', '📦 Items'], ['enchants', '✨ Enchants'], ['prices', '💰 Prices'], ['pages', '📄 Pages']].map((m) =>
      '<a class="chip' + (curMode === m[0] ? ' active' : '') + '" href="#/search?' + (q ? 'q=' + encodeURIComponent(q) + '&' : '') + 'mode=' + m[0] + '" data-help="Switch the search type to ' + esc(m[1]) + '.">' + m[1] + '</a>').join('');

    app.innerHTML =
      '<div class="card">' +
        '<h2>' + (MODE_LABELS[curMode] || MODE_LABELS.all) + '</h2>' +
        '<p class="muted small">' + (MODE_INTRO[curMode] || MODE_INTRO.all) + '</p>' +
        '<div class="search-mode-chips"><span class="muted small">Search type:</span>' + modeChips + '</div>' +
        '<form id="gsearchForm" class="inline-form" autocomplete="off">' +
          '<input id="gsearchInput" placeholder="' + (curMode === 'players' ? 'Player name or UUID (e.g. axe2grind)…' : 'Search — player, item, enchant, price…') + '" value="' + esc(q) + '">' +
          '<button class="btn" type="submit" data-help="Run the search with the current query and filters.">Search</button>' +
        '</form>' +
        (showFilters ? ('<div class="filter-grid">' +
          '<label class="filter-field">Player (optional)<input id="gsPlayer" type="text" value="' + esc(player) + '" placeholder="only this player"></label>' +
          '<label class="filter-field">Enchant tier' + selHtml('gsTier', [['', 'Any tier'], ['1', 'Tier I'], ['2', 'Tier II'], ['3', 'Tier III']], tier) + '</label>' +
          '<label class="filter-field">Enchants (min)' + selHtml('gsMinEnch', [['', 'Any'], ['1', '1+'], ['2', '2+'], ['3', '3+'], ['4', '4+'], ['5', '5+']], minEnch) + '</label>' +
          '<label class="filter-field">Enchants (max)' + selHtml('gsMaxEnch', [['', 'Any'], ['1', '1'], ['2', '2'], ['3', '3'], ['4', '4'], ['5', '5'], ['6', '6']], maxEnch) + '</label>' +
          '<label class="filter-field">Tokens (min) <span class="muted small" data-help="Tokens = total enchant tiers on an item (sum of every enchant tier). Max 8 on a normal Tier III item; gemmed items show a green ♦.">?</span>' + selHtml('gsMinTokens', [['', 'Any'], ['1', '1+'], ['2', '2+'], ['3', '3+'], ['4', '4+'], ['5', '5+'], ['6', '6+'], ['7', '7+'], ['8', '8+']], minTokens) + '</label>' +
          '<label class="filter-field">Tokens (max)' + selHtml('gsMaxTokens', [['', 'Any'], ['2', '2'], ['3', '3'], ['4', '4'], ['5', '5'], ['6', '6'], ['7', '7'], ['8', '8']], maxTokens) + '</label>' +
          '<label class="filter-field">Item type' + selHtml('gsType', [['', 'Any type'], ['sword', 'Sword'], ['bow', 'Bow'], ['pants', 'Pants'], ['other', 'Other']], type) + '</label>' +
          '<label class="filter-field">Rare enchants' + selHtml('gsRare', [['', 'Any'], ['1', 'Rare only']], rare) + '</label>' +
        '</div>') : '') +
        '<div class="tool-actions" style="margin-top:10px">' +
          (showFilters ? '<button class="btn" id="gsApply" data-help="Apply the query and all filters.">Apply filters</button>' : '') +
          '<button class="btn ghost sm" id="gsClear" data-help="Clear the search text and filters.">Clear</button>' +
          (q ? '<a class="btn ghost sm" id="gsLookup" href="#/players/' + encodeURIComponent(q) + '" data-help="Open the full player profile for the typed name or UUID.">👤 Open player profile “' + esc(q) + '”</a>' : '') +
        '</div>' +
        '<div id="gsBody" class="spinner">Searching…</div>' +
      '</div>';

    const apply = () => {
      const p = new URLSearchParams();
      const v = $('#gsearchInput').value.trim();
      if (v) p.set('q', v);
      if (curMode !== 'all') p.set('mode', curMode);
      const gv = (id) => { const el = $('#' + id); return el ? el.value : ''; };
      if (gv('gsPlayer').trim()) p.set('player', gv('gsPlayer').trim());
      if (gv('gsTier')) p.set('tier', gv('gsTier'));
      if (gv('gsMinEnch')) p.set('min_ench', gv('gsMinEnch'));
      if (gv('gsMaxEnch')) p.set('max_ench', gv('gsMaxEnch'));
      if (gv('gsMinTokens')) p.set('min_tokens', gv('gsMinTokens'));
      if (gv('gsMaxTokens')) p.set('max_tokens', gv('gsMaxTokens'));
      if (gv('gsType')) p.set('type', gv('gsType'));
      if (gv('gsRare')) p.set('rare', '1');
      const s = p.toString();
      location.hash = '#/search' + (s ? '?' + s : '');
    };
    $('#gsearchForm').onsubmit = (e) => { e.preventDefault(); apply(); };
    const gsApplyBtn = $('#gsApply');
    if (gsApplyBtn) gsApplyBtn.onclick = apply;
    $('#gsClear').onclick = () => { location.hash = '#/search' + (curMode !== 'all' ? '?mode=' + curMode : ''); };
    ['gsPlayer', 'gsTier', 'gsMinEnch', 'gsMaxEnch', 'gsMinTokens', 'gsMaxTokens', 'gsType', 'gsRare'].forEach((id) => {
      const el = $('#' + id);
      if (el) el.onchange = apply;
    });

    let res;
    let lookup = null;
    try {
      const jobs = [api('/api/search/global?' + qs)];
      if (curMode === 'players' && q) jobs.push(api('/api/player/' + encodeURIComponent(q)).catch((e) => ({ success: false, error: String(e) })));
      const out = await Promise.all(jobs);
      res = out[0];
      lookup = out[1] || null;
    } catch (err) {
      res = { success: false, error: String(err) };
    }
    const body = $('#gsBody');
    body.classList.remove('spinner');
    if (!res.success) { body.innerHTML = '<div class="error">' + esc(res.error || 'Search failed') + '</div>'; return; }
    let html = '';
    const parsed = res.parsed || {};
    const chips = [];
    if (parsed.tier) chips.push('<span class="chip">Tier ' + roman(parsed.tier) + '</span>');
    (parsed.enchants || []).forEach((e) => chips.push('<span class="chip">Enchant: ' + esc(e.name) + (e.rare ? ' (RARE!)' : '') + '</span>'));
    (parsed.text || []).forEach((t) => chips.push('<span class="chip">Text: ' + esc(t) + '</span>'));
    if (parsed.player) chips.push('<span class="chip">Player: ' + esc(parsed.player) + '</span>');
    if (parsed.rare) chips.push('<span class="chip">Rare enchants only</span>');
    if (parsed.minTokens) chips.push('<span class="chip">' + parsed.minTokens + '+ tokens</span>');
    if (parsed.minEnch) chips.push('<span class="chip">' + parsed.minEnch + '+ enchants</span>');
    if (chips.length) html += '<div class="chips big" style="margin:10px 0">' + chips.join('') + '</div>';

    // ---- Player search mode: live lookup card first ----
    if (curMode === 'players' && q) {
      html += '<div class="sim-section"><h3>Player lookup: “' + esc(q) + '”</h3>';
      if (lookup && lookup.success && lookup.data) {
        const p = lookup.data;
        const nm = state.displayMode === 'names' ? mcText(p.formattedName || p.name) : esc(stripMcText(p.name || ''));
        html += '<div class="search-player-hit"><a class="player-card" href="#/players/' + encodeURIComponent(p.uuid) + '">' +
          (state.displayMode === 'names' ? avatarHtml(p.uuid, 'sm', false, 64) : '<div class="avatar sm demo">👤</div>') +
          '<div class="pc-body"><div class="pc-name">' + nm + '</div>' +
          '<div class="pc-meta">' + mcText(p.formattedLevel || '') + ' · ' + fmtGold(p.gold) + ' · ' + fmtPlaytime(p.playtime) + '</div></div></a></div>' +
          '<div class="tool-actions"><a class="search-big-link" href="#/players/' + encodeURIComponent(p.uuid) + '" data-help="Open the full profile: stats, inventories, item history, sessions, skin history.">Open full profile of ' + esc(stripMcText(p.name || q)) + ' →</a></div>';
      } else {
        html += '<div class="error">' + esc((lookup && lookup.error) || 'Player not found.') + '</div>' +
          '<div class="muted small">Check the spelling, pick a suggestion below, or try opening the profile anyway.</div>' +
          '<div class="tool-actions"><a class="search-big-link" href="#/players/' + encodeURIComponent(q) + '">Try opening profile “' + esc(q) + '” anyway →</a></div>';
      }
      html += '</div>';
    }
    const showPlayers = modeOn('players');
    const showPrices = modeOn('prices');
    const showEnch = modeOn('enchants');
    const showItems = modeOn('items') || curMode === 'enchants';
    const showPages = modeOn('pages');
    if (showPlayers && (res.players || []).length) {
      html += '<div class="sim-section"><h3>' + (curMode === 'players' ? 'Other players matching' : 'Players matching') + ' “' + esc(q) + '” <span class="muted small">(click to open profile)</span></h3><div class="player-grid">' + res.players.map(searchPlayerCard).join('') + '</div></div>';
    }
    if (!showPlayers && curMode === 'players') { /* nothing else in players mode */ }
    if (showPrices && (res.prices || []).length) {
      html += '<div class="sim-section"><h3>💰 Price guide matches <span class="muted small">(community prices with sources, speakers, dates &amp; links)</span></h3><div class="price-grid">' +
        res.prices.map((p) =>
          '<div class="price-card price-item">' +
            '<div class="price-head"><span class="price-name">' + esc(p.name) + '</span><span class="chip">' + esc(p.category || '') + '</span><span class="chip">' + p.quoteCount + ' quote' + (p.quoteCount === 1 ? '' : 's') + '</span></div>' +
            '<div class="quote latest">' +
              '<div class="quote-price">' + esc(p.price) + '</div>' +
              '<div class="quote-meta muted small">🗣 ' + esc(p.speaker || p.source) + (p.speaker ? ' · ' + esc(p.source) : '') + ' · <b>' + esc(p.date) + '</b></div>' +
              (p.note ? '<div class="muted small">' + esc(p.note) + '</div>' : '') +
              '<div class="tool-actions">' +
                (p.url ? '<a class="btn ghost sm" href="' + p.url + '" target="_blank" rel="noopener" data-help="Open this price quote\'s source in a new tab.">Open source ↗</a>' : '') +
                '<a class="btn ghost sm" href="#/prices?q=' + encodeURIComponent(p.query || p.name) + '" data-help="Open Price Check filtered to this entry with every quote, source, date and link.">All quotes &amp; currency values →</a>' +
              '</div>' +
            '</div>' +
          '</div>').join('') + '</div></div>';
    }
    if (showPrices && (res.glossary || []).length) {
      html += '<div class="sim-section"><h3>📖 Pit slang glossary matches</h3><div class="glossary">' +
        res.glossary.map((g) => '<div class="gloss-row"><div class="gloss-term">' + esc(g.term) + '</div><div class="gloss-body"><b>' + esc(g.meaning) + '</b>' +
          (g.note ? '<div class="muted small">' + esc(g.note) + '</div>' : '') + '</div></div>').join('') +
        '<div class="tool-actions"><a class="btn ghost sm" href="#/prices?q=' + encodeURIComponent(q) + '">Open Price Check &amp; glossary →</a></div></div></div>';
    }
    if (showPrices && (res.currencies || []).length) {
      html += '<div class="sim-section"><h3>💱 Currency values matching</h3><div class="table-wrap"><table class="lb currency-table"><thead><tr>' +
        '<th>Item / currency</th><th>Gold</th><th>Vile</th><th>Fresh pants</th><th>PB</th><th>Water (USD)</th></tr></thead><tbody>' +
        res.currencies.map((c) =>
          '<tr><td><b>' + esc(c.name) + '</b> <span class="chip">' + esc(c.kind || '') + '</span></td>' +
          '<td>' + esc(c.gold || '—') + '</td><td>' + esc(c.vile || '—') + '</td><td>' + esc(c.fresh || '—') + '</td><td>' + esc(c.pb || '—') + '</td><td>' + esc(c.water || '—') + '</td></tr>').join('') +
        '</tbody></table></div><div class="tool-actions"><a class="btn ghost sm" href="#/prices?q=' + encodeURIComponent(q) + '">Full currency comparison table →</a></div></div>';
    }
    if (modeOn('enchants') && (res.enchantSuggestions || []).length) {
      html += '<div class="sim-section"><h3>Enchantments matching</h3><div class="chips big">' + res.enchantSuggestions.map((e) =>
        '<a class="chip" style="text-decoration:none" href="#/search?q=' + encodeURIComponent(e.name) + (parsed.tier ? '&tier=' + parsed.tier : '') + '">' + esc(e.name) + (e.rare ? ' · RARE!' : '') + '</a>').join('') + '</div></div>';
    }
    if (modeOn('all') && (res.stats || []).length) {
      html += '<div class="sim-section"><h3>Leaderboards matching</h3><div class="chips big">' + res.stats.map((s) =>
        '<a class="chip" style="text-decoration:none" href="#/leaderboard?stat=' + encodeURIComponent(s.key) + '">' + esc(s.label) + '</a>').join('') + '</div></div>';
    }
    if (showItems) {
      html += '<div class="sim-section"><h3>Items matching <span class="muted small">(' + res.itemCount + ' found' + (res.itemCount > res.items.length ? ', showing ' + res.items.length : '') + ')</span></h3>';
      if ((res.items || []).length) {
        html += '<div class="item-grid">' + res.items.map(similarCard).join('') + '</div>';
      } else {
        html += '<div class="empty">No items matched. Try a different word, remove filters, or look up more players so their inventories are indexed.</div>';
      }
      html += '</div>';
    }
    if (showPages && (res.pages || []).length) {
      html += '<div class="sim-section"><h3>Pages &amp; tools</h3><div class="tool-grid">' + res.pages.map((p) =>
        '<div class="tool-card"><div class="tool-name">' + esc(p.title) + '</div><div class="tool-desc">' + esc(p.desc) + '</div><div class="tool-actions"><a class="btn ghost sm" href="' + p.href + '" data-help="Open ' + esc(p.title) + '.">Open ↗</a></div></div>').join('') + '</div></div>';
    }
    const anyShown = chips.length || (lookup && lookup.success) ||
      (showPlayers && (res.players || []).length) ||
      (showPrices && ((res.prices || []).length || (res.glossary || []).length || (res.currencies || []).length)) ||
      (showEnch && (res.enchantSuggestions || []).length) ||
      (showItems && (res.items || []).length) ||
      (showPages && (res.pages || []).length);
    if (!anyShown) {
      html = '<div class="empty">' + (curMode === 'players'
        ? (q ? 'No player matched “' + esc(q) + '”. Check the spelling or pick a suggestion above.' : 'Type a player name or UUID above and press Search.')
        : 'Type something above to search ' + (curMode === 'all' ? 'players, items, enchants, prices, leaderboards and pages' : curMode) + '.') + '</div>';
    }
    body.innerHTML = html;
  }

  /* ---------------- Enchant guide ---------------- */
  const ENCHANT_POOL_TYPES = {
    sword: ['sword', 'any'], bow: ['bow', 'any'], pants: ['pants', 'any'],
    dark: ['dark'], sewer: ['sewer'], aqua: ['aqua'],
    helmet: ['helmet'], chestplate: ['chestplate'], boots: ['boots'], any: ['any']
  };

  function enchantPoolForItem(it) {
    it = it || {};
    const id = Number((it.id !== undefined && it.id !== null) ? it.id : it.itemId) || 0;
    const nm = stripMcText(it.name || '');
    if (id === 261) return 'bow';
    if ([276, 267, 272, 268, 283].indexOf(id) !== -1) return 'sword';
    if (id === 300) {
      if (nm.indexOf('dark') !== -1) return 'dark';
      if (nm.indexOf('sewer') !== -1) return 'sewer';
      if (nm.indexOf('aqua') !== -1) return 'aqua';
      return 'pants';
    }
    if (id === 310 || id === 306) return 'helmet';
    if (id === 311 || id === 307) return 'chestplate';
    if (id === 313 || id === 309) return 'boots';
    return 'any';
  }

  function itemTierInfo(it) {
    const nm = stripMcText(it && it.name || '');
    const m = nm.match(/tier\s+(iii|ii|i)\b/i);
    if (m) return { tier: ROMAN_INDEX[m[1].toUpperCase()] || 0, label: m[1].toUpperCase() };
    const ench = (it && it.enchants) || [];
    if (!ench.length) return { tier: 0, label: 'Fresh (not enchanted)' };
    const maxTier = Math.max.apply(null, ench.map((e) => Number(e.tier) || 0));
    const t = Math.min(3, maxTier || 1);
    return { tier: t, label: 'Tier ' + roman(t) };
  }

  function tokensOf(it) {
    return ((it && it.enchants) || []).reduce((sum, e) => sum + (Number(e.tier) || 0), 0);
  }

  async function loadEnchantData() {
    if (state.enchantData) return state.enchantData;
    try {
      state.enchantData = await api('/api/enchants');
    } catch (err) {
      state.enchantData = { success: false, error: String(err) };
    }
    return state.enchantData;
  }

  async function renderEnchants(app, query) {
    const q = (query.get('q') || '').trim();
    const pool = query.get('type') || '';
    const rare = query.get('rare') || '';
    const itemName = query.get('item') || '';
    app.innerHTML = '<div class="spinner">Loading enchant guide…</div>';
    const data = await loadEnchantData();
    if (!data || !data.success) {
      app.innerHTML = '<div class="card narrow"><h2>Enchant Guide</h2><div class="error">' + esc((data && data.error) || 'Could not load enchant data') + '</div></div>';
      return;
    }
    const mech = data.mechanics || {};
    const allowed = pool ? (ENCHANT_POOL_TYPES[pool] || [pool]) : null;
    const ql = q.toLowerCase();
    const list = data.enchants.filter((e) => {
      if (allowed && allowed.indexOf(e.type) === -1) return false;
      if (rare === '1' && !e.rare) return false;
      if (!ql) return true;
      const hay = (e.name + ' ' + e.type + ' ' + (e.classes || []).join(' ') + ' ' + (e.slang || []).join(' ') + ' ' + e.tiers.map((t) => t.lines.join(' ')).join(' ')).toLowerCase();
      return ql.split(/\s+/).every((tok) => hay.indexOf(tok) !== -1);
    });

    const typeOpts = [['', 'All item types'], ['sword', 'Sword'], ['bow', 'Bow'], ['pants', 'Pants (standard / rage)'], ['dark', 'Dark Pants'], ['sewer', 'Sewer Pants'], ['aqua', 'Aqua Pants'], ['any', 'Universal (any item)'], ['helmet', 'Golden Helmet'], ['chestplate', 'Archangel Chestplate'], ['boots', 'Armageddon Boots']];
    const poolLabel = { sword: 'Sword', bow: 'Bow', pants: 'Pants', dark: 'Dark Pants', sewer: 'Sewer Pants', aqua: 'Aqua Pants', any: 'Universal', helmet: 'Golden Helmet', chestplate: 'Archangel Chestplate', boots: 'Armageddon Boots' };

    app.innerHTML =
      '<div class="card">' +
        '<h2>✨ Enchant Guide</h2>' +
        '<p class="muted small">Every Pit enchant with what each tier does, how enchanting works (tokens, Mystic Well costs, gemming), and the possible enchants for every item type. Click any item in an inventory and choose “✨ Possible enchants” to jump here filtered to that item.</p>' +
        (itemName ? '<div class="notice">Showing the possible enchants for <b>' + esc(itemName) + '</b>' + (pool ? ' — pool: <b>' + esc(poolLabel[pool] || pool) + '</b>' : '') + '. The pool shows every enchant that can roll on this item type; exact rolls are random.</div>' : '') +
        '<form id="enchForm" class="inline-form" autocomplete="off">' +
          '<input id="enchInput" placeholder="Search enchants (e.g. exe, perun, sweaty, rage, gold)…" value="' + esc(q) + '">' +
          '<select id="enchType" data-help="Filter enchants to one item type / pool.">' + typeOpts.map((o) => '<option value="' + o[0] + '"' + (o[0] === pool ? ' selected' : '') + '>' + esc(o[1]) + '</option>').join('') + '</select>' +
          '<select id="enchRare" data-help="Show only RARE! enchants or all enchants."><option value=""' + (rare !== '1' ? ' selected' : '') + '>All rarities</option><option value="1"' + (rare === '1' ? ' selected' : '') + '>RARE! only</option></select>' +
          '<button class="btn" type="submit" data-help="Search the enchant guide.">Search</button>' +
        '</form>' +
        '<div class="sim-section"><h3>How enchanting works</h3>' +
          '<div class="price-grid">' +
            '<div class="price-card"><div class="price-head"><span class="price-name">🪙 Tokens</span></div><div class="muted small">' + esc(mech.tokens || '') + '</div></div>' +
            '<div class="price-card"><div class="price-head"><span class="price-name">🔥 Mystic Well</span></div><div class="muted small">' + esc(mech.well || '') + '</div></div>' +
            '<div class="price-card"><div class="price-head"><span class="price-name">💎 Gemming</span></div><div class="muted small">' + esc(mech.gem || '') + '</div></div>' +
            '<div class="price-card"><div class="price-head"><span class="price-name">⭐ RARE! &amp; prefixes</span></div><div class="muted small">' + esc(mech.rare || '') + '</div></div>' +
            '<div class="price-card"><div class="price-head"><span class="price-name">🔁 Re-enchanting</span></div><div class="muted small">' + esc(mech.reroll || '') + '</div></div>' +
          '</div>' +
          '<div class="price-grid" style="margin-top:10px">' +
            Object.keys(mech.pools || {}).map((k) => '<div class="price-card"><div class="price-head"><span class="price-name">' + esc(poolLabel[k] || k) + '</span></div><div class="muted small">' + esc(mech.pools[k]) + '</div></div>').join('') +
          '</div>' +
        '</div>' +
        '<div class="sim-section"><h3>Enchantments <span class="muted small">(' + list.length + ' shown · ' + data.count + ' total)</span></h3>' +
          (list.length
            ? '<div class="item-grid">' + list.map((e) =>
                '<div class="item-card enchant-card">' +
                  '<div class="ic-name">' + mcText((e.rare ? '§dRARE! ' : '') + '§9' + e.name) + '</div>' +
                  '<div class="chips"><span class="chip">' + esc(poolLabel[e.type] || e.type) + '</span>' +
                    (e.classes || []).map((c) => '<span class="chip">' + esc(c) + '</span>').join('') +
                    (e.slang || []).map((s) => '<span class="chip warn">slang: ' + esc(s) + '</span>').join('') +
                    '<span class="chip">max tier ' + roman(e.maxTier) + '</span></div>' +
                  '<div class="ic-lore">' + (e.tiers || []).map((t) =>
                    '<div class="ench-tier"><span class="ench-tier-badge">' + roman(t.tier) + '</span> ' + t.lines.map((l) => mcText(l)).join('<br>') + '</div>').join('') +
                  '</div>' +
                '</div>').join('') + '</div>'
            : '<div class="empty">No enchants matched those filters.</div>') +
        '</div>' +
      '</div>';

    const apply = () => {
      const p = new URLSearchParams();
      const v = $('#enchInput').value.trim();
      if (v) p.set('q', v);
      if ($('#enchType').value) p.set('type', $('#enchType').value);
      if ($('#enchRare').value) p.set('rare', '1');
      const s = p.toString();
      location.hash = '#/enchants' + (s ? '?' + s : '');
    };
    $('#enchForm').onsubmit = (e) => { e.preventDefault(); apply(); };
    $('#enchType').onchange = apply;
    $('#enchRare').onchange = apply;
  }

  /* ---------------- Item pricing (base item + enchants + currency equivalents) ---------------- */
  let PRICE_DATA = null;
  let PRICE_LOADING = null;

  async function loadPriceData() {
    if (PRICE_DATA) return PRICE_DATA;
    if (!PRICE_LOADING) {
      PRICE_LOADING = Promise.all([api('/api/prices'), loadEnchantData()])
        .then(([d]) => { if (d && d.success) PRICE_DATA = d; return PRICE_DATA; })
        .catch(() => null);
    }
    return PRICE_LOADING;
  }

  const PRICE_BASE_BY_KIND = {
    sword: { item: 'Fresh Sword', currency: 'Fresh Sword' },
    bow: { item: 'Fresh Bow', currency: 'Fresh Bow' },
    pants: { item: 'Fresh Pants', currency: 'Fresh Pants' },
    sewer: { item: 'Fresh Sewer Pants', currency: 'Fresh Sewer Pants' },
    aqua: { item: 'Fresh Aqua Pants', currency: 'Fresh Aqua Pants' },
    dark: { item: 'Fresh Dark Pants', currency: 'Fresh Dark Pants' },
    rage: { item: 'Fresh Rage Pants', currency: 'Fresh Rage Pants' },
    ghelm: { item: 'Golden Helmet', currency: 'Golden Helmet' },
    archangel: { item: 'Archangel Chestplate', currency: 'Archangel Chestplate' },
    armageddon: { item: 'Armageddon Boots', currency: 'Armageddon Boots' },
    hj_pants: { item: 'Hidden Jewel Pants', currency: 'Hidden Jewel Pants' },
    hj_sword: { item: 'Hidden Jewel Sword', currency: 'Hidden Jewel Sword' },
    mini_cake: { item: 'Mini Cake', currency: 'Mini Cake' },
    funky_feather: { item: 'Funky Feather', currency: 'Funky Feather' },
    feathers: { item: 'Feathers', currency: 'Feathers' },
    vile: { item: 'Chunk of Vile', currency: 'Vile (Chunk of Vile)' },
    cactus: { item: "Philosopher's Cactus", currency: "Philosopher's Cactus" },
    gems: { item: 'Gems (Totally Legit Gem)', currency: 'Gems (Totally Legit Gem)' },
    bread: { item: 'Bread (stack of 64)', currency: 'Bread (stack of 64)' },
    pb: { item: 'Pants Bundle (PB)', currency: 'Pants Bundle (PB)' },
    sewer_rubbish: { item: 'Sewer Rubbish', currency: 'Sewer Rubbish' },
  };

  function itemKindInfo(it) {
    const id = Number((it.id !== undefined && it.id !== null) ? it.id : (it.itemId !== undefined && it.itemId !== null ? it.itemId : 0)) || 0;
    const nm = stripMcText(it && it.name || '').toLowerCase();
    let kind = 'other';
    if (id === 261 || nm.indexOf('bow') !== -1) kind = 'bow';
    else if ([276, 267, 272, 268, 283].indexOf(id) !== -1 || nm.indexOf('sword') !== -1) kind = 'sword';
    else if (id === 300 || nm.indexOf('pants') !== -1) {
      if (nm.indexOf('sewer') !== -1) kind = 'sewer';
      else if (nm.indexOf('aqua') !== -1) kind = 'aqua';
      else if (nm.indexOf('dark') !== -1) kind = 'dark';
      else if (nm.indexOf('rage') !== -1) kind = 'rage';
      else kind = 'pants';
    }
    else if (id === 310 || nm.indexOf('golden helmet') !== -1 || nm.indexOf('ghelm') !== -1) kind = 'ghelm';
    else if (id === 311 || nm.indexOf('archangel') !== -1) kind = 'archangel';
    else if (id === 313 || nm.indexOf('armageddon') !== -1) kind = 'armageddon';
    else if (nm.indexOf('hidden jewel') !== -1) kind = nm.indexOf('sword') !== -1 ? 'hj_sword' : 'hj_pants';
    else if (nm.indexOf('mini cake') !== -1) kind = 'mini_cake';
    else if (nm.indexOf('funky feather') !== -1) kind = 'funky_feather';
    else if (nm.indexOf('feather') !== -1) kind = 'feathers';
    else if (nm.indexOf('chunk of vile') !== -1) kind = 'vile';
    else if (nm.indexOf('philosopher') !== -1 || nm.indexOf('cactus') !== -1) kind = 'cactus';
    else if (nm.indexOf('totally legit gem') !== -1) kind = 'gems';
    else if (nm.indexOf('bread') !== -1) kind = 'bread';
    else if (nm.indexOf('pants bundle') !== -1) kind = 'pb';
    else if (nm.indexOf('sewer rubbish') !== -1) kind = 'sewer_rubbish';
    return { kind, nm, id };
  }

  function findPriceEntry(prefix) {
    if (!PRICE_DATA) return null;
    const want = String(prefix || '').toLowerCase();
    const items = PRICE_DATA.items || [];
    return items.find((x) => String(x.name || '').toLowerCase().indexOf(want) === 0)
      || items.find((x) => String(x.name || '').toLowerCase().indexOf(want) !== -1) || null;
  }

  function findCurrencyRow(prefix) {
    if (!PRICE_DATA) return null;
    const want = String(prefix || '').toLowerCase();
    return (PRICE_DATA.currencies || []).find((x) => String(x.name || '').toLowerCase().indexOf(want) === 0) || null;
  }

  function priceEntrySummary(e) {
    if (!e) return null;
    const qs = e.quotes || [];
    const latest = qs.find((x) => x.latest) || qs.slice().sort((a, b) => (b.dateKey || 0) - (a.dateKey || 0))[0] || {};
    return {
      name: e.name, category: e.category || '', price: latest.price || '', source: latest.source || '',
      speaker: latest.speaker || '', date: latest.date || '', url: latest.url || '', note: latest.note || '',
      quoteCount: qs.length, query: e.name,
    };
  }

  function priceInfoForItem(it) {
    if (!PRICE_DATA || !it) return null;
    const { kind } = itemKindInfo(it);
    const baseDef = PRICE_BASE_BY_KIND[kind] || null;
    const baseEntry = baseDef ? priceEntrySummary(findPriceEntry(baseDef.item)) : null;
    const currencyRow = baseDef ? findCurrencyRow(baseDef.currency) : null;

    const enchInfo = {};
    ((state.enchantData && state.enchantData.enchants) || []).forEach((e) => { enchInfo[e.key] = e; });
    const myEnch = (it.enchants || []).filter((e) => e && e.key).map((e) => {
      const info = enchInfo[e.key];
      const names = [];
      if (info) {
        names.push(String(info.name || '').toLowerCase());
        (info.slang || []).forEach((s) => names.push(String(s).toLowerCase()));
      } else {
        names.push(String(e.key).replace(/_/g, ' ').toLowerCase());
      }
      return { key: e.key, tier: Number(e.tier) || 0, names: names.filter(Boolean) };
    });

    const enchantEntries = [];
    if (myEnch.length) {
      const seen = {};
      for (const e of PRICE_DATA.items || []) {
        if ((e.category || '') !== 'Enchants') continue;
        const parts = String(e.name || '').toLowerCase().split('+').map((p) => p.replace(/\(plain\)/g, ' ').replace(/\b(iii|ii|iv|v|i)\b/g, ' ').replace(/\s+/g, ' ').trim()).filter(Boolean);
        if (!parts.length) continue;
        const matchedParts = parts.filter((part) => myEnch.some((m) => m.names.some((n) => n && (part.indexOf(n) !== -1 || n.indexOf(part) !== -1))));
        if (matchedParts.length !== parts.length) continue;
        if (seen[e.name]) continue;
        seen[e.name] = 1;
        enchantEntries.push(priceEntrySummary(e));
      }
    }
    if (!baseEntry && !currencyRow && !enchantEntries.length) return null;
    const best = baseEntry || enchantEntries[0] || null;
    return {
      kind, baseEntry, currencyRow, enchantEntries,
      query: (best && best.query) || (currencyRow && currencyRow.name) || stripMcText(it.name || ''),
    };
  }

  function priceQueryForItem(it, pi) {
    pi = pi || priceInfoForItem(it);
    if (pi && pi.query) return pi.query;
    return stripMcText(it && it.name || '');
  }

  function priceLineHtml(pi, compact) {
    if (!pi) return '';
    const bits = [];
    if (pi.currencyRow) {
      const c = pi.currencyRow;
      const cur = [];
      if (c.vile) cur.push('<b>' + esc(c.vile) + '</b> vile');
      if (c.pb) cur.push('<b>' + esc(c.pb) + '</b> PB');
      if (c.water) cur.push('<b>' + esc(c.water) + '</b> water');
      if (cur.length) bits.push('<span class="pp-cur">' + cur.join(' · ') + '</span>');
    } else if (pi.baseEntry) {
      bits.push('<span class="pp-cur"><b>' + esc(pi.baseEntry.price) + '</b> <span class="muted">(' + esc(pi.baseEntry.source || '') + (pi.baseEntry.date ? ', ' + esc(pi.baseEntry.date) : '') + ')</span></span>');
    }
    pi.enchantEntries.slice(0, compact ? 2 : 8).forEach((e) => {
      bits.push('<span class="pp-ench">✨ ' + esc(e.name) + ': <b>' + esc(e.price) + '</b>' +
        (compact ? '' : ' <span class="muted">(' + esc(e.source || '') + (e.date ? ', ' + esc(e.date) : '') + ')</span>') + '</span>');
    });
    return bits.join(compact ? ' ' : '<br>');
  }

  function pricingInnerHtml(it) {
    const pi = priceInfoForItem(it);
    if (!pi) {
      return '<div class="mp-head">💰 Pricing</div>' +
        '<div class="muted small">No community price entry matches this exact item yet — open Price Check to search its base item or enchants.</div>' +
        '<div class="tool-actions"><a class="btn ghost sm" href="#/prices?q=' + encodeURIComponent(stripMcText(it.name || '')) + '">💰 Open Price Check</a></div>';
    }
    let html = '<div class="mp-head">💰 Pricing <span class="muted small">— community estimates; open a quote to verify its source &amp; date</span></div>';
    if (pi.currencyRow) {
      const c = pi.currencyRow;
      html += '<div class="mp-table">' +
        '<div><span>Gold</span><b>' + esc(c.gold || '—') + '</b></div>' +
        '<div><span>Vile</span><b>' + esc(c.vile || '—') + '</b></div>' +
        '<div><span>Fresh pants</span><b>' + esc(c.fresh || '—') + '</b></div>' +
        '<div><span>PB</span><b>' + esc(c.pb || '—') + '</b></div>' +
        '<div><span>Water (USD)</span><b>' + esc(c.water || '—') + '</b></div>' +
        '</div>';
    }
    const entries = [];
    if (pi.baseEntry) entries.push(pi.baseEntry);
    pi.enchantEntries.forEach((e) => entries.push(e));
    html += entries.map((e) =>
      '<div class="mp-entry">' +
        '<div class="mp-name">' + esc(e.name) + ' <span class="chip">' + esc(e.category) + '</span> <span class="chip">' + e.quoteCount + ' quote' + (e.quoteCount === 1 ? '' : 's') + '</span></div>' +
        '<div class="mp-price">' + esc(e.price) + '</div>' +
        '<div class="muted small">🗣 ' + esc(e.speaker || e.source) + (e.speaker ? ' · ' + esc(e.source) : '') + ' · <b>' + esc(e.date) + '</b></div>' +
        (e.note ? '<div class="muted small">' + esc(e.note) + '</div>' : '') +
        '<div class="tool-actions">' +
          (e.url ? '<a class="btn ghost sm" href="' + e.url + '" target="_blank" rel="noopener" data-help="Open this price quote\'s source in a new tab to verify the price and date.">Open source ↗</a>' : '') +
          '<a class="btn ghost sm" href="#/prices?q=' + encodeURIComponent(e.query || e.name) + '" data-help="Open Price Check filtered to this entry: every quote with source, speaker, date and link, plus currency values.">View all quotes →</a>' +
        '</div>' +
      '</div>').join('');
    return html;
  }

  /* ---------------- Price check & Pit slang ---------------- */
  /* ---------------- Price calculator + quick conversions ---------------- */
  function fmtCalcNum(n) {
    if (n === null || n === undefined || !isFinite(n)) return '—';
    const a = Math.abs(n);
    if (a === 0) return '0';
    if (a >= 1000) return Math.round(n).toLocaleString('en-US');
    if (a >= 100) return (Math.round(n * 10) / 10).toLocaleString('en-US');
    if (a >= 1) return (Math.round(n * 100) / 100).toLocaleString('en-US');
    if (a >= 0.01) return String(Math.round(n * 1000) / 1000);
    return String(Number(n.toPrecision(2)));
  }

  function calcConvert(amount, from, to) {
    const low = (amount * from.vileLow) / to.vileHigh;
    const high = (amount * from.vileHigh) / to.vileLow;
    const fMid = from.vileMid != null ? from.vileMid : (from.vileLow + from.vileHigh) / 2;
    const tMid = to.vileMid != null ? to.vileMid : (to.vileLow + to.vileHigh) / 2;
    return { low, high, mid: (amount * fMid) / tMid };
  }

  function calcRangeText(r, suffix) {
    const lo = fmtCalcNum(r.low), hi = fmtCalcNum(r.high);
    const body = lo === hi ? lo : lo + '–' + hi;
    return body + (suffix ? ' ' + suffix : '');
  }

  function priceUnitsFrom(data) {
    return (data && data.units) || (PRICE_DATA && PRICE_DATA.units) || [];
  }

  const CALC_MAIN = ['gold', 'water', 'fresh', 'vile', 'pb', 'stack'];
  const CALC_EXTRA = ['rage', 'dark', 'aqua', 'sewer', 'sword', 'bow', 'cactus', 'feathers', 'gems', 'ghelm'];

  function priceCalcHtml(units) {
    if (!units || !units.length) return '';
    const dl = units.map((u) => '<option value="' + esc(u.name) + '"></option>').join('');
    const defaultUnit = units.find((u) => u.id === 'vile') || units[0];
    const presets = [
      ['1 fresh pants', 1, 'fresh'], ['$1', 1, 'water'], ['1 PB', 1, 'pb'], ['1 stack', 1, 'stack'],
      ['1 rage pants', 1, 'rage'], ['1 dark pants', 1, 'dark'], ['14 vile', 14, 'vile'], ['10k gold', 10000, 'gold'],
    ];
    return '<h3>🧮 Price calculator <span class="muted small">— convert any amount into gold, water (USD), pure/fresh pants, vile, PB and more</span></h3>' +
      '<p class="muted small">Type <b>any amount</b> in <b>Amount</b>, then type or pick a <b>Unit</b> (the unit box is searchable — type “rage”, “pb”, “dark”, “gold”, “water”…). Results update as you type. Default is <b>1 vile</b>. Rates include <b>rage pants</b> (17 vile craft floor), <b>dark pants</b> (4–5 vile), aqua/sewer pants and their bundles.</p>' +
      '<div class="calc-box">' +
        '<div class="calc-inputs">' +
          '<label class="calc-field calc-field-amt"><span>Amount</span>' +
            '<input id="calcAmount" type="number" min="0" step="any" value="1" placeholder="e.g. 14" inputmode="decimal" aria-label="Amount to convert" data-help="Type the amount you want to convert — any number, e.g. 1, 14, 0.5, 10000. Results update as you type.">' +
          '</label>' +
          '<label class="calc-field calc-field-unit"><span>Unit <em>(type to search)</em></span>' +
            '<input id="calcUnitInput" type="text" list="calcUnitList" value="' + esc(defaultUnit.name) + '" placeholder="Search units — vile, fresh pants, PB, rage pants, dark pants, gold, water…" autocomplete="off" spellcheck="false" aria-label="Unit — type to search" data-help="Searchable unit picker: type e.g. rage, dark, aqua, sewer, pb, stack, fresh, gold, water, gems, cactus, feathers, ghelm, bread… then pick from the dropdown.">' +
            '<datalist id="calcUnitList">' + dl + '</datalist>' +
          '</label>' +
          '<button class="btn calc-go" id="calcGo" type="button" data-help="Convert the amount using the community rates.">Convert</button>' +
        '</div>' +
        '<div class="calc-presets"><span class="calc-presets-label">Quick examples:</span>' + presets.map((p) => '<button type="button" class="btn ghost sm calc-preset" data-amt="' + p[1] + '" data-unit="' + p[2] + '" data-help="Fill the Amount and Unit boxes with ' + esc(p[0]) + ' and convert.">' + esc(p[0]) + '</button>').join('') + '</div>' +
        '<div id="calcOut"></div>' +
      '</div>';
  }

  function findUnitByText(units, text) {
    const q = String(text || '').trim().toLowerCase();
    if (!q) return null;
    let u = units.find((x) => x.id === q);
    if (u) return u;
    u = units.find((x) => String(x.name || '').toLowerCase() === q);
    if (u) return u;
    for (const x of units) if ((x.aliases || []).some((a) => String(a).toLowerCase() === q)) return x;
    u = units.find((x) => String(x.name || '').toLowerCase().startsWith(q));
    if (u) return u;
    for (const x of units) if ((x.aliases || []).some((a) => String(a).toLowerCase().startsWith(q))) return x;
    u = units.find((x) => String(x.name || '').toLowerCase().includes(q));
    if (u) return u;
    for (const x of units) if ((x.aliases || []).some((a) => String(a).toLowerCase().includes(q))) return x;
    return null;
  }

  function renderCalcResult(units) {
    const out = $('#calcOut');
    if (!out) return;
    const amount = parseFloat($('#calcAmount').value);
    const unitInput = $('#calcUnitInput');
    let from = findUnitByText(units, unitInput ? unitInput.value : '');
    if (!from) {
      // keep the last valid unit while the user is still typing a search term
      from = units.find((u) => u.id === state.calcUnitId) || units.find((u) => u.id === 'vile') || units[0];
      if (unitInput) unitInput.classList.add('calc-invalid');
    } else {
      if (unitInput) unitInput.classList.remove('calc-invalid');
      state.calcUnitId = from.id;
    }
    if (!from || !isFinite(amount) || amount < 0) { out.innerHTML = '<div class="error">Enter a valid amount (0 or more).</div>'; return; }
    const byId = {};
    units.forEach((u) => { byId[u.id] = u; });
    const card = (id) => {
      const to = byId[id];
      if (!to) return '';
      const r = calcConvert(amount, from, to);
      const isWater = id === 'water';
      return '<div class="calc-card"><div class="calc-card-label">' + esc(to.name) + '</div>' +
        '<div class="calc-card-val">' + (isWater ? '$' : '') + esc(fmtCalcNum(r.mid)) + '</div>' +
        '<div class="calc-card-range">range ' + (isWater ? '$' : '') + esc(fmtCalcNum(r.low)) + (fmtCalcNum(r.low) === fmtCalcNum(r.high) ? '' : '–' + (isWater ? '$' : '') + esc(fmtCalcNum(r.high))) + '</div></div>';
    };
    const amountLabel = fmtCalcNum(amount) + ' ' + from.name;
    let html = '<div class="calc-summary">' + esc(amountLabel) + ' is worth…</div>';
    html += '<div class="calc-grid">' + CALC_MAIN.map(card).join('') + '</div>';
    html += '<div class="calc-grid" style="margin-top:8px">' + CALC_EXTRA.map(card).join('') + '</div>';
    const math = [];
    const g = calcConvert(amount, from, byId.gold);
    math.push('Gold: <b>' + esc(fmtCalcNum(g.mid)) + 'g</b> typical (range ' + esc(calcRangeText(g)) + 'g) — rate: 1 vile = 3,000–7,000 gold (typical 5,000)');
    const w = calcConvert(amount, from, byId.water);
    math.push('Water (USD): <b>$' + esc(fmtCalcNum(w.mid)) + '</b> typical (range $' + esc(fmtCalcNum(w.low)) + '–$' + esc(fmtCalcNum(w.high)) + ') — rate: $1 = 11–16 vile (1 stack of 64 vile ≈ $4–6)');
    const f = calcConvert(amount, from, byId.fresh);
    math.push('Pure (fresh pants): <b>' + esc(fmtCalcNum(f.mid)) + '</b> typical (range ' + esc(calcRangeText(f)) + ') — rate: 1 fresh pants = 2–4 vile');
    const p = calcConvert(amount, from, byId.pb);
    math.push('PB: <b>' + esc(fmtCalcNum(p.mid)) + '</b> typical (range ' + esc(calcRangeText(p)) + ') — rate: 1 PB = 18–20 vile');
    const rg = calcConvert(amount, from, byId.rage);
    math.push('Rage pants: <b>' + esc(fmtCalcNum(rg.mid)) + '</b> typical (range ' + esc(calcRangeText(rg)) + ') — rate: 1 rage pants = 17 vile (craft cost floor)');
    const dk = calcConvert(amount, from, byId.dark);
    math.push('Dark pants: <b>' + esc(fmtCalcNum(dk.mid)) + '</b> typical (range ' + esc(calcRangeText(dk)) + ') — rate: 1 dark pants = 4–5 vile');
    html += '<div class="calc-math">' + math.map((m) => '<div>• ' + m + '</div>').join('') + '</div>';
    html += '<details class="sbs-table-wrap" style="margin-top:8px"><summary>All units — ' + esc(amountLabel) + ' converted into everything (' + units.length + ' units)</summary>' +
      '<div class="table-wrap"><table class="lb"><thead><tr><th>Unit</th><th>Typical</th><th>Range</th></tr></thead><tbody>' +
      units.map((u) => { const r = calcConvert(amount, from, u); return '<tr><td><b>' + esc(u.name) + '</b> <span class="chip">' + esc(u.kind || '') + '</span></td><td>' + (u.id === 'water' ? '$' : '') + esc(fmtCalcNum(r.mid)) + '</td><td>' + (u.id === 'water' ? '$' : '') + esc(fmtCalcNum(r.low)) + (fmtCalcNum(r.low) === fmtCalcNum(r.high) ? '' : '–' + (u.id === 'water' ? '$' : '') + esc(fmtCalcNum(r.high))) + '</td></tr>'; }).join('') +
      '</tbody></table></div></details>';
    html += '<div class="muted small" style="margin-top:6px">Rates are community estimates from the currency table below — they change over time; open the sources in the table to verify. IRL trading ("water") is against Hypixel rules and bannable.</div>';
    out.innerHTML = html;
  }

  function initPriceCalc(units) {
    const amt = $('#calcAmount'), unitInput = $('#calcUnitInput'), go = $('#calcGo');
    if (!amt || !unitInput || !units || !units.length) return;
    const run = () => renderCalcResult(units);
    const normalize = () => {
      const u = findUnitByText(units, unitInput.value);
      if (u) { unitInput.value = u.name; unitInput.classList.remove('calc-invalid'); state.calcUnitId = u.id; run(); }
    };
    go.onclick = normalize;
    amt.oninput = run;
    amt.onchange = run;
    unitInput.addEventListener('input', run);
    unitInput.addEventListener('change', normalize);
    unitInput.addEventListener('blur', normalize);
    $$('.calc-preset').forEach((b) => {
      b.onclick = () => {
        amt.value = b.dataset.amt;
        const u = units.find((x) => x.id === b.dataset.unit);
        if (u) unitInput.value = u.name;
        unitInput.classList.remove('calc-invalid');
        run();
      };
    });
    run();
  }

  function quickConversionsHtml(units) {
    if (!units || !units.length) return '';
    const byId = {};
    units.forEach((u) => { byId[u.id] = u; });
    const ids = ['fresh', 'vile', 'pb', 'water', 'rage', 'dark', 'aqua', 'sewer', 'stack', 'sword', 'bow', 'gems', 'cactus', 'feathers', 'ghelm'];
    const line = (from, amt, toId, label) => {
      const to = byId[toId];
      if (!to) return '';
      const r = calcConvert(amt, from, to);
      const isWater = toId === 'water';
      const lo = fmtCalcNum(r.low), hi = fmtCalcNum(r.high);
      const val = (isWater ? '$' : '') + lo + (lo === hi ? '' : '–' + (isWater ? '$' : '') + hi) + (isWater ? '' : ' ' + label);
      return '<div class="conv-line"><span>' + (isWater ? 'Water (USD)' : esc(label)) + '</span><b>' + esc(val) + '</b></div>';
    };
    const cards = ids.map((id) => {
      const u = byId[id];
      if (!u) return '';
      const title = id === 'water' ? '$1 (1 water)' : '1 ' + u.name;
      let lines = '';
      lines += line(u, 1, 'vile', 'vile');
      lines += line(u, 1, 'gold', 'gold');
      if (id !== 'fresh') lines += line(u, 1, 'fresh', 'fresh pants (pure)');
      lines += line(u, 1, 'pb', 'PB');
      if (id !== 'water') lines += line(u, 1, 'water', 'water (USD)');
      if (id === 'fresh') {
        const inv = calcConvert(1, byId.vile, byId.fresh);
        lines += '<div class="conv-line"><span>1 vile buys</span><b>' + esc(calcRangeText(inv)) + ' fresh pants</b></div>';
      }
      if (id === 'vile') {
        const inv = calcConvert(1, byId.fresh, byId.vile);
        lines += '<div class="conv-line"><span>1 fresh pants costs</span><b>' + esc(calcRangeText(inv)) + ' vile</b></div>';
      }
      if (id === 'water') {
        lines += '<div class="conv-line"><span>What $1 buys</span><b>' + esc(calcRangeText(calcConvert(1, u, byId.vile))) + ' vile</b></div>';
      }
      return '<div class="conv-card"><div class="conv-name">' + esc(title) + '</div>' + lines + '</div>';
    }).join('');
    return '<div class="conv-grid">' + cards + '</div>' +
      '<div class="muted small" style="margin-top:6px">Auto-calculated from the rates in the calculator above (vile-based). Ranges = community low–high across the sources in the currency table.</div>';
  }

  async function renderPrices(app, query) {
    const q = query.get('q') || '';
    app.innerHTML =
      '<div class="card">' +
        '<h2>💰 Price Check &amp; Pit Slang</h2>' +
        '<p class="muted small">Community price estimates for Pit items, pure currency and mystic enchants — every price shows its <b>source</b>, the <b>date</b> it was published/updated, and a direct link so you can verify it yourself. Search an item, enchant or slang term (e.g. <code>vile</code>, <code>fresh</code>, <code>exe 3</code>, <code>ghelm</code>, <code>water</code>, <code>pure</code>).</p>' +
        '<div class="notice" style="margin-bottom:12px">⚠️ <b>IRL trading warning:</b> “water” means real money. Buying or selling Pit items for real money is <b>against Hypixel rules and can get you banned</b>, and it is a common source of Pit scams. This tool only aggregates publicly posted community price guides so you can check values before trading in-game. Never send money or items first to someone you don\'t trust.</div>' +
        '<form id="priceForm" class="inline-form" autocomplete="off">' +
          '<input id="priceInput" placeholder="Item, enchant or slang (e.g. exe 3, ghelm, pure, water)…" value="' + esc(q) + '">' +
          '<button class="btn" type="submit" data-help="Search price entries, the slang glossary and recent PitPal listings.">Check prices</button>' +
        '</form>' +
        '<div id="priceBody" class="spinner">Loading price data…</div>' +
      '</div>';
    $('#priceForm').onsubmit = (e) => {
      e.preventDefault();
      const v = $('#priceInput').value.trim();
      location.hash = '#/prices' + (v ? '?q=' + encodeURIComponent(v) : '');
    };
    let res;
    try {
      res = await api('/api/prices?q=' + encodeURIComponent(q));
    } catch (err) {
      res = { success: false, error: String(err) };
    }
    const body = $('#priceBody');
    body.classList.remove('spinner');
    if (!res.success) { body.innerHTML = '<div class="error">' + esc(res.error || 'Could not load prices') + '</div>'; return; }
    let html = '';
    const units = priceUnitsFrom(res);
    if (units.length) html += '<div class="sim-section">' + priceCalcHtml(units) + '</div>';
    html += '<div class="sim-section"><h3>Price entries <span class="muted small">(' + res.itemCount + ' items · ' + res.quoteCount + ' quotes cross-referenced from ' + res.sources.length + ' sources)</span></h3>' +
      '<p class="muted small">Every quote for an item is grouped in one card — newest first, with who said it, the source, the date and a link. The newest quote is tagged “latest”.</p>';
    if (res.items.length) {
      html += '<div class="price-grid">' + res.items.map((e) =>
        '<div class="price-card price-item">' +
          '<div class="price-head"><span class="price-name">' + esc(e.name) + '</span><span class="chip">' + esc(e.category) + '</span><span class="chip">' + e.quoteCount + ' quote' + (e.quoteCount === 1 ? '' : 's') + '</span></div>' +
          ((e.aliases || []).length ? '<div class="price-aliases muted small">Also called: ' + esc(e.aliases.join(', ')) + '</div>' : '') +
          '<div class="quote-list">' + e.quotes.map((qt) =>
            '<div class="quote' + (qt.latest ? ' latest' : '') + '">' +
              '<div class="quote-price">' + esc(qt.price) + (qt.latest ? ' <span class="chip">latest</span>' : '') + '</div>' +
              '<div class="quote-meta muted small">🗣 ' + esc(qt.speaker || qt.source) + (qt.speaker ? ' · ' + esc(qt.source) : '') + ' · <b>' + esc(qt.date) + '</b></div>' +
              (qt.note ? '<div class="muted small">' + esc(qt.note) + '</div>' : '') +
              '<div class="tool-actions"><a class="btn ghost sm" href="' + qt.url + '" target="_blank" rel="noopener" data-help="Open this quote\'s source in a new tab to verify the price and date yourself.">Open source ↗</a></div>' +
            '</div>').join('') + '</div>' +
        '</div>').join('') + '</div>';
    } else {
      html += '<div class="empty">No price entries matched “' + esc(q) + '”. Try a broader term or browse the glossary below.</div>';
    }
    html += '</div>';

    if ((res.currencies || []).length) {
      html += '<div class="sim-section"><h3>💱 Currency comparison — what everything is worth compared to each other</h3>' +
        '<p class="muted small">Approximate community values cross-referenced from the sources below. Ranges vary by buyer/seller and over time — treat them as guides, not fixed prices. Derived values (noted in the last column) are calculated from the source quotes (e.g. 1 vile ≈ 5,000 gold).</p>' +
        '<div class="table-wrap"><table class="lb currency-table"><thead><tr>' +
          '<th>Item / currency</th><th>Gold</th><th>Vile</th><th>Fresh pants</th><th>PB</th><th>Water (USD)</th><th>Notes &amp; sources</th>' +
        '</tr></thead><tbody>' +
        res.currencies.map((c) =>
          '<tr>' +
            '<td><b>' + esc(c.name) + '</b> <span class="chip">' + esc(c.kind) + '</span></td>' +
            '<td>' + esc(c.gold || '—') + '</td>' +
            '<td>' + esc(c.vile || '—') + '</td>' +
            '<td>' + esc(c.fresh || '—') + '</td>' +
            '<td>' + esc(c.pb || '—') + '</td>' +
            '<td>' + esc(c.water || '—') + '</td>' +
            '<td class="small">' + esc(c.notes || '') + '<div class="chips" style="margin-top:3px">' +
              (c.sources || []).map((s) => '<a class="chip" style="text-decoration:none" href="' + s[1] + '" target="_blank" rel="noopener" data-help="Open source: ' + esc(s[0]) + '">' + esc(s[0]) + ' ↗</a>').join('') +
            '</div></td>' +
          '</tr>').join('') +
        '</tbody></table></div></div>';
    }
    if (units.length) {
      html += '<div class="sim-section"><h3>🔁 Quick conversions — what 1 of each thing costs in everything else</h3>' + quickConversionsHtml(units) + '</div>';
    }
    if (res.fixed) {
      const fx = res.fixed;
      const mech = res.mechanics || {};
      html += '<div class="sim-section"><h3>🏪 Fixed NPC / shop prices (not traded — set by the game)</h3>' +
        '<p class="muted small">' + esc((mech.note) || '') + '</p>' +
        '<details class="sbs-table-wrap" open><summary>Mystic Well (enchanting costs &amp; tokens)</summary><div class="table-wrap"><table class="lb"><thead><tr><th>Tier</th><th>Cost</th><th>Tokens</th></tr></thead><tbody>' +
          (mech.mysticWell || []).map((w) => '<tr><td><b>' + esc(w.tier) + '</b></td><td>' + esc(w.cost) + '</td><td>' + esc(w.tokens) + '</td></tr>').join('') +
        '</tbody></table></div></details>' +
        '<details class="sbs-table-wrap"><summary>Perks — gold cost (' + (fx.perks || []).length + ')</summary><div class="table-wrap"><table class="lb"><thead><tr><th>Perk</th><th>Gold cost</th><th>What it does</th></tr></thead><tbody>' +
          (fx.perks || []).map((p) => '<tr><td><b>' + esc(p.name) + '</b></td><td>' + (p.cost != null ? esc(fmtInt(p.cost)) + 'g' : '—') + '</td><td class="small">' + esc((p.description || []).join(' ')) + '</td></tr>').join('') +
        '</tbody></table></div></details>' +
        '<details class="sbs-table-wrap"><summary>Killstreaks — gold cost (' + (fx.killstreaks || []).length + ')</summary><div class="table-wrap"><table class="lb"><thead><tr><th>Killstreak</th><th>Gold cost</th><th>Interval / category</th></tr></thead><tbody>' +
          (fx.killstreaks || []).map((k) => '<tr><td><b>' + esc(k.name) + '</b></td><td>' + (k.cost != null ? esc(fmtInt(k.cost)) + 'g' : '—') + '</td><td class="small">' + esc((k.interval ? 'every ' + k.interval + ' kills · ' : '') + (k.category || '')) + '</td></tr>').join('') +
        '</tbody></table></div></details>' +
        '<details class="sbs-table-wrap"><summary>Renown upgrades — renown cost (' + (fx.renown || []).length + ')</summary><div class="table-wrap"><table class="lb"><thead><tr><th>Renown upgrade</th><th>Renown costs (per tier)</th><th>Total</th><th>Category</th></tr></thead><tbody>' +
          (fx.renown || []).map((r) => '<tr><td><b>' + esc(r.name) + '</b></td><td class="small">' + esc((r.costs || []).join(' / ')) + '</td><td>' + esc(r.total) + '</td><td class="small">' + esc(r.category || '') + '</td></tr>').join('') +
        '</tbody></table></div></details>' +
      '</div>';
    }
    if ((res.listings || []).length) {
      html += '<div class="sim-section"><h3>Recent PitPal trade listings <span class="muted small">(' + res.listings.length + ')</span></h3>' +
        '<p class="muted small">Recent listings from PitPal\'s public feed — these show what players are offering, not fixed prices. Open PitPal to see the full listing and contact the trader.</p>' +
        '<div class="price-grid">' + res.listings.map((l) =>
          '<div class="price-card">' +
            '<div class="price-head"><span class="price-name">' + esc(l.user) + '</span><span class="chip">' + (l.createdAt ? timeAgo(l.createdAt) + ' ago' : '') + '</span></div>' +
            '<div class="price-aliases">' + (l.has || []).map((it) => mcText(it.name || '') + (it.enchants && it.enchants.length ? ' <span class="muted small">[' + it.enchants.map((e) => esc(String(e.key || '').replace(/_/g, ' ') + ' ' + roman(e.tier))).join(', ') + ']</span>' : '')).join('<br>') + '</div>' +
            (l.description ? '<div class="muted small">“' + esc(l.description) + '”</div>' : '') +
            '<div class="tool-actions"><a class="btn ghost sm" href="' + l.url + '" target="_blank" rel="noopener" data-help="Open PitPal trade listings in a new tab.">Open PitPal ↗</a></div>' +
          '</div>').join('') + '</div></div>';
    }

    html += '<div class="sim-section"><h3>Pit slang glossary <span class="muted small">(' + res.glossary.length + ')</span></h3>';
    if (res.glossary.length) {
      html += '<div class="glossary">' + res.glossary.map((g) =>
        '<div class="gloss-row"><div class="gloss-term">' + esc(g.term) + '</div><div class="gloss-body"><b>' + esc(g.meaning) + '</b>' +
        (g.note ? '<div class="muted small">' + esc(g.note) + '</div>' : '') + '</div></div>').join('') + '</div>';
    } else {
      html += '<div class="empty">No glossary terms matched.</div>';
    }
    html += '</div>';

    html += '<div class="sim-section"><h3>Sources &amp; links <span class="muted small">(' + res.sources.length + ')</span></h3>' +
      '<div class="glossary">' + res.sources.map((s) =>
        '<div class="gloss-row"><div class="gloss-term"><a href="' + s.url + '" target="_blank" rel="noopener" data-help="Open this source in a new tab.">' + esc(s.name) + ' ↗</a></div>' +
        '<div class="gloss-body muted small">' + esc(s.what) + '</div></div>').join('') + '</div></div>';
    html += '<p class="muted small">' + esc(res.disclaimer) + '</p>';
    body.innerHTML = html;
    initPriceCalc(units);
  }

  /* ---------------- Seed tools (Chunkbase launcher, backups, local slime finder) ---------------- */
  const CB_PLATFORMS = [
    ['java_1_21_5', 'Java 1.21.5'], ['java_1_21_4', 'Java 1.21.4'], ['java_1_21_3', 'Java 1.21.3'],
    ['java_1_21_1', 'Java 1.21.1'], ['java_1_21', 'Java 1.21'], ['java_1_20_6', 'Java 1.20.6'],
    ['java_1_20_4', 'Java 1.20.4'], ['java_1_20_2', 'Java 1.20.2'], ['java_1_20_1', 'Java 1.20.1'],
    ['java_1_19_4', 'Java 1.19.4'], ['java_1_19_2', 'Java 1.19.2'], ['java_1_18_2', 'Java 1.18.2'],
    ['java_1_17_1', 'Java 1.17.1'], ['java_1_16_5', 'Java 1.16.5'],
    ['bedrock_1_21_50', 'Bedrock 1.21.50'], ['bedrock_1_21_2', 'Bedrock 1.21.2'],
    ['bedrock_1_20_80', 'Bedrock 1.20.80'], ['bedrock_1_20_10', 'Bedrock 1.20.10'], ['bedrock_1_19_80', 'Bedrock 1.19.80']
  ];

  const CB_APPS = [
    ['seed-map', 'Seed Map', 'Everything on one map: biomes, structures, slime chunks, spawn — the main Chunkbase app.'],
    ['seed-finder', 'Seed Finder', 'Find seeds that match structure/biome conditions near spawn, then open them in the Seed Map.'],
    ['biome-finder', 'Biome Finder', 'Search for any biome and its coordinates.'],
    ['slime-finder', 'Slime Chunk Finder', 'Find slime chunks near your coordinates.'],
    ['stronghold-finder', 'Stronghold Finder', 'Locate strongholds and the End portal.'],
    ['nether-fortress-finder', 'Nether Fortress Finder', 'Find nether fortresses and blaze spawners.'],
    ['endcity-finder', 'End City Finder', 'Find end cities and end ships.'],
    ['village-finder', 'Village Finder', 'Find villages and their biomes.'],
    ['mansion-finder', 'Woodland Mansion Finder', 'Locate woodland mansions.'],
    ['ocean-monument-finder', 'Ocean Monument Finder', 'Find ocean monuments.'],
    ['ancient-city-finder', 'Ancient City Finder', 'Find ancient cities.'],
    ['trial-chamber-finder', 'Trial Chamber Finder', 'Find trial chambers.'],
    ['bastion-remnant-finder', 'Bastion Remnant Finder', 'Find bastions in the Nether.'],
    ['ruined-portal-finder', 'Ruined Portal Finder', 'Find ruined portals.'],
    ['buried-treasure-finder', 'Buried Treasure Finder', 'Find buried treasure chests.'],
    ['shipwreck-finder', 'Shipwreck Finder', 'Find shipwrecks.'],
    ['ocean-ruin-finder', 'Ocean Ruin Finder', 'Find ocean ruins.'],
    ['desert-temple-finder', 'Desert Temple Finder', 'Find desert temples.'],
    ['jungle-temple-finder', 'Jungle Temple Finder', 'Find jungle temples.'],
    ['witch-hut-finder', 'Witch Hut Finder', 'Find witch huts.'],
    ['igloo-finder', 'Igloo Finder', 'Find igloos.'],
    ['pillager-outpost-finder', 'Pillager Outpost Finder', 'Find pillager outposts.'],
    ['mineshaft-finder', 'Mineshaft Finder', 'Find mineshafts.'],
    ['dungeon-finder', 'Dungeon Finder', 'Find dungeons.'],
    ['cave-finder', 'Cave Finder', 'Find caves.'],
    ['ravine-finder', 'Ravine Finder', 'Find ravines.'],
    ['amethyst-geode-finder', 'Amethyst Geode Finder', 'Find amethyst geodes.'],
    ['fossil-finder', 'Fossil Finder', 'Find fossils.'],
    ['trail-ruins-finder', 'Trail Ruins Finder', 'Find trail ruins.'],
    ['abandoned-camp-finder', 'Abandoned Camp Finder', 'Find abandoned camps.'],
    ['desert-well-finder', 'Desert Well Finder', 'Find desert wells.'],
    ['lava-pool-finder', 'Lava Pool Finder', 'Find lava pools.'],
    ['ore-vein-finder', 'Ore Vein Finder', 'Find ore veins.'],
    ['end-gateway-finder', 'End Gateway Finder', 'Find end gateways.'],
    ['enchanted-golden-apple-finder', 'Enchanted Golden Apple Finder', 'Find enchanted golden apples.'],
    ['seed-finder-slimes', 'Slime Seed Finder', 'Find seeds based on where slime chunks should be.'],
    ['spawn-chunks-reader', 'Spawn Chunks Reader', 'Upload level.dat to get your spawn chunks and coordinates.'],
    ['superflat-generator', 'Superflat Generator', 'Create custom superflat presets.'],
    ['block-compendium', 'Block Compendium', 'Reference for block properties (fire, endermen, etc.).']
  ];

  const SEED_BACKUPS = [
    ['MCSeedMap.net', 'https://mcseedmap.net/', 'Online seed map viewer + seed finder for Java & Bedrock — good drop-in when Chunkbase is down.'],
    ['Seedmap.app', 'https://seedmap.app/', 'Online seed map with structure/biome finders and seed-finding tools.'],
    ['MCSeedMap.com', 'https://mcseedmap.com/', 'Minecraft seed map & biome finder for Java and Bedrock editions.'],
    ['Cubiomes Viewer (web)', 'https://cubitect.github.io/cubiomes-viewer/', 'Cubiomes Viewer in the browser — fast biome/structure/seed analysis.'],
    ['Cubiomes Viewer (GitHub)', 'https://github.com/Cubitect/cubiomes-viewer', 'Downloadable desktop viewer — works completely offline.'],
    ['Amidst (GitHub)', 'https://github.com/toolbox4minecraft/amidst', 'Advanced Minecraft seed map & world tool (desktop, open source).']
  ];

  function toolSettings() {
    let s = {};
    try { s = JSON.parse(prefGet('pt_tools', '{}')) || {}; } catch (e) { s = {}; }
    return {
      seed: s.seed !== undefined ? s.seed : '6818724217376179865',
      platform: s.platform || 'java_1_21_5',
      dim: s.dim || 'overworld',
      x: s.x !== undefined ? s.x : '0',
      z: s.z !== undefined ? s.z : '0',
      zoom: s.zoom !== undefined ? s.zoom : '0.5'
    };
  }

  function saveToolSettings(t) {
    prefSet('pt_tools', JSON.stringify(t));
  }

  function cbUrl(slug, t) {
    const base = 'https://www.chunkbase.com/apps/' + slug;
    if (slug === 'seed-map') {
      return base + '#seed=' + encodeURIComponent(t.seed) + '&platform=' + encodeURIComponent(t.platform) +
        '&dimension=' + encodeURIComponent(t.dim) + '&x=' + encodeURIComponent(t.x) +
        '&z=' + encodeURIComponent(t.z) + '&zoom=' + encodeURIComponent(t.zoom);
    }
    return base + '#seed=' + encodeURIComponent(t.seed) + '&platform=' + encodeURIComponent(t.platform);
  }

  /* Local slime-chunk finder (Java Edition algorithm, works offline). */
  function javaStringHash(str) {
    let h = 0;
    for (let i = 0; i < str.length; i++) h = (Math.imul(31, h) + str.charCodeAt(i)) | 0;
    return BigInt(h);
  }

  function seedToBigInt(seedStr) {
    const s = String(seedStr || '0').trim();
    if (/^-?\d+$/.test(s)) return BigInt(s);
    return javaStringHash(s);
  }

  function isSlimeChunk(seedStr, cx, cz) {
    const seed = seedToBigInt(seedStr);
    const x = BigInt(cx), z = BigInt(cz);
    const sum = BigInt.asIntN(64, seed + x * x * 4987142n + x * 5947611n + z * z * 4392871n + z * 389711n);
    const s = sum ^ 987234911n;
    const MASK = (1n << 48n) - 1n;
    let state = (s ^ 0x5DEECE66Dn) & MASK;
    state = (state * 0x5DEECE66Dn + 0xBn) & MASK;
    const bits = Number(state >> 17n);
    const val = bits % 10;
    return val === 0;
  }

  function runSlimeFinder() {
    const out = $('#slimeOut');
    if (!out) return;
    const seedStr = ($('#slimeSeed').value || '0').trim();
    const centerX = Number($('#slimeX').value || 0);
    const centerZ = Number($('#slimeZ').value || 0);
    const radius = Math.max(32, Math.min(4000, Number($('#slimeRadius').value || 500)));
    const cx = Math.floor(centerX / 16);
    const cz = Math.floor(centerZ / 16);
    const rChunks = Math.ceil(radius / 16);
    const found = [];
    for (let dx = -rChunks; dx <= rChunks; dx++) {
      for (let dz = -rChunks; dz <= rChunks; dz++) {
        const x = cx + dx, z = cz + dz;
        if (isSlimeChunk(seedStr, x, z)) found.push({ x: x, z: z, dist: Math.hypot(dx, dz) });
      }
    }
    found.sort((a, b) => a.dist - b.dist);
    const half = 8;
    let cells = '';
    for (let dz = -half; dz <= half; dz++) {
      for (let dx = -half; dx <= half; dx++) {
        const x = cx + dx, z = cz + dz;
        const sl = isSlimeChunk(seedStr, x, z);
        cells += '<div class="slime-cell' + (sl ? ' on' : '') + (dx === 0 && dz === 0 ? ' center' : '') + '" title="chunk ' + x + ', ' + z + (sl ? ' — SLIME' : '') + '"></div>';
      }
    }
    const list = found.slice(0, 30).map((c) =>
      '<tr><td><code>' + c.x + ', ' + c.z + '</code></td><td><code>' + (c.x * 16) + ', ' + (c.z * 16) + '</code></td><td>' + c.dist.toFixed(1) + '</td></tr>').join('');
    out.innerHTML =
      '<div class="slime-summary">Found <b>' + found.length + '</b> slime chunk' + (found.length === 1 ? '' : 's') + ' within ' + radius + ' blocks of (' + centerX + ', ' + centerZ + ') for seed <code>' + esc(seedStr) + '</code>.</div>' +
      '<div class="slime-layout">' +
        '<div class="slime-grid-wrap"><div class="slime-grid">' + cells + '</div>' +
          '<div class="muted small">17×17 chunks around center (' + cx + ', ' + cz + ') · green = slime chunk · outline = center</div></div>' +
        '<div class="table-wrap" style="flex:1;min-width:240px"><table class="lb"><thead><tr><th>Chunk (x, z)</th><th>Block (x, z)</th><th>Distance</th></tr></thead><tbody>' +
          (list || '<tr><td colspan="3" class="muted">No slime chunks in range — try a bigger radius.</td></tr>') +
        '</tbody></table></div>' +
      '</div>';
  }

  function renderTools(app) {
    const t = toolSettings();
    const platOpts = CB_PLATFORMS.map((p) => '<option value="' + p[0] + '"' + (p[0] === t.platform ? ' selected' : '') + '>' + esc(p[1]) + '</option>').join('');
    const dimOpts = [['overworld', 'Overworld'], ['nether', 'Nether'], ['end', 'The End']].map((d) =>
      '<option value="' + d[0] + '"' + (d[0] === t.dim ? ' selected' : '') + '>' + d[1] + '</option>').join('');
    const appCards = CB_APPS.map((a) =>
      '<div class="tool-card">' +
        '<div class="tool-name">' + esc(a[1]) + '</div>' +
        '<div class="tool-desc">' + esc(a[2]) + '</div>' +
        '<div class="tool-actions">' +
          '<a class="btn ghost sm cb-link" data-slug="' + a[0] + '" data-help="Open ' + esc(a[1]) + ' on Chunkbase in a new tab with your seed and platform pre-filled." href="' + cbUrl(a[0], t) + '" target="_blank" rel="noopener">Open ↗</a>' +
          '<button class="btn ghost sm cb-copy" data-slug="' + a[0] + '" data-help="Copy the ' + esc(a[1]) + ' link (with your seed) to the clipboard.">Copy link</button>' +
        '</div>' +
      '</div>').join('');
    const backupCards = SEED_BACKUPS.map((b) =>
      '<div class="tool-card">' +
        '<div class="tool-name">' + esc(b[0]) + '</div>' +
        '<div class="tool-desc">' + esc(b[2]) + '</div>' +
        '<div class="tool-actions"><a class="btn ghost sm" data-help="Open ' + esc(b[0]) + ' in a new tab — backup seed tool." href="' + b[1] + '" target="_blank" rel="noopener">Open ↗</a></div>' +
      '</div>').join('');

    app.innerHTML =
      '<div class="card">' +
        '<h2>🌱 Seed Tools — Chunkbase & backups</h2>' +
        '<p class="muted small">Set your world seed once and every Chunkbase app opens with it pre-filled. Chunkbase blocks embedding, so apps open in a new tab. Backups are listed below in case Chunkbase is down.</p>' +
        '<div class="seed-controls">' +
          '<label>Seed <input id="toolSeed" type="text" value="' + esc(t.seed) + '" placeholder="world seed (number or text)"></label>' +
          '<label>Platform / version <select id="toolPlatform">' + platOpts + '</select></label>' +
          '<label>Dimension <select id="toolDim">' + dimOpts + '</select></label>' +
          '<label>X <input id="toolX" type="text" value="' + esc(t.x) + '" style="width:80px"></label>' +
          '<label>Z <input id="toolZ" type="text" value="' + esc(t.z) + '" style="width:80px"></label>' +
          '<label>Zoom <input id="toolZoom" type="text" value="' + esc(t.zoom) + '" style="width:70px"></label>' +
        '</div>' +
        '<div class="tool-actions" style="margin-top:12px">' +
          '<a class="btn" id="seedMapOpen" href="' + cbUrl('seed-map', t) + '" target="_blank" rel="noopener">🗺 Open Seed Map on Chunkbase</a>' +
          '<button class="btn ghost sm" id="copySeedMap">Copy seed map link</button>' +
          '<button class="btn ghost sm" id="copySeed">Copy seed</button>' +
        '</div>' +
      '</div>' +

      '<div class="card" style="margin-top:16px">' +
        '<h2>🧭 Chunkbase Apps <span class="muted small">(' + CB_APPS.length + ')</span></h2>' +
        '<p class="muted small">Every Chunkbase app, launched with your seed + platform. The Seed Map is the main one — it shows biomes, structures, slime chunks and spawn all on one map.</p>' +
        '<div class="tool-grid">' + appCards + '</div>' +
      '</div>' +

      '<div class="card" style="margin-top:16px">' +
        '<h2>🛟 Backup Seed Tools</h2>' +
        '<p class="muted small">If Chunkbase is down or blocked, use these alternatives.</p>' +
        '<div class="tool-grid">' + backupCards + '</div>' +
      '</div>' +

      '<div class="card" style="margin-top:16px">' +
        '<h2>🟩 Local Slime Chunk Finder <span class="muted small">(offline, Java Edition)</span></h2>' +
        '<p class="muted small">Computed right here with the Java Random algorithm — no internet needed, so it still works if Chunkbase is down. Coordinates are in blocks.</p>' +
        '<div class="seed-controls">' +
          '<label>Seed <input id="slimeSeed" type="text" value="' + esc(t.seed) + '"></label>' +
          '<label>Center X <input id="slimeX" type="text" value="' + esc(t.x) + '" style="width:90px"></label>' +
          '<label>Center Z <input id="slimeZ" type="text" value="' + esc(t.z) + '" style="width:90px"></label>' +
          '<label>Radius (blocks) <input id="slimeRadius" type="text" value="500" style="width:90px"></label>' +
        '</div>' +
        '<div class="tool-actions" style="margin-top:12px"><button class="btn" id="slimeRun">Find slime chunks</button></div>' +
        '<div id="slimeOut" style="margin-top:14px"></div>' +
      '</div>';

    const readTools = () => {
      t.seed = $('#toolSeed').value.trim();
      t.platform = $('#toolPlatform').value;
      t.dim = $('#toolDim').value;
      t.x = $('#toolX').value.trim();
      t.z = $('#toolZ').value.trim();
      t.zoom = $('#toolZoom').value.trim();
      saveToolSettings(t);
      $$('.cb-link').forEach((a) => { a.href = cbUrl(a.dataset.slug, t); });
      const sm = $('#seedMapOpen');
      if (sm) sm.href = cbUrl('seed-map', t);
    };
    ['toolSeed', 'toolPlatform', 'toolDim', 'toolX', 'toolZ', 'toolZoom'].forEach((id) => {
      const el = $('#' + id);
      if (el) { el.addEventListener('input', readTools); el.addEventListener('change', readTools); }
    });
    const copyBtn = (btn, text, label) => {
      copyText(text).then(() => {
        const old = btn.textContent;
        btn.textContent = 'Copied!';
        setTimeout(() => { btn.textContent = old; }, 1200);
      });
    };
    $$('.cb-copy').forEach((btn) => {
      btn.onclick = () => copyBtn(btn, cbUrl(btn.dataset.slug, t));
    });
    const csm = $('#copySeedMap');
    if (csm) csm.onclick = () => copyBtn(csm, cbUrl('seed-map', t));
    const cs = $('#copySeed');
    if (cs) cs.onclick = () => copyBtn(cs, t.seed);
    const run = $('#slimeRun');
    if (run) run.onclick = runSlimeFinder;
    runSlimeFinder();
  }

  /* ---------------- Players hub (favorites, recents, active players) + Year in the Pit ---------------- */
  function favoritesList() {
    try { const v = JSON.parse(prefGet('pt_favorites', '[]')); return Array.isArray(v) ? v : []; } catch (e) { return []; }
  }
  function saveFavorites(list) { prefSet('pt_favorites', JSON.stringify(list.slice(0, 80))); }
  function isFavorite(uuid) { return favoritesList().some((f) => f.uuid === uuid); }
  function favoriteEntry(p) {
    return {
      uuid: p.uuid,
      ign: p.ign || stripMcText(p.name || ''),
      formattedName: p.formattedName || p.name || p.ign || '?',
      formattedLevel: p.formattedLevel || p.level || '',
      ts: Date.now(),
    };
  }
  function toggleFavorite(p) {
    const list = favoritesList();
    const i = list.findIndex((f) => f.uuid === p.uuid);
    if (i === -1) { list.unshift(favoriteEntry(p)); saveFavorites(list); return true; }
    list.splice(i, 1); saveFavorites(list); return false;
  }
  function recentPlayers() {
    try { const v = JSON.parse(prefGet('pt_recent_players', '[]')); return Array.isArray(v) ? v : []; } catch (e) { return []; }
  }
  function recordRecentPlayer(p) {
    if (!p || !p.uuid) return;
    const list = recentPlayers().filter((x) => x.uuid !== p.uuid);
    list.unshift(favoriteEntry(p));
    prefSet('pt_recent_players', JSON.stringify(list.slice(0, 30)));
  }
  function clearRecentPlayers() { prefSet('pt_recent_players', '[]'); }

  function hubCard(p, opts) {
    opts = opts || {};
    const uuid = p.uuid || '';
    const mode = state.displayMode;
    const showNames = mode === 'names';
    const face = (showNames && uuid) ? avatarHtml(uuid, 'sm', false, 64) : '<div class="avatar sm demo">' + (showNames ? '👤' : '🔒') + '</div>';
    const nm = showNames ? mcText(p.formattedName || p.name || p.ign || '?')
      : (mode === 'tags' ? '<span class="owner-tag">' + esc(tagFor(uuid)) + '</span>' : obfBlocks(8));
    const level = showNames ? mcText(p.level || p.formattedLevel || '') : '';
    const res = [];
    if (opts.resources) {
      if (p.vile) res.push('<span class="chip" data-help="Chunk of Vile — the main high-value trade currency (≈ 1 stack of 64 = $4–6 water, NamuWiki).">vile ' + fmtInt(p.vile) + '</span>');
      if (p.cactus) res.push('<span class="chip">cactus ' + fmtInt(p.cactus) + '</span>');
      if (p.feathers) res.push('<span class="chip">feathers ' + fmtInt(p.feathers) + '</span>');
      if (p.gems) res.push('<span class="chip">gems ' + fmtInt(p.gems) + '</span>');
      if (!res.length) res.push('<span class="chip muted">no pure shown</span>');
    }
    const fav = (opts.favorite !== false && uuid)
      ? '<button class="hub-fav' + (isFavorite(uuid) ? ' on' : '') + '" data-fav="' + esc(uuid) + '" data-help="Save or remove this player in your local Favorites (stored only in this browser).">' + (isFavorite(uuid) ? '★' : '☆') + '</button>'
      : '';
    return '<div class="hub-card">' + fav +
      '<a class="hub-link" href="#/players/' + encodeURIComponent(p.ign || uuid || p.name || '') + '">' +
        face +
        '<div class="hub-name">' + nm + '</div>' +
        (level ? '<div class="hub-level">' + level + '</div>' : '') +
        (res.length ? '<div class="chips hub-chips">' + res.join('') + '</div>' : '') +
      '</a></div>';
  }

  function wrappedGlobalHtml(wstats, wipe) {
    if (!wstats || !wstats.success || !wstats.stats) {
      return '<div class="notice">Global “Year in the Pit” stats come from PitPal’s public API and need the full backend (Render / Cloudflare Worker / local server).' +
        (wstats && wstats.error ? ' ' + esc(wstats.error) : '') + '</div>';
    }
    const s = wstats.stats;
    const lost = s.resourcesLost || {};
    let html = '<div class="stat-strip">' +
      miniStat('Players this year', fmtInt(s.playersThisYear || 0)) +
      miniStat('Total players tracked', fmtInt(s.totalPlayers || 0)) +
      miniStat('Wipes this year', fmtInt(s.wipesThisYear || 0)) +
      miniStat('Lost to wipes', fmtInt(lost.vile || 0) + ' vile · ' + fmtInt(lost.feathers || 0) + ' feathers · ' + fmtInt(lost.cactus || 0) + ' cactus · ' + fmtInt(lost.gems || 0) + ' gems') +
      '</div>';
    if (wipe && wipe.success && wipe.wipe && wipe.wipe.latestWipeAt) {
      const w = wipe.wipe;
      html += '<p class="muted small">🕒 Latest wipe: <b>' + timeAgo(Date.parse(w.latestWipeAt)) + ' ago</b>' +
        (w.name ? ' — wiped player: ' + mcText(w.name) + ' ' + mcText(w.level || '') : '') + '</p>';
    }
    html += '<div class="muted small">Year: <b>' + esc(s.year || new Date().getFullYear()) + '</b> · Source: PitPal public API (wrapped-stats / latest-wipe).</div>';
    return html;
  }

  async function renderPlayersHub(app, query) {
    const q0 = query.get('q') || '';
    app.innerHTML = '<div class="spinner">Loading players hub…</div>';
    const [active, wstats, wipe, recentSrv, recentLocal, favs] = await Promise.all([
      api('/api/pitpal/active?limit=12').catch((e) => ({ success: false, error: String(e) })),
      api('/api/pitpal/wrapped-stats').catch(() => ({ success: false })),
      api('/api/pitpal/latest-wipe').catch(() => ({ success: false })),
      api('/api/recent?limit=8').catch(() => ({ success: false, players: [] })),
      Promise.resolve(recentPlayers()),
      Promise.resolve(favoritesList()),
    ]);
    const prefsOn = prefsEnabled();
    let html = '<div class="hub-page">';
    html += '<div class="card">' +
      '<h2>👥 Players</h2>' +
      '<p class="muted small">Search any Pit player, keep local <b>Favorites</b> and <b>Recent searches</b> (stored in this browser only — no account needed), see <b>Active Players</b>, and jump into the global <b>Year in the Pit</b> recap. Everything PitPal’s player page offers, wired into our full profiles (stats, inventories, item history, skin history, sessions, pricing).</p>' +
      '<form id="hubSearchForm" class="inline-form" autocomplete="off">' +
        '<input id="hubSearchInput" list="hubAcList" placeholder="Search a player by IGN or UUID…" value="' + esc(q0) + '" data-help="Type a player name; suggestions come from PitPal autocomplete plus players cached on this site.">' +
        '<datalist id="hubAcList"></datalist>' +
        '<button class="btn" type="submit" data-help="Open the full profile for the typed player.">🔍 Look up player</button>' +
      '</form>' +
      '<div class="tool-actions" style="margin-top:8px">' +
        '<a class="btn ghost sm" href="#/wrapped" data-help="Open Year in the Pit: global stats for this year plus a personal recap for any player.">📅 Year in the Pit</a>' +
        '<a class="btn ghost sm" href="#/leaderboard?scope=global" data-help="Open the global leaderboards.">🏆 Leaderboards</a>' +
        '<a class="btn ghost sm" href="#/search" data-help="Open Global Search: players, items, enchants, prices, glossary, pages.">🔎 Search everything</a>' +
      '</div>' +
    '</div>';

    html += '<div class="card"><h2>📅 The Pit this year</h2>' + wrappedGlobalHtml(wstats, wipe) +
      '<div class="tool-actions"><a class="btn ghost sm" href="#/wrapped" data-help="Open the Year in the Pit page.">Open Year in the Pit →</a></div></div>';

    html += '<div class="card"><h2>⭐ Favorite accounts <span class="muted small">(' + favs.length + ')</span></h2>' +
      (prefsOn ? '' : '<div class="notice">Browser storage is turned off in Settings, so favorites and recent searches can’t be saved right now.</div>') +
      (favs.length
        ? '<div class="hub-grid">' + favs.map((f) => hubCard(f)).join('') + '</div>'
        : '<div class="empty">No favorites yet. Click the ☆ on any player card here or the ☆ Favorite button on a profile to pin players here.</div>') +
      '</div>';

    html += '<div class="card"><h2>🕘 Recent searches <span class="muted small">(' + recentLocal.length + ')</span>' +
      (recentLocal.length ? ' <button class="btn ghost sm" id="clearRecents" data-help="Clear the list of recently viewed players stored in this browser.">Clear</button>' : '') + '</h2>' +
      (recentLocal.length
        ? '<div class="hub-grid">' + recentLocal.map((f) => hubCard(f)).join('') + '</div>'
        : '<div class="empty">Players you look up will appear here (stored only in this browser).</div>') +
      '</div>';

    html += '<div class="card"><h2>🟢 Active players <span class="muted small">(random high-XP Pit players · PitPal)</span> ' +
      '<button class="btn ghost sm" id="shuffleActive" data-help="Fetch another random set of active high-XP players from PitPal.">🎲 Shuffle</button></h2>';
    if (active && active.success && (active.players || []).length) {
      html += '<div class="hub-grid">' + active.players.map((p) => hubCard(p, { resources: true })).join('') + '</div>' +
        '<div class="muted small" style="margin-top:6px">“Active” = random high-XP players from PitPal’s public API, with their pure shown (vile / cactus / feathers / gems). Source: pitpal.rocks.</div>';
    } else {
      html += '<div class="notice">Active players need the full backend (PitPal blocks cross-origin browser calls' + (active && active.error ? ': ' + esc(active.error) : '') + ').</div>';
    }
    html += '</div>';

    if (recentSrv && (recentSrv.players || []).length) {
      html += '<div class="card"><h2>🕒 Recently looked up on this site <span class="muted small">(' + recentSrv.players.length + ')</span></h2>' +
        '<div class="player-grid">' + recentSrv.players.map(playerCard).join('') + '</div></div>';
    }
    html += '</div>';
    app.innerHTML = html;

    const form = $('#hubSearchForm');
    if (form) form.onsubmit = (e) => {
      e.preventDefault();
      const v = $('#hubSearchInput').value.trim();
      if (v) location.hash = '#/players/' + encodeURIComponent(v);
    };
    const input = $('#hubSearchInput');
    const dl = $('#hubAcList');
    if (input && dl) {
      let timer = null;
      input.addEventListener('input', () => {
        clearTimeout(timer);
        const v = input.value.trim();
        if (v.length < 2) { dl.innerHTML = ''; return; }
        timer = setTimeout(async () => {
          let list = [];
          try {
            const r = await api('/api/pitpal/autocomplete?q=' + encodeURIComponent(v) + '&limit=8');
            if (r && r.success) list = r.players || [];
          } catch (e) { /* fall through */ }
          if (!list.length) {
            try { const r2 = await api('/api/search?q=' + encodeURIComponent(v)); list = r2.players || []; } catch (e2) { list = []; }
          }
          dl.innerHTML = list.map((p) => '<option value="' + esc(p.ign || p.name || '') + '">' + esc(stripMcText(p.formattedName || p.name || p.ign || '')) + '</option>').join('');
        }, 200);
      });
    }
    const clearBtn = $('#clearRecents');
    if (clearBtn) clearBtn.onclick = () => { clearRecentPlayers(); renderPlayersHub(app, query); };
    const shuffleBtn = $('#shuffleActive');
    if (shuffleBtn) shuffleBtn.onclick = () => renderPlayersHub(app, query);
    const pool = [].concat(active && active.players ? active.players : [], recentSrv && recentSrv.players ? recentSrv.players : [], favs, recentLocal);
    $$('.hub-fav').forEach((btn) => {
      btn.onclick = (e) => {
        e.preventDefault();
        e.stopPropagation();
        const p = pool.find((x) => x.uuid === btn.dataset.fav);
        if (!p) return;
        toggleFavorite(p);
        renderPlayersHub(app, query);
      };
    });
  }

  async function renderWrapped(app, query) {
    const q = (query.get('q') || '').trim();
    app.innerHTML = '<div class="spinner">Loading Year in the Pit…</div>';
    const [wstats, wipe] = await Promise.all([
      api('/api/pitpal/wrapped-stats').catch(() => ({ success: false })),
      api('/api/pitpal/latest-wipe').catch(() => ({ success: false })),
    ]);
    let html = '<div class="hub-page"><div class="card">' +
      '<h2>📅 Year in the Pit</h2>' +
      '<p class="muted small">The Pit’s yearly recap: <b>global stats for the year</b> (PitPal public API) and a <b>personal recap</b> for any player built from our own tracked data — playtime, kills, XP, gold, combat, sessions, mystic items, tokens and favourite enchants.</p>' +
      '<div id="wrappedGlobal">' + wrappedGlobalHtml(wstats, wipe) + '</div>' +
      '<form id="wrappedForm" class="inline-form" autocomplete="off" style="margin-top:12px">' +
        '<input id="wrappedInput" placeholder="Player name or UUID (e.g. ElReyCurro)…" value="' + esc(q) + '" data-help="Type the player whose Year in the Pit recap you want to build.">' +
        '<button class="btn" type="submit" data-help="Build a Year in the Pit recap for this player from their stats, sessions and items.">📅 Build recap</button>' +
      '</form>' +
      (q ? '<div id="wrappedBody" class="spinner" style="margin-top:12px">Loading ' + esc(q) + '’s recap…</div>' : '<div class="empty" style="margin-top:12px">Type a player name above to build their recap.</div>') +
    '</div></div>';
    app.innerHTML = html;
    const form = $('#wrappedForm');
    if (form) form.onsubmit = (e) => {
      e.preventDefault();
      const v = $('#wrappedInput').value.trim();
      if (v) location.hash = '#/wrapped?q=' + encodeURIComponent(v);
    };
    if (!q) return;
    let res;
    try { res = await api('/api/player/' + encodeURIComponent(q)); } catch (e) { res = { success: false, error: String(e) }; }
    const body = $('#wrappedBody');
    if (!body || !body.isConnected) return;
    body.classList.remove('spinner');
    if (!res.success) { body.innerHTML = '<div class="error">' + esc(res.error || 'Could not load player') + '</div>'; return; }
    const p = res.data;
    const st = p.stats || {};
    const pr = res.presence || {};
    let wp = null;
    try {
      const w = await api('/api/pitpal/wrapped?uuid=' + encodeURIComponent(p.uuid));
      if (w && w.success) wp = w.positions;
    } catch (e) { wp = null; }
    await loadEnchantData();
    const enchInfo = {};
    ((state.enchantData && state.enchantData.enchants) || []).forEach((e) => { enchInfo[e.key] = e; });
    const enchCount = {};
    let tokens = 0;
    let rares = 0;
    (p.mystics || []).forEach((m) => {
      (m.enchants || []).forEach((e) => {
        if (!e || !e.key) return;
        const info = enchInfo[e.key];
        const nm = info ? info.name : String(e.key).replace(/_/g, ' ');
        enchCount[nm] = (enchCount[nm] || 0) + 1;
        tokens += Number(e.tier) || 0;
        if (info && info.rare) rares += 1;
      });
    });
    const topEnch = Object.keys(enchCount).sort((a, b) => enchCount[b] - enchCount[a]).slice(0, 10);
    const year = (wstats && wstats.success && wstats.stats && wstats.stats.year) || new Date().getFullYear();
    const totalYearPlayers = (wstats && wstats.success && wstats.stats && wstats.stats.playersThisYear) || 0;
    let wpHtml = '';
    if (wp && typeof wp === 'object') {
      const rows = [];
      const fmtPos = (label, v, valFmt) => {
        if (!v || typeof v !== 'object' || v.rank == null) return;
        rows.push('<div class="wrapped-rank"><span>' + esc(label) + '</span><b>#' + fmtInt(v.rank) + '</b>' +
          '<span class="muted small">of ' + fmtInt(wp.totalPlayers || totalYearPlayers || 0) + ' players this year' + (v.value != null ? ' · ' + (valFmt ? valFmt(v.value) : fmtInt(v.value)) : '') + '</span></div>');
      };
      fmtPos('Kills rank', wp.kills);
      fmtPos('Playtime rank', wp.playtime, (v) => fmtPlaytime(v));
      fmtPos('XP rank', wp.xp);
      if (rows.length) wpHtml = '<div class="wrapped-ranks"><h3>🏅 PitPal year rankings <span class="muted small">(' + esc(wp.year || year) + ')</span></h3>' + rows.join('') + '<div class="muted small">Source: PitPal public API (wrapped-year-positions).</div></div>';
    }
    const summary = (p.name || 'This player') + ' spent ' + fmtPlaytime(p.playtime) + ' in The Pit, got ' + fmtInt(st.kills || 0) + ' kills (K/D ' +
      (Number(st.kdr) || 0).toFixed(2) + '), earned ' + fmtGold(st.lifetimeGold || 0) + ' lifetime gold and reached ' + stripMcText(p.formattedLevel || ('level ' + p.level)) + '.';
    body.innerHTML =
      '<div class="wrapped-head">' + (state.displayMode === 'names' ? avatarHtml(p.uuid, 'lg', false, 96) : '<div class="avatar lg demo">📅</div>') +
        '<div><div class="wrapped-title">Pit Wrapped <span class="muted">' + esc(year) + '</span></div>' +
        '<div class="wrapped-name">' + (state.displayMode === 'names' ? mcText(p.formattedName || p.name) : esc(stripMcText(p.name || ''))) + '</div>' +
        '<div class="muted small">' + esc(summary) + '</div></div></div>' +
      '<div class="stat-strip" style="margin-top:12px">' +
        miniStat('Playtime', fmtPlaytime(p.playtime)) +
        miniStat('Kills', fmtInt(st.kills || 0)) +
        miniStat('K/D', (Number(st.kdr) || 0).toFixed(2)) +
        miniStat('K+A/D', (Number(st.kadr) || 0).toFixed(2)) +
        miniStat('XP', fmtInt(st.xp || 0)) +
        miniStat('Lifetime gold', fmtGold(st.lifetimeGold || 0)) +
        miniStat('Best streak', fmtInt(st.highestStreak || 0)) +
        miniStat('Renown', fmtInt(p.renown || st.renown || 0)) +
      '</div>' +
      '<div class="stat-strip" style="margin-top:8px">' +
        miniStat('Contracts', fmtInt(st.contracts || 0)) +
        miniStat('Tier III mystics', fmtInt(st.tierThrees || 0)) +
        miniStat('Mystic items held', fmtInt((p.mystics || []).length)) +
        miniStat('Enchant tokens held', fmtInt(tokens)) +
        miniStat('RARE! enchants held', fmtInt(rares)) +
        miniStat('Tracked sessions', fmtInt(pr.sessionCount || 0)) +
        miniStat('Tracked online time', fmtDuration(pr.totalTrackedMs || 0)) +
        miniStat('Bounty', fmtGold(p.bounty || 0)) +
      '</div>' +
      (topEnch.length ? '<div class="wrapped-ench"><h3>✨ Favourite enchants <span class="muted small">(most common across their mystic items)</span></h3><div class="chips big">' +
        topEnch.map((nm) => '<span class="chip">' + esc(nm) + ' ×' + enchCount[nm] + '</span>').join('') + '</div></div>' : '') +
      wpHtml +
      '<div class="tool-actions" style="margin-top:12px">' +
        '<a class="btn" href="#/players/' + encodeURIComponent(p.uuid) + '" data-help="Open the full player profile: stats, inventories, item history, sessions and skin history.">Open full profile →</a>' +
        '<a class="btn ghost sm" href="#/players" data-help="Back to the Players hub.">👥 Players hub</a>' +
      '</div>';
  }

  /* ---------------- Settings ---------------- */
  async function renderSettings(app) {
    let info;
    try { info = await api('/api/info'); } catch (err) { info = { hasKey: false, demo: false, cachedPlayers: 0, itemCount: 0 }; }
    state.info = info;
    const noKeyHosting = info.static || info.serverless;
    const keySection = noKeyHosting
      ? (info.static
          ? '<div class="notice">🌐 Static GitHub Pages version — Pit data comes from PitPanda\'s public API (no key needed). Quakecraft stats, leaderboards and global rankings come <b>keyless from Crafty.gg</b> (no key needed). Optionally paste a Hypixel API key kept only in this browser (below) for the full raw <code>stats.Quake</code> fields. Saving a server-wide key needs the local Python server.</div>' +
            '<h3>Hypixel API key (browser only - optional full raw stats for all games on static Pages)</h3>' +
            '<p class="muted small">Stored in <code>localStorage</code> as <code>pt_hypixel_key</code> (only if browser preferences are on) and sent only to <code>api.hypixel.net</code> when you look up a game. Without it, every game uses keyless Crafty.gg data.</p>' +
            '<form id="quakeKeySettingsForm" class="inline-form" autocomplete="off">' +
              '<input id="quakeKeySettingsInput" type="password" placeholder="Paste your Hypixel API key (optional)" value="' + esc(browserHypixelKey()) + '" data-help="Optional Hypixel API key stored only in this browser for the full raw Hypixel stats on the static GitHub Pages version.">' +
              '<button class="btn" type="submit" data-help="Save this optional browser-only Hypixel API key for full raw Hypixel stats.">Save browser key</button>' +
              '<button class="btn ghost" type="button" id="quakeKeyClear" data-help="Remove the browser-only Hypixel API key from this browser.">Clear browser key</button>' +
            '</form>' +
            '<div id="quakeKeySettingsMsg"></div>'
          : '<div class="notice">☁️ Cloudflare Worker + D1 version — Pit data comes from PitPanda\'s public API, so a Hypixel API key isn\'t needed for Pit. Quakecraft stats, leaderboards and global rankings come <b>keyless from Crafty.gg</b>. ' +
            (info.hasKey
              ? 'A <code>HYPIXEL_API_KEY</code> Worker secret is configured, so the full raw <code>stats.Quake</code> fields are shown too.'
              : 'Optionally set the <code>HYPIXEL_API_KEY</code> Worker secret (<code>wrangler secret put HYPIXEL_API_KEY</code>) for the full raw <code>stats.Quake</code> fields.') + '</div>')
      : '<p>Hypixel API key: <b class="' + (info.hasKey ? 'ok' : 'bad') + '">' + (info.hasKey ? 'Configured' : 'Not set') + '</b> <span class="muted small">(optional for Quakecraft — Crafty.gg keyless data works without it)</span></p>' +
        '<form id="keyForm" class="inline-form" autocomplete="off">' +
          '<input id="keyInput" type="password" placeholder="Paste your Hypixel API key">' +
          '<button class="btn" type="submit">Save key</button>' +
        '</form>' +
        '<p class="muted small">Get a free key at <a href="https://developer.hypixel.net/" target="_blank" rel="noopener">developer.hypixel.net</a> ' +
        '(create an app → API key). The key is stored locally in <code>data/config.json</code> and only sent to <code>api.hypixel.net</code>. It powers live Pit lookups and the <b>full raw Quakecraft stats</b> (without it, Quakecraft uses keyless Crafty.gg data).</p>' +
        '<div id="keyMsg"></div>';
    app.innerHTML =
      '<div class="card narrow">' +
        '<h2>Settings</h2>' +
        '<p class="muted small">🚀 <a href="#/setup" data-help="Open Stackflow Setup: fill in tokens/hooks once and it configures GitHub Pages, Render, Cloudflare Worker + D1 and the keep-alive cron for you.">Open Stackflow Setup</a> — automate the whole deploy stack (GitHub Pages, Render, Cloudflare Worker + D1, keep-alive cron) from one page.</p>' +
        keySection +
        '<hr>' +
        '<p class="muted small">Demo mode: <b>' + (info.demo ? 'on' : 'off') + '</b> · Cached players: ' + info.cachedPlayers +
        ' · Indexed mystics: ' + info.itemCount + '</p>' +
        (info.demo ? '<p class="muted small">Demo players: ' +
          ['PitPandaFan', 'DemoKnight', 'MysticCollector'].map((n) =>
            '<a href="#/players/' + encodeURIComponent(n) + '">' + n + '</a>').join(' · ') + '</p>' : '') +
        '<hr>' +
        '<h3>Privacy &amp; Browser Storage</h3>' +
        '<p class="muted small">This site can save a few preferences in <b>your browser\'s localStorage</b> so they persist between visits. Nothing is sent to the server. Stored items:</p>' +
        '<ul class="source-list">' +
          '<li><code>pt_display_mode</code> — your Display mode choice (Names / Tags / Obscure). Current: <b>' + esc(state.displayMode) + '</b></li>' +
          '<li><code>pt_game</code> — the selected Hypixel game (Pit, Quakecraft, Bed Wars, SkyWars, … or Network). Current: <b>' + esc((gameDef(state.game) || {}).label || state.game) + '</b></li>' +
          '<li><code>pt_quake_watch</code>, <code>pt_quake_recent</code>, <code>pt_quake_snaps</code> — Quakecraft tracked players, recent lookups and stat snapshots (snapshots are localStorage on static GitHub Pages; server/Worker keeps them in SQLite/D1).</li>' +
          '<li><code>pt_game_watch</code>, <code>pt_game_recent</code>, <code>pt_game_snaps</code> — tracked players, recent lookups and stat snapshots for every other Hypixel game (per game).</li>' +
          '<li><code>pt_hypixel_key</code> — optional Hypixel API key kept only in this browser for the full raw Hypixel stats on the static GitHub Pages version. It is sent only to <code>api.hypixel.net</code>.</li>' +
          '<li><code>pt_tools</code> — Seed Tools inputs (seed, platform/version, dimension, x, z, zoom).</li>' +
          '<li><code>pt_favorites</code>, <code>pt_recent_players</code>, <code>pt_home_lbs</code>, <code>pt_search_mode</code> — Players hub favorites/recents, home leaderboard picks and the top-bar search type.</li>' +
          '<li><code>pt_prefs_enabled</code> — whether storing preferences is allowed (<b>' + (prefsEnabled() ? 'on' : 'off') + '</b>).</li>' +
        '</ul>' +
        '<div class="pref-box">' +
          '<label class="pref-toggle"><input type="checkbox" id="prefEnabled"' + (prefsEnabled() ? ' checked' : '') + '> <b>Store my preferences in this browser</b> <span class="muted small">(default: on — you can turn it off at any time)</span></label>' +
          '<p class="muted small">If you turn this off, the site stops reading and writing these preferences and deletes what is already stored. You will need to pick your display mode and seed again on this browser.</p>' +
          '<div class="tool-actions">' +
            '<button class="btn ghost sm" id="prefClear" data-help="Delete all preferences saved in this browser (display mode, seed tools settings) and reset to defaults.">Clear saved preferences now</button>' +
          '</div>' +
          '<div id="prefMsg"></div>' +
        '</div>' +
        '<hr>' +
        '<h3>Data Sources</h3>' +
        '<ul class="source-list">' +
          '<li><b class="ok">PitPanda public API</b> — keyless fallback, active right now: cached Pit player stats, global leaderboards, global ranks, scammer flags, random players.</li>' +
          '<li><b class="ok">Crafty.gg public API</b> — keyless stats for <b>every Hypixel game</b> (Bed Wars, SkyWars, Duels, Murder Mystery, Build Battle, UHC, Speed UHC, Mega Walls, Blitz, TNT Games, Cops and Crims, Smash Heroes, Warlords, Wool Wars, Arcade, Arena Brawl, Paintball, Quakecraft, Turbo Kart Racers, VampireZ, Walls, Crazy Walls, SkyClash, Pit + Network), leaderboards for every game and global rankings. No key needed.</li>' +
          (info.serverless ? '<li><b class="ok">Cloudflare D1</b> — item tracking, item events, snapshots, Quakecraft snapshots, leaderboard cache and presence sessions.</li>' : '') +
          '<li><b>Hypixel API</b> — live Pit data (inventories, loadout, item tracking, online status); optional for the complete raw Quakecraft <code>stats.Quake</code> fields (shots fired, distance, tournament, map votes, cosmetics, settings, weekly/monthly kills).</li>' +
          '<li><b>Mojang API</b> — username → UUID resolution.</li>' +
          '<li><b>Crafatar</b> — player avatars.</li>' +
        '</ul>' +
        '<p class="muted small">Keyboard: press <code>/</code> to focus the player search · <code>Esc</code> closes popups.</p>' +
      '</div>';

    const syncModeButtons = () => $$('#modeSwitch button').forEach((b) => b.classList.toggle('active', b.dataset.mode === state.displayMode));
    const prefEnabled = $('#prefEnabled');
    if (prefEnabled) {
      prefEnabled.onchange = () => {
        setPrefsEnabled(prefEnabled.checked);
        if (!prefEnabled.checked) {
          state.displayMode = 'names';
          state.cardModes = {};
          syncModeButtons();
        }
        const msg = $('#prefMsg');
        if (msg) msg.innerHTML = prefEnabled.checked
          ? '<div class="ok">Preferences will now be saved in this browser.</div>'
          : '<div class="ok">Preferences disabled — stored preferences were deleted and nothing will be saved in this browser.</div>';
      };
    }
    const prefClear = $('#prefClear');
    if (prefClear) {
      prefClear.onclick = () => {
        prefClearAll();
        state.displayMode = 'names';
        state.cardModes = {};
        syncModeButtons();
        const msg = $('#prefMsg');
        if (msg) msg.innerHTML = '<div class="ok">Saved preferences cleared (display mode reset to Names, seed tools reset to defaults).</div>';
      };
    }

    const keyForm = $('#keyForm');
    if (keyForm) keyForm.onsubmit = async (e) => {
      e.preventDefault();
      const key = $('#keyInput').value.trim();
      const msg = $('#keyMsg');
      if (!key) { msg.innerHTML = '<div class="error">Paste a key first.</div>'; return; }
      try {
        const res = await fetch('/api/config', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ api_key: key })
        }).then((r) => r.json());
        if (res.success) {
          msg.innerHTML = '<div class="ok">Saved. You can search players now.</div>';
          $('#keyInput').value = '';
          state.info = await api('/api/info');
        } else {
          msg.innerHTML = '<div class="error">' + esc(res.error || 'Could not save key') + '</div>';
        }
      } catch (err) {
        msg.innerHTML = '<div class="error">' + esc(err) + '</div>';
      }
    };
    const qkForm = $('#quakeKeySettingsForm');
    if (qkForm) qkForm.onsubmit = (e) => {
      e.preventDefault();
      const val = ($('#quakeKeySettingsInput') && $('#quakeKeySettingsInput').value || '').trim();
      const msg = $('#quakeKeySettingsMsg');
      saveBrowserHypixelKey(val);
      if (msg) msg.innerHTML = val ? '<div class="ok">Browser key saved (pt_hypixel_key). Open the Quakecraft page to look up players.</div>' : '<div class="ok">Browser key cleared.</div>';
    };
    const qkClear = $('#quakeKeyClear');
    if (qkClear) qkClear.onclick = () => {
      saveBrowserHypixelKey('');
      const inp = $('#quakeKeySettingsInput');
      if (inp) inp.value = '';
      const msg = $('#quakeKeySettingsMsg');
      if (msg) msg.innerHTML = '<div class="ok">Browser key removed from this browser.</div>';
    };
  }

  /* ---------------- Stackflow Setup (automates GitHub / Render / Cloudflare / keep-alive) ---------------- */
  let NACL_LOADING = null;
  function loadNacl() {
    if (window.nacl && window.nacl.box) return Promise.resolve(window.nacl);
    if (!NACL_LOADING) {
      NACL_LOADING = new Promise((resolve, reject) => {
        const s = document.createElement('script');
        s.src = 'https://cdn.jsdelivr.net/npm/tweetnacl@1.0.3/nacl-fast.min.js';
        s.onload = () => (window.nacl && window.nacl.box) ? resolve(window.nacl) : reject(new Error('tweetnacl loaded but nacl.box is missing'));
        s.onerror = () => { NACL_LOADING = null; reject(new Error('Could not load tweetnacl (needed to encrypt GitHub secrets in the browser). Check your connection/ad-blocker and try again.')); };
        document.head.appendChild(s);
      });
    }
    return NACL_LOADING;
  }
  function b64ToBytes(b64) {
    const bin = atob(String(b64 || '').replace(/\s+/g, ''));
    const out = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
    return out;
  }
  function bytesToB64(bytes) {
    let s = '';
    for (let i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
    return btoa(s);
  }
  async function ghEncryptSecret(nacl, value, pubKeyB64) {
    const pk = b64ToBytes(pubKeyB64);
    const msg = new TextEncoder().encode(value);
    const eph = nacl.box.keyPair();
    const nonce = new Uint8Array(nacl.box.nonceLength);
    const enc = nacl.box(msg, nonce, pk, eph.secretKey);
    const out = new Uint8Array(eph.publicKey.length + enc.length);
    out.set(eph.publicKey, 0);
    out.set(enc, eph.publicKey.length);
    return bytesToB64(out);
  }
  async function ghApi(token, method, path, body) {
    const res = await fetch('https://api.github.com' + path, {
      method: method || 'GET',
      headers: Object.assign({
        'Authorization': 'Bearer ' + token,
        'Accept': 'application/vnd.github+json',
        'X-GitHub-Api-Version': '2022-11-28',
      }, body ? { 'Content-Type': 'application/json' } : {}),
      body: body ? JSON.stringify(body) : undefined,
    });
    let data = null;
    try { data = await res.json(); } catch (e) { data = null; }
    if (!res.ok) {
      const msg = (data && data.message) ? data.message : ('HTTP ' + res.status);
      const err = new Error(msg);
      err.status = res.status;
      err.data = data;
      throw err;
    }
    return data;
  }
  async function saveGhSecret(token, owner, repo, name, value) {
    const nacl = await loadNacl();
    const pk = await ghApi(token, 'GET', '/repos/' + owner + '/' + repo + '/actions/secrets/public-key');
    const enc = await ghEncryptSecret(nacl, value, pk.key);
    await ghApi(token, 'PUT', '/repos/' + owner + '/' + repo + '/actions/secrets/' + encodeURIComponent(name), { encrypted_value: enc, key_id: pk.key_id });
  }
  async function saveGhVariable(token, owner, repo, name, value) {
    try {
      await ghApi(token, 'POST', '/repos/' + owner + '/' + repo + '/actions/variables', { name: name, value: value });
    } catch (e) {
      if (e.status === 409) await ghApi(token, 'PATCH', '/repos/' + owner + '/' + repo + '/actions/variables/' + encodeURIComponent(name), { name: name, value: value });
      else throw e;
    }
  }
  async function cfApi(token, method, path, body) {
    const res = await fetch('https://api.cloudflare.com/client/v4' + path, {
      method: method || 'GET',
      headers: Object.assign({ 'Authorization': 'Bearer ' + token }, body ? { 'Content-Type': 'application/json' } : {}),
      body: body ? JSON.stringify(body) : undefined,
    });
    let data = null;
    try { data = await res.json(); } catch (e) { data = null; }
    if (!res.ok || (data && data.success === false)) {
      const msg = (data && data.errors && data.errors[0] && data.errors[0].message) || ('HTTP ' + res.status);
      const err = new Error(msg);
      err.status = res.status;
      err.data = data;
      throw err;
    }
    return data;
  }
  function setupLog(msg, kind) {
    const el = $('#setupLog');
    if (!el) return;
    const t = new Date().toLocaleTimeString();
    const cls = kind === 'ok' ? 'ok' : kind === 'err' ? 'bad' : kind === 'warn' ? 'gold' : 'muted';
    el.innerHTML += '<div class="setup-line"><span class="muted small">' + esc(t) + '</span> <span class="' + cls + '">' + msg + '</span></div>';
    el.scrollTop = el.scrollHeight;
  }
  function setupVal(id) {
    const el = document.getElementById(id);
    return el ? String(el.value || '').trim() : '';
  }
  function setupResultHtml(links) {
    const cards = links.filter((l) => l && l.url).map((l) =>
      '<a class="setup-link-card" href="' + esc(l.url) + '" target="_blank" rel="noopener">' +
        '<div class="setup-link-title">' + esc(l.title) + '</div>' +
        '<div class="setup-link-url">' + esc(l.url) + '</div>' +
        (l.note ? '<div class="muted small">' + esc(l.note) + '</div>' : '') +
      '</a>').join('');
    return cards ? '<h3>Your stack</h3><div class="setup-links">' + cards + '</div>' : '';
  }

  async function renderSetup(app) {
    const defaultOwner = 'BountyHunterCrypto';
    const defaultRepo = 'PitTool';
    app.innerHTML =
      '<div class="setup-page">' +
        '<div class="card">' +
          '<h2>🚀 Stackflow Setup <span class="muted small">— automate the whole stack</span></h2>' +
          '<p class="muted small"><b>Fill in the fields → press “Run full setup” → you get your own free stack.</b> This page automates the entire process: <b>forks the repo</b> to your account if needed, enables <b>GitHub Pages</b>, saves <b>GitHub Actions secrets</b> (Render API key / deploy hook, Cloudflare token + account, cron-job.org API key, optional Hypixel key), <b>creates your free Render web service</b>, <b>creates the Cloudflare Worker + D1 database</b>, and <b>creates the keep-alive cron job</b> — via workflows that run inside your own GitHub repo. No command line, no manual dashboard clicking (beyond creating the free accounts/tokens).</p>' +
          '<div class="notice">🔐 <b>Secrets stay in this page’s memory only.</b> Tokens typed here are <b>never saved</b> to localStorage, never sent to this site’s server, and only sent to <code>api.github.com</code> / <code>api.cloudflare.com</code> when you click a button. Reload the page and they are gone. You can use a temporary token and revoke it after setup.</div>' +

          '<h3>1 · GitHub repository</h3>' +
          '<div class="setup-grid">' +
            '<label class="calc-field"><span>Owner (user or org)</span><input id="setupOwner" type="text" value="' + defaultOwner + '" placeholder="your-github-username" data-help="GitHub account or organisation that owns the repo you want to configure."></label>' +
            '<label class="calc-field"><span>Repository</span><input id="setupRepo" type="text" value="' + defaultRepo + '" placeholder="PitTool" data-help="Repository name (the fork or the original PitTool repo)."></label>' +
            '<label class="calc-field"><span>Branch</span><input id="setupBranch" type="text" value="main" data-help="Branch to deploy from and to enable Pages on (default: main)."></label>' +
          '</div>' +
          '<label class="calc-field" style="margin-top:8px"><span>GitHub token <em>(classic PAT with <code>repo</code> + <code>workflow</code> scopes)</em></span>' +
            '<input id="setupGhToken" type="password" autocomplete="off" placeholder="ghp_…" data-help="A GitHub Personal Access Token. Create one with the link below (classic token, scopes repo + workflow). It is only kept in this page and sent to api.github.com.">' +
          '</label>' +
          '<div class="tool-actions" style="margin-top:6px">' +
            '<a class="btn ghost sm" href="https://github.com/settings/tokens/new?scopes=repo,workflow&description=PitTool%20Stackflow%20Setup" target="_blank" rel="noopener" data-help="Open GitHub’s token creation page with the repo and workflow scopes pre-selected.">🔑 Create GitHub token ↗</a>' +
            '<button class="btn ghost sm" id="setupFork" type="button" data-help="Fork the PitTool repo to your own GitHub account using the token above, and fill in Owner/Repository automatically.">🍴 Fork this repo to my account</button>' +
          '</div>' +

          '<h3>2 · Render — full Python backend (free, optional)</h3>' +
          '<p class="muted small"><b>Fully automatic:</b> paste a Render <b>API key</b> (Render → Account Settings → API Keys → Create API Key). This page saves it as the <code>RENDER_API_KEY</code> secret and the <code>Stackflow Setup</code> workflow <b>creates your free Render web service</b> from your repo (Docker, plan free, auto-deploy on commit, health check /). Just make sure Render is connected to GitHub (Render → Account Settings → GitHub → add your account) so it can read your repo. <b>Already have a service?</b> Paste its <b>Deploy Hook</b> and/or URL instead — no Render API key needed.</p>' +
          '<div class="setup-grid">' +
            '<label class="calc-field" style="grid-column:1/-1"><span>Render API key <em>(optional — auto-creates the free Render service)</em></span><input id="setupRenderKey" type="password" autocomplete="off" placeholder="rnd_… (Render → Account Settings → API Keys)" data-help="Render API key with service create/read permission. Saved as GitHub secret RENDER_API_KEY; the Stackflow Setup workflow creates the Render service and sets HYPIXEL_API_KEY if you provided one."></label>' +
            '<label class="calc-field"><span>New Render service name</span><input id="setupRenderName" type="text" placeholder="pittool-yourname (globally unique, lowercase)" data-help="Name for the new Render service (must be unique across all of Render). Leave blank to use pittool-<your GitHub username>."></label>' +
            '<label class="calc-field"><span>Render region</span><select id="setupRenderRegion" data-help="Region for the new Render service."><option value="oregon" selected>Oregon (US West)</option><option value="ohio">Ohio (US East)</option><option value="virginia">Virginia (US East)</option><option value="frankfurt">Frankfurt (EU)</option><option value="singapore">Singapore (Asia)</option></select></label>' +
            '<label class="calc-field" style="grid-column:1/-1"><span>Render Deploy Hook URL <em>(optional — only for an existing service)</em></span><input id="setupHook" type="password" autocomplete="off" placeholder="https://api.render.com/deploy/srv-…?key=…" data-help="Render → service → Settings → Deploy → Deploy Hook. Saved as the GitHub secret RENDER_DEPLOY_HOOK so every push auto-deploys Render."></label>' +
            '<label class="calc-field" style="grid-column:1/-1"><span>Render service URL <em>(optional — existing service / keep-alive target)</em></span><input id="setupRenderUrl" type="text" placeholder="https://pittool-bountyhuntercrypto.onrender.com" data-help="Your Render service URL — used for result links and the keep-alive cron job. Auto-detected when this page creates the service."></label>' +
          '</div>' +
          '<div class="tool-actions" style="margin-top:6px">' +
            '<a class="btn ghost sm" href="https://dashboard.render.com/" target="_blank" rel="noopener" data-help="Open the Render dashboard (Account Settings → API Keys to create a key; Account Settings → GitHub to connect GitHub).">🟣 Render dashboard ↗</a>' +
            '<a class="btn ghost sm" href="https://dashboard.render.com/blueprints" target="_blank" rel="noopener" data-help="Prefer manual? Create the service via New → Blueprint → pick your repo → Apply.">📘 Manual Blueprint option ↗</a>' +
          '</div>' +

          '<h3>3 · Cloudflare Worker + D1 — always-on free backend (optional)</h3>' +
          '<p class="muted small">Create a free Cloudflare account, make an API token with <b>Workers Scripts: Edit</b> + <b>Account → D1: Edit</b>, and paste it here with your Account ID. The <code>Deploy Cloudflare Worker</code> workflow then creates the <code>pittool-db</code> D1 database automatically, applies the schema and deploys your Worker at <code>https://pittool.&lt;your-subdomain&gt;.workers.dev</code>.</p>' +
          '<div class="setup-grid">' +
            '<label class="calc-field"><span>Cloudflare API token</span><input id="setupCfToken" type="password" autocomplete="off" placeholder="cf token…" data-help="Cloudflare API token with Workers Scripts:Edit and D1:Edit. Saved as GitHub secret CLOUDFLARE_API_TOKEN."></label>' +
            '<label class="calc-field"><span>Cloudflare Account ID</span><input id="setupCfAccount" type="text" placeholder="32-char account id" data-help="Found on the Cloudflare dashboard → Workers & Pages overview (right sidebar). Saved as GitHub secret CLOUDFLARE_ACCOUNT_ID."></label>' +
          '</div>' +
          '<div class="tool-actions" style="margin-top:6px">' +
            '<a class="btn ghost sm" href="https://dash.cloudflare.com/profile/api-tokens" target="_blank" rel="noopener" data-help="Open Cloudflare API token creation.">🔑 Create Cloudflare token ↗</a>' +
            '<a class="btn ghost sm" href="https://dash.cloudflare.com/" target="_blank" rel="noopener" data-help="Open the Cloudflare dashboard (Account ID is in Workers & Pages → Overview).">🌐 Cloudflare dashboard ↗</a>' +
          '</div>' +

          '<h3>4 · Optional extras</h3>' +
          '<div class="setup-grid">' +
            '<label class="calc-field"><span>Hypixel API key <em>(optional — live Hypixel data on Render/local)</em></span>' +
              '<input id="setupHypixelKey" type="password" autocomplete="off" placeholder="hypixel api key (optional)" data-help="Saved as the GitHub secret HYPIXEL_API_KEY and, when a Render service is created, set as its env var. Without it the site uses PitPanda’s public cache.">' +
            '</label>' +
            '<label class="calc-field"><span>cron-job.org API key <em>(optional — auto-creates the Render keep-alive job)</em></span>' +
              '<input id="setupCronKey" type="password" autocomplete="off" placeholder="cron-job.org Console → Settings → API key" data-help="Saved as the GitHub secret CRONJOB_API_KEY. The Stackflow Setup workflow then creates a job that pings your Render URL every 10 minutes so the free instance never sleeps.">' +
            '</label>' +
          '</div>' +
          '<div class="tool-actions" style="margin-top:6px">' +
            '<a class="btn ghost sm" href="https://console.cron-job.org/settings" target="_blank" rel="noopener" data-help="Open cron-job.org Console → Settings to copy your API key.">⏰ cron-job.org API key ↗</a>' +
            '<a class="btn ghost sm" href="https://developer.hypixel.net/" target="_blank" rel="noopener" data-help="Get a free Hypixel API key (optional).">🎮 Hypixel API key ↗</a>' +
          '</div>' +

          '<h3>5 · Run the setup</h3>' +
          '<div class="tool-actions">' +
            '<button class="btn" id="setupVerifyBtn" type="button" data-help="Check the GitHub token, repo access, deploy hook format and Cloudflare token without changing anything.">🔍 Verify tokens</button>' +
            '<button class="btn" id="setupRunBtn" type="button" data-help="Run the full automated setup: enable Pages, save secrets/variables, create the D1 database (via the workflow) and trigger the Render + Cloudflare deploys.">🚀 Run full setup</button>' +
            '<button class="btn ghost" id="setupClearBtn" type="button" data-help="Wipe all token/hook fields from this page (nothing was stored anyway).">🧹 Clear secrets from this page</button>' +
          '</div>' +
          '<div id="setupLog" class="setup-log"><div class="setup-line muted">Ready. Fill in the fields above and press “Run full setup”.</div></div>' +
          '<div id="setupResult"></div>' +
        '</div>' +

        '<div class="card">' +
          '<h2>⏰ Keep-alive cron-job <span class="muted small">(optional — only needed for Render free)</span></h2>' +
          '<p class="muted small">Render’s free instance sleeps after 15 minutes without visitors; GitHub Pages and Cloudflare Workers never sleep. To keep Render awake 24/7 for free, create a cron-job.org job that pings your Render URL every 10 minutes. Copy these exact settings:</p>' +
          '<div class="setup-cron">' +
            '<div class="kv"><span>URL</span><b id="cronUrlText">https://pittool-bountyhuntercrypto.onrender.com/</b></div>' +
            '<div class="kv"><span>Schedule</span><b>Every 10 minutes (<code>*/10 * * * *</code>)</b></div>' +
            '<div class="kv"><span>Request method</span><b>GET</b></div>' +
            '<div class="kv"><span>Timeout</span><b>60 seconds if allowed (else 30)</b></div>' +
            '<div class="kv"><span>Auth / headers / body</span><b>None</b></div>' +
          '</div>' +
          '<div class="tool-actions">' +
            '<button class="btn ghost sm" id="cronCopyBtn" type="button" data-help="Copy the keep-alive URL to your clipboard.">📋 Copy URL</button>' +
            '<a class="btn ghost sm" href="https://console.cron-job.org/jobs/create" target="_blank" rel="noopener" data-help="Open cron-job.org to create the keep-alive job.">⏰ Open cron-job.org ↗</a>' +
          '</div>' +
        '</div>' +

        '<div class="card">' +
          '<h2>🧰 Manual fallback links</h2>' +
          '<div class="tool-actions">' +
            '<a class="btn ghost sm" id="setupSecretsLink" href="https://github.com/BountyHunterCrypto/PitTool/settings/secrets/actions" target="_blank" rel="noopener" data-help="Open GitHub → Settings → Secrets and variables → Actions to add secrets manually.">🔑 GitHub Actions secrets ↗</a>' +
            '<a class="btn ghost sm" href="https://github.com/BountyHunterCrypto/PitTool/actions" target="_blank" rel="noopener" data-help="Open the repository’s GitHub Actions runs.">⚙️ GitHub Actions runs ↗</a>' +
            '<a class="btn ghost sm" href="https://dashboard.render.com/" target="_blank" rel="noopener" data-help="Open the Render dashboard.">🟣 Render dashboard ↗</a>' +
            '<a class="btn ghost sm" href="https://dash.cloudflare.com/" target="_blank" rel="noopener" data-help="Open the Cloudflare dashboard.">🟠 Cloudflare dashboard ↗</a>' +
            '<a class="btn ghost sm" id="setupSecLink" href="https://github.com/BountyHunterCrypto/PitTool/blob/main/SECURITY.md" target="_blank" rel="noopener" data-help="Open SECURITY.md: what is public vs private, token rotation, locking /api/config, GitHub OAuth allowlist and Cloudflare Access — every step with direct links.">🔐 Security &amp; privacy guide ↗</a>' +
          '</div>' +
          '<p class="muted small" style="margin-top:8px">Every push to <code>main</code> auto-deploys: GitHub Pages (rebuilds <code>docs/</code>), Render (via its Auto-Deploy + the <code>Deploy Render</code> hook workflow), and the Cloudflare Worker (via <code>Deploy Cloudflare Worker</code>). If a workflow says “skipping deploy”, the matching secret is missing — run this page again with the token/hook filled in. <b>Security:</b> this page holds no secrets; see <a href="https://github.com/BountyHunterCrypto/PitTool/blob/main/SECURITY.md" target="_blank" rel="noopener">SECURITY.md</a> for token hygiene, OAuth login and Cloudflare Access steps with direct links.</p>' +
        '</div>' +
      '</div>';

    const updateCronUrl = () => {
      const el = $('#cronUrlText');
      const u = setupVal('setupRenderUrl');
      if (el && u) el.textContent = u.replace(/\/+$/, '') + '/';
    };
    const renderUrlInput = $('#setupRenderUrl');
    if (renderUrlInput) renderUrlInput.addEventListener('input', updateCronUrl);
    updateCronUrl();

    const secretsLink = $('#setupSecretsLink');
    const refreshManualLinks = () => {
      const o = setupVal('setupOwner') || defaultOwner;
      const r = setupVal('setupRepo') || defaultRepo;
      const base = 'https://github.com/' + encodeURIComponent(o) + '/' + encodeURIComponent(r);
      const a = $('#setupSecretsLink');
      if (a) a.href = base + '/settings/secrets/actions';
      $$('a[href^="https://github.com/BountyHunterCrypto/PitTool/actions"]').forEach((x) => { x.href = base + '/actions'; });
    };
    ['setupOwner', 'setupRepo'].forEach((id) => { const el = document.getElementById(id); if (el) el.addEventListener('input', refreshManualLinks); });
    refreshManualLinks();

    const clearSecrets = () => {
      ['setupGhToken', 'setupHook', 'setupRenderKey', 'setupCfToken', 'setupCfAccount', 'setupHypixelKey', 'setupCronKey'].forEach((id) => { const el = document.getElementById(id); if (el) el.value = ''; });
      const log = $('#setupLog');
      if (log) log.innerHTML = '<div class="setup-line muted">Secrets cleared from this page.</div>';
      const res = $('#setupResult');
      if (res) res.innerHTML = '';
    };
    $('#setupClearBtn').onclick = clearSecrets;

    $('#cronCopyBtn').onclick = async () => {
      const u = ($('#cronUrlText') ? $('#cronUrlText').textContent : '').trim();
      try { await navigator.clipboard.writeText(u); setupLog('Copied keep-alive URL: ' + esc(u), 'ok'); }
      catch (e) { setupLog('Copy failed — select the URL manually: ' + esc(u), 'warn'); }
    };

    $('#setupFork').onclick = async () => {
      const token = setupVal('setupGhToken');
      if (!token) { setupLog('Enter a GitHub token first (needed to fork).', 'err'); return; }
      try {
        const me = await ghApi(token, 'GET', '/user');
        const srcOwner = setupVal('setupOwner') || defaultOwner;
        const srcRepo = setupVal('setupRepo') || defaultRepo;
        if (srcOwner.toLowerCase() === String(me.login).toLowerCase()) {
          setupLog('✓ This repo is already under your account (@' + esc(me.login) + ') — nothing to fork.', 'ok');
          return;
        }
        setupLog('Forking ' + esc(srcOwner + '/' + srcRepo) + ' to @' + esc(me.login) + '…', 'muted');
        const forked = await ghApi(token, 'POST', '/repos/' + srcOwner + '/' + srcRepo + '/forks', {});
        $('#setupOwner').value = forked.owner.login;
        $('#setupRepo').value = forked.name;
        refreshManualLinks();
        setupLog('✓ Forked → ' + esc(forked.full_name) + ' (GitHub finishes creating forks in a few seconds). Owner/Repository fields updated.', 'ok');
      } catch (e) {
        setupLog('Fork failed: ' + esc(e.message) + (e.status === 403 ? ' — token needs repo scope / access.' : ''), 'err');
      }
    };

    const verifyAll = async () => {
      const token = setupVal('setupGhToken');
      const owner = setupVal('setupOwner');
      const repo = setupVal('setupRepo');
      let ok = true;
      if (!token) { setupLog('GitHub token is empty.', 'err'); ok = false; }
      else if (!owner || !repo) { setupLog('Owner and Repository are required.', 'err'); ok = false; }
      else {
        try {
          const me = await ghApi(token, 'GET', '/user');
          setupLog('✓ GitHub token valid — signed in as @' + esc(me.login) + '.', 'ok');
          const r = await ghApi(token, 'GET', '/repos/' + owner + '/' + repo);
          const canPush = r.permissions && r.permissions.push;
          setupLog('✓ Repo ' + esc(r.full_name) + ' found · default branch ' + esc(r.default_branch) + (canPush ? ' · push access ✓' : ' · ⚠ no push access with this token'), canPush ? 'ok' : 'warn');
        } catch (e) {
          ok = false;
          setupLog('GitHub check failed: ' + esc(e.message) + (e.status === 401 ? ' — token invalid/expired.' : e.status === 404 ? ' — repo not found or token has no access.' : ''), 'err');
        }
      }
      const hook = setupVal('setupHook');
      if (hook) {
        if (/^https:\/\/api\.render\.com\/deploy\/srv-[A-Za-z0-9]+\?key=.+/.test(hook)) setupLog('✓ Render deploy hook format looks right.', 'ok');
        else { setupLog('⚠ Render deploy hook should look like https://api.render.com/deploy/srv-…?key=…', 'warn'); ok = false; }
      }
      const cfToken = setupVal('setupCfToken');
      const cfAccount = setupVal('setupCfAccount');
      if (cfToken || cfAccount) {
        if (!cfToken || !cfAccount) { setupLog('⚠ Cloudflare needs BOTH the API token and the Account ID — fill in both (or neither).', 'warn'); ok = false; }
        else {
          try {
            const v = await cfApi(cfToken, 'GET', '/user/tokens/verify');
            setupLog('✓ Cloudflare token is active' + (v && v.result && v.result.status ? ' (' + esc(v.result.status) + ')' : '') + '.', 'ok');
          } catch (e) {
            setupLog('⚠ Could not verify Cloudflare token from the browser: ' + esc(e.message) + ' — the secrets can still be saved and the GitHub Action will use them.', 'warn');
          }
        }
      }
      return ok;
    };
    $('#setupVerifyBtn').onclick = async () => {
      const log = $('#setupLog'); if (log) log.innerHTML = '';
      setupLog('Verifying tokens (no changes made)…', 'muted');
      await verifyAll();
    };

    $('#setupRunBtn').onclick = async () => {
      const btn = $('#setupRunBtn');
      const log = $('#setupLog'); if (log) log.innerHTML = '';
      const token = setupVal('setupGhToken');
      let owner = setupVal('setupOwner');
      let repo = setupVal('setupRepo');
      const branch = setupVal('setupBranch') || 'main';
      const hook = setupVal('setupHook');
      const renderKey = setupVal('setupRenderKey');
      const renderNameRaw = setupVal('setupRenderName').toLowerCase().replace(/[^a-z0-9-]/g, '-').replace(/^-+|-+$/g, '');
      const renderRegion = setupVal('setupRenderRegion') || 'oregon';
      const cfToken = setupVal('setupCfToken');
      const cfAccount = setupVal('setupCfAccount');
      const hypixelKey = setupVal('setupHypixelKey');
      const cronKey = setupVal('setupCronKey');
      let renderUrl = setupVal('setupRenderUrl');
      if (!token || !owner || !repo) { setupLog('GitHub token, Owner and Repository are required.', 'err'); return; }
      btn.disabled = true;
      const links = [];
      let workerUrl = '';
      let pagesUrl = '';
      const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
      try {
        setupLog('1/8 · Checking GitHub token…', 'muted');
        const me = await ghApi(token, 'GET', '/user');
        setupLog('✓ Signed in as @' + esc(me.login) + '.', 'ok');

        // ---- ensure the repo exists and we can push to it (auto-fork if needed) ----
        setupLog('2/8 · Checking repo ' + esc(owner + '/' + repo) + '…', 'muted');
        let r = null;
        try { r = await ghApi(token, 'GET', '/repos/' + owner + '/' + repo); } catch (e) { r = null; }
        const canPush = r && r.permissions && r.permissions.push;
        if (!canPush) {
          const srcOwner = 'BountyHunterCrypto';
          const srcRepo = 'PitTool';
          if (owner.toLowerCase() === String(me.login).toLowerCase() && repo.toLowerCase() === srcRepo.toLowerCase() && r) {
            throw new Error('Your repo ' + owner + '/' + repo + ' exists but this token has no push access to it — create a classic PAT with the repo + workflow scopes.');
          }
          setupLog((r ? 'No push access to ' + esc(owner + '/' + repo) : 'Repo ' + esc(owner + '/' + repo) + ' not found') + ' — forking ' + srcOwner + '/' + srcRepo + ' to @' + esc(me.login) + '…', 'warn');
          let fork;
          try { fork = await ghApi(token, 'POST', '/repos/' + srcOwner + '/' + srcRepo + '/forks', {}); }
          catch (e) { throw new Error('Could not fork ' + srcOwner + '/' + srcRepo + ': ' + e.message); }
          let fOwner = fork.owner.login;
          let fName = fork.name;
          setupLog('✓ Fork created → ' + esc(fOwner + '/' + fName) + ' (waiting for GitHub to finish creating it…)', 'ok');
          for (let i = 0; i < 20; i++) {
            await sleep(1500);
            try { const fr = await ghApi(token, 'GET', '/repos/' + fOwner + '/' + fName); if (fr && fr.id) break; } catch (e) { /* not ready yet */ }
          }
          if (repo && repo.toLowerCase() !== fName.toLowerCase()) {
            try { await ghApi(token, 'PATCH', '/repos/' + fOwner + '/' + fName, { name: repo }); fName = repo; setupLog('✓ Renamed fork to ' + esc(fOwner + '/' + fName) + '.', 'ok'); }
            catch (e) { setupLog('⚠ Could not rename fork to ' + esc(repo) + ' (' + esc(e.message) + ') — using ' + esc(fName) + ' instead.', 'warn'); repo = fName; }
          }
          owner = fOwner; repo = fName;
          const oEl = $('#setupOwner'), rEl = $('#setupRepo');
          if (oEl) oEl.value = owner;
          if (rEl) rEl.value = repo;
          refreshManualLinks();
          await sleep(2500);
        } else {
          setupLog('✓ Repo ' + esc(r.full_name) + ' · push access ✓ · branch ' + esc(branch) + '.', 'ok');
        }
        const pagesGuess = 'https://' + owner.toLowerCase() + '.github.io/' + repo + '/';

        setupLog('3/8 · Enabling GitHub Pages (branch ' + esc(branch) + ', folder /docs)…', 'muted');
        try {
          const pg = await ghApi(token, 'POST', '/repos/' + owner + '/' + repo + '/pages', { source: { branch: branch, path: '/docs' } });
          pagesUrl = (pg && pg.html_url) || pagesGuess;
          setupLog('✓ GitHub Pages enabled → ' + esc(pagesUrl), 'ok');
        } catch (e) {
          if (e.status === 409) { pagesUrl = pagesGuess; setupLog('✓ GitHub Pages already enabled → ' + esc(pagesUrl), 'ok'); }
          else setupLog('⚠ Could not enable Pages automatically: ' + esc(e.message) + ' (enable it manually in Settings → Pages → branch ' + esc(branch) + ', folder /docs).', 'warn');
        }
        if (pagesUrl) {
          try { await ghApi(token, 'POST', '/repos/' + owner + '/' + repo + '/pages/builds', {}); setupLog('✓ Pages rebuild triggered.', 'ok'); } catch (e) { /* not fatal */ }
          links.push({ title: 'GitHub Pages (always-on static site)', url: pagesUrl, note: 'Rebuilds automatically from docs/ on every push.' });
        }

        setupLog('4/8 · Saving GitHub Actions secrets (encrypted in your browser, stored only in your repo)…', 'muted');
        const saveOne = async (name, value) => {
          try { await saveGhSecret(token, owner, repo, name, value); setupLog('✓ Secret ' + name + ' saved.', 'ok'); return true; }
          catch (e) { setupLog('✗ Could not save ' + name + ': ' + esc(e.message) + (e.status === 403 ? ' — the token needs repo (classic) or Secrets: write permission.' : ''), 'err'); return false; }
        };
        let hookSaved = false;
        if (hook) {
          if (!/^https:\/\/api\.render\.com\/deploy\/srv-/.test(hook)) setupLog('⚠ The Render deploy hook URL looks unusual — saving it anyway.', 'warn');
          hookSaved = await saveOne('RENDER_DEPLOY_HOOK', hook);
        }
        let renderKeySaved = false;
        if (renderKey) renderKeySaved = await saveOne('RENDER_API_KEY', renderKey);
        let cronKeySaved = false;
        if (cronKey) cronKeySaved = await saveOne('CRONJOB_API_KEY', cronKey);
        let cfSaved = false;
        if (cfToken && cfAccount) {
          const a = await saveOne('CLOUDFLARE_API_TOKEN', cfToken);
          const b = await saveOne('CLOUDFLARE_ACCOUNT_ID', cfAccount);
          cfSaved = a && b;
        } else if (cfToken || cfAccount) {
          setupLog('⚠ Cloudflare needs BOTH token and Account ID — skipped saving Cloudflare secrets.', 'warn');
        }
        if (hypixelKey) await saveOne('HYPIXEL_API_KEY', hypixelKey);

        setupLog('5/8 · Cloudflare Worker info…', 'muted');
        if (cfSaved) {
          try {
            const sd = await cfApi(cfToken, 'GET', '/accounts/' + encodeURIComponent(cfAccount) + '/workers/subdomain');
            const sub = sd && sd.result && sd.result.subdomain;
            if (sub) { workerUrl = 'https://pittool.' + sub + '.workers.dev'; setupLog('✓ Worker URL will be ' + esc(workerUrl), 'ok'); }
          } catch (e) {
            setupLog('– Could not read the workers.dev subdomain from the browser (' + esc(e.message) + ') — the workflow log prints the final URL; the Worker name is “pittool”.', 'warn');
          }
        }

        setupLog('6/8 · Triggering workflows…', 'muted');
        const dispatch = async (file, label, inputs) => {
          try {
            const body = { ref: branch };
            if (inputs) body.inputs = inputs;
            await ghApi(token, 'POST', '/repos/' + owner + '/' + repo + '/actions/workflows/' + file + '/dispatches', body);
            setupLog('✓ ' + label + ' workflow started (' + file + ').', 'ok');
            return true;
          } catch (e) {
            setupLog('✗ Could not start ' + label + ': ' + esc(e.message) + ' (you can run it from the Actions tab).', 'err');
            return false;
          }
        };

        // ---- Render: auto-create the service (Render API key) and/or keep-alive cron (cron-job.org API key) ----
        const wantCreateRender = !!renderKeySaved;
        const wantCron = !!cronKeySaved;
        const expectedRenderName = renderNameRaw || ('pittool-' + String(me.login || owner).toLowerCase().replace(/[^a-z0-9-]/g, '-'));
        const expectedRenderUrl = 'https://' + expectedRenderName + '.onrender.com';
        if (wantCreateRender || wantCron) {
          const inputs = {
            create_render: wantCreateRender ? 'true' : 'false',
            render_service_name: wantCreateRender ? expectedRenderName : '',
            render_region: renderRegion,
            render_url: renderUrl || expectedRenderUrl,
            create_cron: wantCron ? 'true' : 'false',
          };
          const ok = await dispatch('stackflow-setup.yml', 'Stackflow Setup (Render service' + (wantCron ? ' + keep-alive cron' : '') + ')', inputs);
          if (ok && wantCreateRender) {
            setupLog('… the workflow is creating your free Render service “' + esc(expectedRenderName) + '” (first build ~1–2 min). Watch the run summary for the final URL.', 'muted');
            if (!renderUrl) renderUrl = expectedRenderUrl;
          }
        }
        if (hookSaved) await dispatch('deploy-render.yml', 'Deploy Render (hook)');
        if (cfSaved) await dispatch('deploy-worker.yml', 'Deploy Cloudflare Worker');
        if (!hookSaved && !cfSaved && !wantCreateRender && !wantCron) setupLog('– No deploy workflows triggered (no hook / Render / Cloudflare / cron credentials saved). Pages + secrets are enough for the static site.', 'muted');

        setupLog('7/8 · Almost done — the deploys run in the background.', 'ok');
        setupLog('8/8 · Open the links below. The Actions tab shows live progress; Render’s first build takes ~1–2 minutes.', 'ok');
        if (renderUrl) links.push({ title: 'Render — full backend' + (wantCreateRender ? ' (being created)' : ''), url: renderUrl, note: wantCreateRender ? 'Created by the Stackflow Setup workflow. Free instance: sleeps after 15 min idle — the keep-alive cron (if enabled) prevents that.' : 'Auto-deploys on push.' });
        if (wantCreateRender || wantCron) links.push({ title: 'Stackflow Setup workflow run', url: 'https://github.com/' + owner + '/' + repo + '/actions/workflows/stackflow-setup.yml', note: 'See the run summary for the Render URL / cron job id.' });
        if (workerUrl) links.push({ title: 'Cloudflare Worker + D1 — always-on full backend', url: workerUrl, note: 'Never sleeps. Deployed by the Deploy Cloudflare Worker workflow.' });
        links.push({ title: 'GitHub Actions runs', url: 'https://github.com/' + owner + '/' + repo + '/actions', note: 'Watch all workflows here.' });
        if (!wantCron) links.push({ title: 'Keep-alive cron-job (Render only, optional)', url: 'https://console.cron-job.org/jobs/create', note: 'URL ' + (renderUrl || expectedRenderUrl) + ' · every 10 minutes · GET · no auth. Or add a cron-job.org API key above to automate it.' });
        const resEl = $('#setupResult');
        if (resEl) resEl.innerHTML = setupResultHtml(links);
      } catch (e) {
        setupLog('Setup stopped: ' + esc(e.message) + (e.status === 401 ? ' — GitHub token invalid/expired.' : e.status === 403 ? ' — token lacks permissions (classic PAT needs repo + workflow scopes).' : ''), 'err');
      } finally {
        btn.disabled = false;
      }
    };
  }

  /* ---------------- Router ---------------- */
  function parseHash() {
    const raw = (location.hash || '#/').slice(1);
    const parts = raw.split('?');
    return { path: parts[0] || '/', query: new URLSearchParams(parts[1] || '') };
  }

  function updateNav(path) {
    const navPath = path.startsWith('/players/') ? '/' : path.startsWith('/item/') ? '/tracking' : path.startsWith('/quake') ? '/quake' : path.startsWith('/game') ? '/games' : path;
    $$('.nav a').forEach((a) => {
      const target = a.getAttribute('data-nav');
      a.classList.toggle('active', target === navPath || (target === '/' && navPath === '/'));
    });
  }

  async function route() {
    const app = $('#app');
    const parsed = parseHash();
    const path = parsed.path;
    const tip = document.getElementById('tooltip');
    if (tip) tip.style.display = 'none';
    state.tipItems = [];
    state.avatarChains = {};
    state.avatarSeq = 0;
    if (path === '/quake' || path.indexOf('/quake/') === 0) setGame('quake');
    else if (path === '/' || path === '' || path === '/players' || path.indexOf('/players/') === 0) setGame('pit');
    else if (path.indexOf('/game/') === 0) {
      const gs = path.slice('/game/'.length).split('/')[0].toLowerCase();
      if (gameDef(gs)) setGame(gs);
    }
    updateNav(path);
    updateModeBar();
    window.scrollTo(0, 0);

    if (path === '/' || path === '') {
      await renderHome(app);
    } else if (path === '/players') {
      await renderPlayersHub(app, parsed.query);
    } else if (path === '/games' || path === '/game') {
      renderGamesIndex(app);
    } else if (path === '/quake') {
      await renderQuake(app, (parsed.query.get('q') || '').trim(), parsed.query);
    } else if (path.indexOf('/quake/') === 0) {
      await renderQuake(app, decodeURIComponent(path.slice('/quake/'.length)));
    } else if (path.indexOf('/game/') === 0) {
      const rest = path.slice('/game/'.length);
      const slash = rest.indexOf('/');
      const slug = decodeURIComponent(slash === -1 ? rest : rest.slice(0, slash)).trim().toLowerCase();
      const ident = slash === -1 ? '' : decodeURIComponent(rest.slice(slash + 1));
      await renderGame(app, slug, ident, parsed.query);
    } else if (path === '/wrapped') {
      await renderWrapped(app, parsed.query);
    } else if (path.indexOf('/players/') === 0) {
      await renderPlayer(app, decodeURIComponent(path.slice('/players/'.length)));
    } else if (path === '/compare') {
      await renderCompare(app, parsed.query);
    } else if (path.indexOf('/item/') === 0) {
      await renderItemPassport(app, decodeURIComponent(path.slice('/item/'.length)));
    } else if (path === '/tracking') {
      await renderTracking(app, parsed.query);
    } else if (path === '/similar') {
      await renderSimilar(app, parsed.query);
    } else if (path === '/search') {
      await renderSearch(app, parsed.query);
    } else if (path === '/prices') {
      await renderPrices(app, parsed.query);
    } else if (path === '/enchants') {
      await renderEnchants(app, parsed.query);
    } else if (path === '/tools') {
      renderTools(app);
    } else if (path === '/leaderboard') {
      await renderLeaderboard(app, parsed.query);
    } else if (path === '/items') {
      await renderItems(app, parsed.query);
    } else if (path === '/setup') {
      await renderSetup(app);
    } else if (path === '/settings') {
      await renderSettings(app);
    } else {
      app.innerHTML = '<div class="card narrow"><h2>Not found</h2><p><a href="#/">← Go home</a></p></div>';
    }
  }

  /* ---------------- Init ---------------- */
  function initAutocomplete() {
    const input = $('#searchInput');
    const list = $('#acList');
    if (!input || !list) return;
    let timer = null;
    let items = [];
    let active = -1;
    const hide = () => { list.style.display = 'none'; list.innerHTML = ''; items = []; active = -1; };
    const acTarget = (p) => {
      const ident = p.uuid || p.name || p.ign;
      if (state.game === 'pit') return '#/players/' + encodeURIComponent(ident);
      if (state.game === 'quake') return '#/quake/' + encodeURIComponent(ident);
      return '#/game/' + state.game + '/' + encodeURIComponent(ident);
    };
    const show = () => {
      if (!items.length) { hide(); return; }
      list.innerHTML = items.map((p, i) =>
        '<div class="ac-item' + (i === active ? ' active' : '') + '" data-i="' + i + '">' + mcText(p.formattedName || p.name) + (p.levelText ? ' <span class="muted small">' + mcText(p.levelText) + '</span>' : '') + '</div>').join('');
      list.style.display = 'block';
      $$('.ac-item', list).forEach((el) => {
        el.onmousedown = (e) => {
          e.preventDefault();
          const p = items[Number(el.dataset.i)];
          input.value = '';
          hide();
          location.hash = acTarget(p);
        };
      });
    };
    input.addEventListener('input', () => {
      clearTimeout(timer);
      const q = input.value.trim();
      if (!q) { hide(); return; }
      timer = setTimeout(async () => {
        if (state.game !== 'pit') {
          const ql = q.toLowerCase();
          const src = state.game === 'quake' ? quakeRecentList() : gameRecentList(state.game);
          items = src.filter((p) => String(p.name || '').toLowerCase().indexOf(ql) !== -1 || String(p.uuid || '').toLowerCase().indexOf(ql) !== -1)
            .slice(0, 8).map((p) => ({ uuid: p.uuid, name: p.name, formattedName: p.name }));
          active = -1;
          show();
          return;
        }
        let found = [];
        // PitPal autocomplete finds ANY Pit player (even ones never looked up here) — falls back to local cache.
        try {
          const r = await api('/api/pitpal/autocomplete?q=' + encodeURIComponent(q) + '&limit=8');
          if (r && r.success) found = (r.players || []).map((p) => ({ uuid: p.uuid, name: p.ign || stripMcText(p.name), formattedName: p.name || p.ign, levelText: p.level || '' }));
        } catch (err) { /* fall through */ }
        if (!found.length) {
          try { const r2 = await api('/api/search?q=' + encodeURIComponent(q)); found = r2.players || []; } catch (err2) { found = []; }
        }
        items = found;
        active = -1;
        show();
      }, 140);
    });
    input.addEventListener('keydown', (e) => {
      if (list.style.display !== 'block' || !items.length) return;
      if (e.key === 'ArrowDown') { e.preventDefault(); active = (active + 1) % items.length; show(); }
      else if (e.key === 'ArrowUp') { e.preventDefault(); active = (active - 1 + items.length) % items.length; show(); }
      else if (e.key === 'Enter' && active >= 0) {
        e.preventDefault();
        const p = items[active];
        input.value = '';
        hide();
        location.hash = acTarget(p);
      } else if (e.key === 'Escape') { hide(); }
    });
    input.addEventListener('blur', () => setTimeout(hide, 160));
  }

  async function init() {
    const form = $('#searchForm');
    if (form) {
      form.onsubmit = (e) => {
        e.preventDefault();
        const q = $('#searchInput').value.trim();
        const modeEl = $('#searchMode');
        const mode = (modeEl && modeEl.value) || 'all';
        if (!q) return;
        if (state.game !== 'pit' && (mode === 'all' || mode === 'players')) {
          location.hash = gameRoute(state.game, q);
          return;
        }
        location.hash = '#/search?q=' + encodeURIComponent(q) + (mode !== 'all' ? '&mode=' + encodeURIComponent(mode) : '');
      };
    }
    populateGameSelect();
    const gs = $('#gameSelect');
    if (gs) {
      gs.value = state.game;
      gs.addEventListener('change', () => {
        const prev = state.game;
        const parsed = parseHash();
        const p = parsed.path;
        let ident = '';
        if (p.indexOf('/players/') === 0) ident = decodeURIComponent(p.slice('/players/'.length));
        else if (p.indexOf('/quake/') === 0) ident = decodeURIComponent(p.slice('/quake/'.length));
        else if (p.indexOf('/game/') === 0) {
          const rest = p.slice('/game/'.length);
          const slash = rest.indexOf('/');
          if (slash !== -1) ident = decodeURIComponent(rest.slice(slash + 1));
        }
        setGame(gs.value);
        if (prev === state.game) return;
        location.hash = gameRoute(state.game, ident);
      });
    }
    setGame(state.game);
    const sm = $('#searchMode');
    if (sm) {
      try {
        const saved = prefGet('pt_search_mode', 'all');
        if (saved && Array.from(sm.options).some((o) => o.value === saved)) sm.value = saved;
      } catch (e) { /* ignore */ }
      sm.addEventListener('change', () => prefSet('pt_search_mode', sm.value));
    }
    const ms = $('#modeSwitch');
    if (ms) {
      const sync = () => $$('#modeSwitch button').forEach((b) => b.classList.toggle('active', b.dataset.mode === state.displayMode));
      sync();
      $$('#modeSwitch button').forEach((b) => {
        b.onclick = () => {
          state.displayMode = b.dataset.mode;
          prefSet('pt_display_mode', state.displayMode);
          state.cardModes = {};
          sync();
          rerender();
        };
      });
    }
    document.addEventListener('click', (e) => {
      const btn = e.target && e.target.closest ? e.target.closest('.card-mode') : null;
      if (!btn) return;
      const key = btn.dataset.modeKey;
      const cur = modeFor(key);
      const next = DISPLAY_MODES[(DISPLAY_MODES.indexOf(cur) + 1) % DISPLAY_MODES.length];
      if (next === state.displayMode) delete state.cardModes[key];
      else state.cardModes[key] = next;
      rerender();
    });
    initAutocomplete();
    initTooltip();
    annotateHelp();
    let helpTimer = null;
    const mo = new MutationObserver(() => {
      clearTimeout(helpTimer);
      helpTimer = setTimeout(annotateHelp, 30);
    });
    mo.observe(document.body, { childList: true, subtree: true });
    document.addEventListener('keydown', (e) => {
      if (e.key === 'Escape') closeModal();
      if (e.key === '/' && !/^(INPUT|TEXTAREA|SELECT)$/.test(document.activeElement && document.activeElement.tagName)) {
        e.preventDefault();
        const input = $('#searchInput');
        if (input) input.focus();
      }
    });
    window.addEventListener('hashchange', route);
    await loadItemCssIndex();
    loadPriceData(); // background: lets item hover tooltips + cards show prices immediately
    if (state.game !== 'pit' && (!location.hash || location.hash === '#' || location.hash === '#/')) location.hash = gameRoute(state.game, '');
    route();
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', init);
  else init();
})();
