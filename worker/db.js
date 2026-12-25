/* D1 persistence layer: player cache, item tracking, snapshots, positions, presence.
   Mirrors the SQLite logic of server.py (the local Python version). */
import { stripMc, fnvHash, parseIsoMs } from './util.js';
import { fetchJson } from './pitpanda.js';

export function allInventoryItems(data) {
  const out = [];
  const inv = (data && data.inventories) || {};
  for (const loc of Object.keys(inv)) for (const it of inv[loc] || []) if (it) out.push(it);
  if (!out.length) for (const it of (data && data.mystics) || []) if (it) out.push(it);
  return out;
}

export function itemKeyFor(it) {
  const nonce = it.nonce;
  if (nonce !== null && nonce !== undefined && String(nonce) !== '') return String(nonce);
  const name = stripMc(it.name || '').trim().toLowerCase();
  let meta = it.damage;
  if (meta === undefined || meta === null) meta = it.meta;
  if (meta === undefined || meta === null) meta = 0;
  let id = it.id;
  if (id === undefined || id === null) id = it.itemId;
  return 'p:' + id + ':' + meta + ':' + name;
}

function itemState(it) {
  return {
    name: it.name ?? null,
    lore: Array.isArray(it.lore) ? it.lore.slice() : [],
    enchants: Array.isArray(it.enchants) ? it.enchants.slice() : [],
    itemId: it.id !== undefined && it.id !== null ? it.id : (it.itemId !== undefined ? it.itemId : null),
    location: it.location ?? null,
    nonce: it.nonce !== null && it.nonce !== undefined ? String(it.nonce) : null,
  };
}

function itemStateHash(it) {
  const payload = {
    name: it.name ?? null,
    lore: it.lore || [],
    enchants: it.enchants || [],
    id: it.id !== undefined && it.id !== null ? it.id : (it.itemId !== undefined ? it.itemId : null),
    count: it.count || 1,
  };
  return fnvHash(JSON.stringify(payload));
}

function chunks(arr, size) {
  const out = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

export async function savePlayer(db, data) {
  const now = Number(data.updatedAt) || Date.now();
  const stmts = [];
  stmts.push(db.prepare(
    `INSERT INTO players (uuid, name, name_lower, data, updated_at, is_demo) VALUES (?, ?, ?, ?, ?, 0)
     ON CONFLICT(uuid) DO UPDATE SET name=excluded.name, name_lower=excluded.name_lower, data=excluded.data,
       updated_at=excluded.updated_at, is_demo=0`
  ).bind(data.uuid, data.name || '?', String(data.name || '?').toLowerCase(), JSON.stringify(data), now));
  stmts.push(db.prepare('DELETE FROM items WHERE uuid = ?').bind(data.uuid));
  const seen = new Set();
  for (const it of allInventoryItems(data)) {
    const key = itemKeyFor(it);
    if (seen.has(key)) continue;
    seen.add(key);
    const meta = it.damage !== undefined && it.damage !== null ? String(it.damage) : (it.meta !== undefined && it.meta !== null ? String(it.meta) : null);
    stmts.push(db.prepare(
      `INSERT INTO items (uuid, player_name, location, item_id, meta, name, lore, enchants, nonce, item_key, updated_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).bind(
      data.uuid, data.name || null, it.location ?? null,
      it.id !== undefined && it.id !== null ? it.id : (it.itemId ?? null), meta,
      it.name ?? null, (it.lore || []).join('\n'), JSON.stringify(it.enchants || []),
      it.nonce !== null && it.nonce !== undefined ? String(it.nonce) : null, key, now
    ));
  }
  await db.batch(stmts);
  await logItemEvents(db, data);
}

export async function logItemEvents(db, data) {
  const now = Number(data.updatedAt) || Date.now();
  const uuid = data.uuid;
  const name = data.name || null;
  const seen = new Set();
  const items = [];
  for (const it of allInventoryItems(data)) {
    const key = itemKeyFor(it);
    if (seen.has(key)) continue;
    seen.add(key);
    items.push({ key, it });
  }
  if (!items.length) return;

  const prevRows = new Map();
  for (const chunk of chunks(items.map((x) => x.key), 50)) {
    const ph = chunk.map(() => '?').join(',');
    const res = await db.prepare(`SELECT * FROM item_events WHERE nonce IN (${ph}) ORDER BY id ASC`).bind(...chunk).all();
    for (const r of res.results || []) {
      if (!prevRows.has(r.nonce)) prevRows.set(r.nonce, []);
      prevRows.get(r.nonce).push(r);
    }
  }

  const stmts = [];
  const trimKeys = new Set();
  for (const { key, it } of items) {
    const plain = key.startsWith('p:');
    const rows = prevRows.get(key) || [];
    let prev = null;
    if (plain) {
      for (const r of rows) if (r.uuid === uuid) prev = r;
    } else if (rows.length) {
      prev = rows[rows.length - 1];
    }
    const state = JSON.stringify(itemState(it));
    const shash = itemStateHash(it);
    let ev = null;
    if (!prev) ev = 'first_seen';
    else if (!plain && prev.uuid !== uuid) ev = 'owner_change';
    else if (prev.state_hash !== shash) ev = 'state_change';
    if (!ev) {
      stmts.push(db.prepare('UPDATE item_events SET last_seen_ts = ? WHERE id = ?').bind(now, prev.id));
      continue;
    }
    stmts.push(db.prepare(
      `INSERT INTO item_events (nonce, ts, last_seen_ts, event, uuid, player_name, prev_uuid, prev_player_name, state, prev_state, state_hash)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).bind(
      key, now, now, ev, uuid, name,
      prev ? prev.uuid : null, prev ? prev.player_name : null,
      state, prev ? prev.state : null, shash
    ));
    trimKeys.add(key);
  }
  for (const key of trimKeys) {
    stmts.push(db.prepare(
      `DELETE FROM item_events WHERE nonce = ? AND id NOT IN (SELECT id FROM item_events WHERE nonce = ? ORDER BY id DESC LIMIT 100)`
    ).bind(key, key));
  }
  if (stmts.length) await db.batch(stmts);
}

export async function playerItemHistory(db, data) {
  const out = {};
  const keys = [];
  const seen = new Set();
  for (const it of allInventoryItems(data)) {
    const key = itemKeyFor(it);
    if (seen.has(key)) continue;
    seen.add(key);
    keys.push(key);
  }
  const rowsByKey = new Map();
  for (const chunk of chunks(keys, 50)) {
    const ph = chunk.map(() => '?').join(',');
    const res = await db.prepare(`SELECT event, uuid, player_name, ts, last_seen_ts, nonce FROM item_events WHERE nonce IN (${ph}) ORDER BY id ASC`).bind(...chunk).all();
    for (const r of res.results || []) {
      if (!rowsByKey.has(r.nonce)) rowsByKey.set(r.nonce, []);
      rowsByKey.get(r.nonce).push(r);
    }
  }
  for (const key of keys) {
    const rows = rowsByKey.get(key) || [];
    const owners = [];
    const ownerMap = {};
    const latestUuid = rows.length ? rows[rows.length - 1].uuid : null;
    for (const r of rows) {
      const u = r.uuid;
      if (!ownerMap[u]) {
        ownerMap[u] = {
          uuid: u, name: r.player_name, firstSeen: r.ts,
          lastSeen: r.last_seen_ts || r.ts, events: 0,
        };
        owners.push(ownerMap[u]);
      }
      const o = ownerMap[u];
      o.events += 1;
      o.lastSeen = Math.max(o.lastSeen, r.last_seen_ts || r.ts);
      o.name = r.player_name || o.name;
    }
    for (const o of owners) o.current = (o.uuid === latestUuid);
    out[key] = {
      plain: key.startsWith('p:'),
      firstSeen: rows.length ? rows[0].ts : null,
      lastSeen: rows.length ? Math.max(...rows.map((r) => r.last_seen_ts || r.ts)) : null,
      owners,
      ownerHistory: owners,
      ownersCount: owners.length,
      events: rows.length,
      traded: rows.some((r) => r.event === 'owner_change'),
      changed: rows.some((r) => r.event === 'state_change'),
      previousOwners: owners.filter((o) => o.uuid !== data.uuid),
    };
  }
  return out;
}

const SNAPSHOT_KEYS = ['kills', 'deaths', 'assists', 'xp', 'gold', 'lifetimeGold', 'playtime', 'highestStreak', 'damageDealt', 'renown', 'tierThrees', 'bounty'];

export function makeSnapshot(data, ts) {
  const st = data.stats || {};
  const snap = { ts };
  for (const k of SNAPSHOT_KEYS) {
    const v = k === 'bounty' ? data.bounty : st[k];
    const num = Number(v || 0);
    snap[k] = Math.round((isFinite(num) ? num : 0) * 100) / 100;
  }
  snap.level = data.level ?? null;
  snap.prestige = data.prestige ?? null;
  return snap;
}

export async function saveSnapshot(db, data, ts) {
  ts = ts || Date.now();
  const snap = makeSnapshot(data, ts);
  await db.batch([
    db.prepare('INSERT INTO snapshots (uuid, ts, data) VALUES (?, ?, ?)').bind(data.uuid, ts, JSON.stringify(snap)),
    db.prepare(
      `DELETE FROM snapshots WHERE uuid = ? AND id NOT IN (SELECT id FROM snapshots WHERE uuid = ? ORDER BY ts DESC, id DESC LIMIT 60)`
    ).bind(data.uuid, data.uuid),
  ]);
}

export async function getHistory(db, uuid) {
  const res = await db.prepare('SELECT data FROM snapshots WHERE uuid = ? ORDER BY ts ASC, id ASC').bind(uuid).all();
  const out = [];
  for (const r of res.results || []) {
    try { out.push(JSON.parse(r.data)); } catch (e) { /* skip */ }
  }
  return out;
}

/* ---------------- Quakecraft snapshots (all numeric stats.Quake fields) ---------------- */

export function makeQuakeSnapshot(stats, ts) {
  const out = {};
  const src = stats || {};
  for (const k of Object.keys(src)) {
    const v = src[k];
    if (typeof v === 'number' && isFinite(v)) out[k] = v;
  }
  return { ts: ts, stats: out };
}

export async function saveQuakeSnapshot(db, uuid, name, stats, ts) {
  ts = ts || Date.now();
  const snap = makeQuakeSnapshot(stats, ts);
  await db.batch([
    db.prepare('INSERT INTO quake_snapshots (uuid, name, ts, data) VALUES (?, ?, ?, ?)').bind(uuid, name || '', ts, JSON.stringify(snap)),
    db.prepare(
      `DELETE FROM quake_snapshots WHERE uuid = ? AND id NOT IN (SELECT id FROM quake_snapshots WHERE uuid = ? ORDER BY ts DESC, id DESC LIMIT 120)`
    ).bind(uuid, uuid),
  ]);
}

export async function getQuakeHistory(db, uuid) {
  const res = await db.prepare('SELECT data FROM quake_snapshots WHERE uuid = ? ORDER BY ts ASC, id ASC').bind(uuid).all();
  const out = [];
  for (const r of res.results || []) {
    try { out.push(JSON.parse(r.data)); } catch (e) { /* skip */ }
  }
  return out;
}

export async function recentQuakePlayers(db, limit = 12) {
  const lim = Math.max(1, Math.min(50, Number(limit) || 12));
  const res = await db.prepare(
    `SELECT q.uuid, q.name, q.ts FROM quake_snapshots q
     JOIN (SELECT uuid, MAX(ts) AS mts FROM quake_snapshots GROUP BY uuid) m
       ON q.uuid = m.uuid AND q.ts = m.mts
     GROUP BY q.uuid ORDER BY q.ts DESC LIMIT ?`
  ).bind(lim).all();
  return (res.results || []).map((r) => ({ uuid: r.uuid, name: r.name || '?', ts: r.ts }));
}

/* ---------------- Generic game snapshots (all Hypixel games via Crafty.gg) ---------------- */

export async function saveGameSnapshot(db, game, uuid, name, stats, ts) {
  ts = ts || Date.now();
  await db.batch([
    db.prepare('INSERT INTO game_snapshots (game, uuid, name, ts, data) VALUES (?, ?, ?, ?, ?)').bind(game, uuid, name || '', ts, JSON.stringify({ ts, stats: stats || {} })),
    db.prepare(
      `DELETE FROM game_snapshots WHERE game = ? AND uuid = ? AND id NOT IN (SELECT id FROM game_snapshots WHERE game = ? AND uuid = ? ORDER BY ts DESC, id DESC LIMIT 120)`
    ).bind(game, uuid, game, uuid),
  ]);
}

export async function getGameHistory(db, game, uuid) {
  const res = await db.prepare('SELECT data FROM game_snapshots WHERE game = ? AND uuid = ? ORDER BY ts ASC, id ASC').bind(game, uuid).all();
  const out = [];
  for (const r of res.results || []) {
    try { out.push(JSON.parse(r.data)); } catch (e) { /* skip */ }
  }
  return out;
}

export async function recentGamePlayers(db, game, limit = 12) {
  const lim = Math.max(1, Math.min(50, Number(limit) || 12));
  const res = await db.prepare(
    `SELECT g.uuid, g.name, g.ts FROM game_snapshots g
     JOIN (SELECT uuid, MAX(ts) AS mts FROM game_snapshots WHERE game = ? GROUP BY uuid) m
       ON g.uuid = m.uuid AND g.ts = m.mts
     WHERE g.game = ? GROUP BY g.uuid ORDER BY g.ts DESC LIMIT ?`
  ).bind(game, game, lim).all();
  return (res.results || []).map((r) => ({ uuid: r.uuid, name: r.name || '?', ts: r.ts }));
}

const POSITION_STATS = ['kills', 'kdr', 'kadr', 'highestStreak', 'damageDealt', 'lifetimeGold', 'playtime', 'xp', 'renown', 'tierThrees', 'bounty', 'level', 'prestige'];

function statOf(d, key) {
  if (key === 'level' || key === 'prestige' || key === 'bounty') return d[key];
  return (d.stats || {})[key];
}

export async function computePositions(db, data) {
  const res = await db.prepare('SELECT data FROM players LIMIT 5000').all();
  const players = [];
  for (const r of res.results || []) {
    try { players.push(JSON.parse(r.data)); } catch (e) { /* skip */ }
  }
  const positions = {};
  for (const key of POSITION_STATS) {
    const vals = [];
    for (const d of players) {
      const v = statOf(d, key);
      if (typeof v === 'number' && isFinite(v)) vals.push(v);
    }
    const mine = statOf(data, key);
    if (!vals.length || typeof mine !== 'number' || !isFinite(mine)) continue;
    let better = 0;
    for (const v of vals) if (v > mine) better++;
    const total = vals.length;
    positions[key] = { rank: better + 1, total, percentile: Math.round(1000 * (total - better) / total) / 10 };
  }
  return positions;
}

export async function getCachedPlayer(db, ident) {
  ident = String(ident || '').trim();
  if (!ident) return null;
  if (/^[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}$/i.test(ident)) {
    const u = ident.replace(/-/g, '').toLowerCase();
    const dashed = u.slice(0, 8) + '-' + u.slice(8, 12) + '-' + u.slice(12, 16) + '-' + u.slice(16, 20) + '-' + u.slice(20);
    const row = await db.prepare('SELECT * FROM players WHERE uuid = ?').bind(dashed).first();
    if (row) return row;
  }
  const row = await db.prepare('SELECT * FROM players WHERE name_lower = ?').bind(ident.toLowerCase()).first();
  if (row) return row;
  return await db.prepare('SELECT * FROM players WHERE uuid = ?').bind(ident).first();
}

export async function recordPresence(db, uuid, online, ts, source = '', lastLogoutTs = null) {
  if (!uuid) return;
  ts = ts || Date.now();
  const openRow = await db.prepare('SELECT * FROM presence_sessions WHERE uuid = ? AND end_ts IS NULL ORDER BY id DESC LIMIT 1').bind(uuid).first();
  if (online) {
    const stmts = [];
    if (openRow) stmts.push(db.prepare('UPDATE presence_sessions SET last_seen_ts = ? WHERE id = ?').bind(ts, openRow.id));
    else stmts.push(db.prepare('INSERT INTO presence_sessions (uuid, start_ts, end_ts, last_seen_ts, source) VALUES (?, ?, NULL, ?, ?)').bind(uuid, ts, ts, source));
    stmts.push(db.prepare(
      `INSERT INTO presence_state (uuid, online, last_checked, last_online_ts, last_logout_ts) VALUES (?, 1, ?, ?, NULL)
       ON CONFLICT(uuid) DO UPDATE SET online = 1, last_checked = excluded.last_checked, last_online_ts = excluded.last_online_ts`
    ).bind(uuid, ts, ts));
    await db.batch(stmts);
  } else {
    const stmts = [];
    let end = null;
    if (openRow) {
      end = Math.max(Number(openRow.last_seen_ts || ts), Number(openRow.start_ts));
      stmts.push(db.prepare('UPDATE presence_sessions SET end_ts = ? WHERE id = ?').bind(end, openRow.id));
    }
    stmts.push(db.prepare(
      `INSERT INTO presence_state (uuid, online, last_checked, last_online_ts, last_logout_ts) VALUES (?, 0, ?, ?, ?)
       ON CONFLICT(uuid) DO UPDATE SET online = 0, last_checked = excluded.last_checked,
         last_logout_ts = COALESCE(excluded.last_logout_ts, presence_state.last_logout_ts),
         last_online_ts = COALESCE(presence_state.last_online_ts, excluded.last_online_ts)`
    ).bind(uuid, ts, openRow ? end : null, lastLogoutTs || (openRow ? end : null)));
    await db.batch(stmts);
  }
}

export async function getPresence(db, uuid) {
  const st = await db.prepare('SELECT * FROM presence_state WHERE uuid = ?').bind(uuid).first();
  const res = await db.prepare('SELECT * FROM presence_sessions WHERE uuid = ? ORDER BY start_ts DESC LIMIT 100').bind(uuid).all();
  const sessions = [];
  let total = 0;
  for (const r of res.results || []) {
    const start = Number(r.start_ts);
    const end = r.end_ts;
    const dur = Math.max(0, Number(end !== null && end !== undefined ? end : (r.last_seen_ts || start)) - start);
    total += dur;
    sessions.push({ id: r.id, start, end: end ?? null, lastSeen: r.last_seen_ts, duration: dur, source: r.source, ongoing: end === null || end === undefined });
  }
  return {
    online: st ? !!st.online : false,
    tracked: !!st,
    lastChecked: st ? st.last_checked : null,
    lastOnline: st ? st.last_online_ts : null,
    lastLogout: st ? st.last_logout_ts : null,
    sessions, sessionCount: sessions.length, totalTrackedMs: total,
  };
}

/* Import PitPal's public playtime history as extra snapshot points (only when we have <2 snapshots). */
export async function importPitpalHistory(db, uuid, name) {
  if (!uuid || !name) return;
  try {
    const c = await db.prepare('SELECT COUNT(*) AS c FROM snapshots WHERE uuid = ?').bind(uuid).first();
    if (c && Number(c.c) >= 2) return;
    const pj = await fetchJson('https://pitpal.rocks/api/ign/playtime-history/' + encodeURIComponent(uuid), {}, 10000);
    const rows = (pj && pj.data) || [];
    const existingRes = await db.prepare('SELECT ts FROM snapshots WHERE uuid = ?').bind(uuid).all();
    const existing = new Set((existingRes.results || []).map((r) => r.ts));
    const stmts = [];
    for (const rec of rows) {
      if (!rec || typeof rec !== 'object') continue;
      const ts = parseIsoMs(rec.recordedAt);
      if (!ts || existing.has(ts)) continue;
      const snap = {
        ts, kills: Math.trunc(Number(rec.kills) || 0), deaths: 0, assists: 0,
        xp: Math.trunc(Number(rec.xp) || 0), gold: Math.round((Number(rec.gold) || 0) * 100) / 100,
        lifetimeGold: null, playtime: Math.trunc(Number(rec.playtime_minutes) || 0),
        highestStreak: 0, damageDealt: 0, renown: Math.trunc(Number(rec.current_renown) || 0),
        tierThrees: 0, bounty: 0, level: null, prestige: null, source: 'pitpal.rocks',
      };
      stmts.push(db.prepare('INSERT INTO snapshots (uuid, ts, data) VALUES (?, ?, ?)').bind(uuid, ts, JSON.stringify(snap)));
      existing.add(ts);
    }
    if (stmts.length) {
      // keep only the newest 60 imported points
      const trimmed = stmts.slice(-60);
      await db.batch(trimmed);
    }
  } catch (e) { /* best effort */ }
}

/* ---------------- read helpers used by API handlers ---------------- */

export function itemRowToDict(r) {
  let ench = [];
  try { ench = JSON.parse(r.enchants || '[]'); } catch (e) { ench = []; }
  return {
    uuid: r.uuid,
    player: r.player_name,
    location: r.location,
    itemId: r.item_id,
    damage: r.meta,
    name: r.name,
    lore: r.lore ? String(r.lore).split('\n') : [],
    enchants: ench,
    nonce: r.nonce,
    key: r.item_key != null ? r.item_key : (r.nonce != null ? String(r.nonce) : null),
    updatedAt: r.updated_at,
  };
}

export function eventRowToDict(r) {
  let state = {};
  let prevState = null;
  try { state = JSON.parse(r.state || '{}'); } catch (e) { state = {}; }
  try { prevState = r.prev_state ? JSON.parse(r.prev_state) : null; } catch (e) { prevState = null; }
  return {
    id: r.id, nonce: r.nonce, ts: r.ts, lastSeenTs: r.last_seen_ts || r.ts, event: r.event,
    uuid: r.uuid, playerName: r.player_name, prevUuid: r.prev_uuid, prevPlayerName: r.prev_player_name,
    state, prevState,
  };
}

export async function queryAllItems(db) {
  const res = await db.prepare(
    `SELECT uuid, player_name, location, item_id, meta, name, lore, enchants, nonce, item_key, updated_at FROM items ORDER BY updated_at DESC`
  ).all();
  return (res.results || []).map(itemRowToDict);
}
