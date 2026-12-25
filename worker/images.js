/* Avatars / skin images + skin & name history for the Worker (proxied from public providers,
   with client-side canvas rendering for historical skin faces/bodies). */
import { USER_AGENT, dashUuid, undashUuid, isUuid, parseIsoMs, json, bytesToBase64, base64ToBytes, sha256Hex, isPng, pngSize } from './util.js';
import { fetchJson, resolveUuid } from './pitpanda.js';

async function fetchBytes(url, timeoutMs = 12000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), timeoutMs);
  try {
    const r = await fetch(url, { signal: ctrl.signal, headers: { 'User-Agent': USER_AGENT, Accept: 'image/png,image/*,*/*' } });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const buf = await r.arrayBuffer();
    return { bytes: new Uint8Array(buf), contentType: r.headers.get('content-type') || '' };
  } finally {
    clearTimeout(timer);
  }
}

async function downloadTexture(tid) {
  const { bytes } = await fetchBytes('https://textures.minecraft.net/texture/' + tid, 10000);
  if (!isPng(bytes)) throw new Error('not a png');
  return bytes;
}

function imageResponse(bytes, contentType, cacheSeconds = 86400) {
  return new Response(bytes, {
    status: 200,
    headers: {
      'Content-Type': contentType || 'image/png',
      'Cache-Control': 'public, max-age=' + cacheSeconds + ', s-maxage=' + cacheSeconds,
    },
  });
}

async function tryImageUrls(urls, accept) {
  for (const u of urls) {
    try {
      const r = await fetch(u, { headers: { 'User-Agent': USER_AGENT, Accept: 'image/png,image/*' } });
      if (!r.ok) continue;
      const ct = r.headers.get('content-type') || '';
      if (ct && !ct.toLowerCase().startsWith('image/')) continue;
      const buf = new Uint8Array(await r.arrayBuffer());
      if (!buf.length) continue;
      if (accept === 'png' && !isPng(buf)) continue;
      return { bytes: buf, contentType: ct || 'image/png' };
    } catch (e) { /* next */ }
  }
  return null;
}

export async function handleImage(identRaw, kind) {
  let ident = decodeURIComponent(identRaw || '').trim().replace(/\.png$/i, '');
  if (!ident) return json({ success: false, error: 'No player given.' }, 404);
  let uuid = isUuid(ident) ? dashUuid(ident) : null;
  if (!uuid) {
    try { uuid = await resolveUuid(ident); } catch (e) { uuid = ident; }
  }
  let urls;
  if (kind === 'face') {
    urls = [
      'https://pitpal.rocks/api/ign/face/' + encodeURIComponent(ident),
      'https://mc-heads.net/avatar/' + encodeURIComponent(uuid) + '/64',
      'https://minotar.net/helm/' + encodeURIComponent(uuid) + '/64',
      'https://crafatar.com/avatars/' + encodeURIComponent(uuid) + '?overlay=true&size=64',
      'https://crafthead.net/avatar/' + encodeURIComponent(uuid) + '/64',
    ];
  } else if (kind === 'body') {
    urls = [
      'https://mc-heads.net/body/' + encodeURIComponent(uuid) + '/120',
      'https://crafatar.com/renders/body/' + encodeURIComponent(uuid) + '?overlay=true&scale=4',
      'https://visage.surgeplay.com/full/' + encodeURIComponent(uuid),
      'https://minotar.net/armor/body/' + encodeURIComponent(uuid) + '/120',
    ];
  } else {
    urls = [
      'https://mc-heads.net/skin/' + encodeURIComponent(uuid),
      'https://minotar.net/skin/' + encodeURIComponent(uuid),
      'https://crafatar.com/skins/' + encodeURIComponent(uuid),
      'https://visage.surgeplay.com/skin/' + encodeURIComponent(uuid),
    ];
  }
  const hit = await tryImageUrls(urls, kind === 'skin' ? 'png' : null);
  if (!hit) return json({ success: false, error: 'Could not fetch ' + kind + ' for ' + ident }, 404);
  return imageResponse(hit.bytes, hit.contentType, kind === 'skin' ? 3600 : 86400);
}

export async function handleSkinInfo(identRaw) {
  const ident = decodeURIComponent(identRaw || '').trim();
  if (!ident) return json({ success: false, error: 'No player given.' });
  let uuid = isUuid(ident) ? dashUuid(ident) : null;
  if (!uuid) {
    try { uuid = await resolveUuid(ident); } catch (e) { uuid = ident; }
  }
  const urls = [
    'https://mc-heads.net/skin/' + encodeURIComponent(uuid),
    'https://minotar.net/skin/' + encodeURIComponent(uuid),
    'https://crafatar.com/skins/' + encodeURIComponent(uuid),
    'https://visage.surgeplay.com/skin/' + encodeURIComponent(uuid),
  ];
  let provider = '';
  for (const u of urls) {
    try {
      const r = await fetch(u, { headers: { 'User-Agent': USER_AGENT, Accept: 'image/png,image/*' } });
      if (!r.ok) continue;
      const bytes = new Uint8Array(await r.arrayBuffer());
      if (!isPng(bytes)) continue;
      const dim = pngSize(bytes) || { width: 64, height: 64 };
      provider = new URL(u).host;
      const q = encodeURIComponent(uuid);
      return json({
        success: true, provider, width: dim.width, height: dim.height,
        skinUrl: '/api/skin/' + q + '.png',
        faceUrl: '/api/face/' + q + '.png',
        bodyUrl: '/api/body/' + q + '.png',
      });
    } catch (e) { /* next */ }
  }
  return json({ success: false, error: 'Could not fetch skin for ' + ident });
}

/* ---------------- Skin & name history ---------------- */

async function histCrafty(uuid) {
  const cj = await fetchJson('https://api.crafty.gg/api/v2/players/' + uuid, {}, 12000);
  const cd = cj && cj.data;
  if (!cd || typeof cd !== 'object') throw new Error('no data');
  const out = { skins: [], names: [] };
  for (const sk of cd.skins || []) {
    if (!sk || !sk.texture) continue;
    try {
      const bytes = base64ToBytes(sk.texture);
      if (!isPng(bytes)) continue;
      out.skins.push({
        bytes, textureId: sk.hash || null, model: sk.slim ? 'slim' : 'classic',
        firstSeen: parseIsoMs(sk.created_at), changedAt: parseIsoMs(sk.changed_at), lastSeen: null,
      });
    } catch (e) { /* skip */ }
  }
  for (const nm of cd.usernames || []) {
    if (nm && nm.username) out.names.push({ name: nm.username, changedAt: parseIsoMs(nm.changed_at) });
  }
  return out;
}

async function histMineskin(uuid, und) {
  const data = await fetchJson('https://mineskin.eu/history/' + und + '.json', {}, 12000);
  const out = { skins: [], names: [] };
  for (const sk of data.skins || []) {
    if (!sk || !sk.url) continue;
    try {
      const { bytes } = await fetchBytes(sk.url, 10000);
      if (!isPng(bytes)) continue;
      out.skins.push({
        bytes, textureId: sk.texture || null, model: sk.slim ? 'slim' : 'classic',
        firstSeen: parseIsoMs(sk.first_seen), changedAt: null, lastSeen: parseIsoMs(sk.last_seen),
      });
    } catch (e) { /* skip */ }
  }
  for (const nm of data.names || []) if (nm && nm.name) out.names.push({ name: nm.name, changedAt: parseIsoMs(nm.changed_at) });
  return out;
}

async function histMinecraftApi(uuid) {
  const data = await fetchJson('https://api.minecraftapi.net/v3/profile/' + uuid, {}, 12000);
  const out = { skins: [], names: [] };
  for (const sk of data.skin_history || []) {
    if (!sk || !sk.url) continue;
    try {
      const { bytes } = await fetchBytes(sk.url, 10000);
      if (!isPng(bytes)) continue;
      out.skins.push({
        bytes, textureId: null, model: sk.model || null,
        firstSeen: parseIsoMs(sk.first_seen_at), changedAt: parseIsoMs(sk.changed_at),
        lastSeen: sk.active ? Date.now() : null,
      });
    } catch (e) { /* skip */ }
  }
  for (const nm of data.name_history || []) if (nm && nm.name) out.names.push({ name: nm.name, changedAt: parseIsoMs(nm.changed_at) });
  return out;
}

async function histMcProfiles(uuid) {
  const j = await fetchJson('https://mcprofiles.me/api/player/' + uuid, {}, 12000);
  const data = (j && j.data) || {};
  const out = { skins: [], names: [] };
  for (const sk of data.skinHistory || []) {
    if (!sk || !sk.skinTextureUrl) continue;
    try {
      const { bytes } = await fetchBytes(sk.skinTextureUrl, 10000);
      if (!isPng(bytes)) continue;
      const m = String(sk.skinTextureUrl).match(/\/texture\/([0-9a-fA-F]{20,64})/);
      out.skins.push({
        bytes, textureId: m ? m[1] : null, model: sk.modelType || null,
        firstSeen: parseIsoMs(sk.observedAt), changedAt: null, lastSeen: null,
      });
    } catch (e) { /* skip */ }
  }
  for (const nm of data.usernameHistory || []) if (nm && nm.username) out.names.push({ name: nm.username, changedAt: parseIsoMs(nm.observedAt) });
  return out;
}

async function histAmplitudes(uuid) {
  const aj = await fetchJson('https://names.amplitudes.me/api/history/' + uuid, {}, 12000);
  const out = { skins: [], names: [] };
  for (const sk of aj.skin_history || []) {
    if (!sk || !sk.hash) continue;
    try {
      const bytes = await downloadTexture(sk.hash);
      out.skins.push({
        bytes, textureId: sk.hash, model: sk.slim ? 'slim' : 'classic',
        firstSeen: null, changedAt: parseIsoMs(sk.changed_at), lastSeen: null,
      });
    } catch (e) { /* skip */ }
  }
  for (const nm of aj.username_history || []) if (nm && nm.username) out.names.push({ name: nm.username, changedAt: parseIsoMs(nm.changed_at) });
  return out;
}

async function histPitpal(uuid) {
  const pj = await fetchJson('https://pitpal.rocks/api/ign/name-history/' + uuid, {}, 10000);
  const out = { skins: [], names: [] };
  for (const nm of pj.data || []) if (typeof nm === 'string' && nm) out.names.push({ name: nm, changedAt: null });
  return out;
}

async function histCurrent(uuid) {
  const d = await fetchJson('https://sessionserver.mojang.com/session/minecraft/profile/' + undashUuid(uuid), {}, 8000);
  const out = { skins: [], names: [] };
  if (d && d.name) out.names.push({ name: d.name, changedAt: null });
  for (const p of d.properties || []) {
    if (p && p.name === 'textures' && p.value) {
      try {
        const decoded = JSON.parse(atob(p.value));
        const skin = decoded && decoded.textures && decoded.textures.SKIN;
        if (skin && skin.url) {
          const { bytes } = await fetchBytes(skin.url, 10000);
          if (isPng(bytes)) {
            const m = String(skin.url).match(/\/texture\/([0-9a-fA-F]{20,64})/);
            out.skins.push({
              bytes, textureId: m ? m[1] : null, model: decoded.textures.SKIN.metadata && decoded.textures.SKIN.metadata.model === 'slim' ? 'slim' : 'classic',
              firstSeen: null, changedAt: null, lastSeen: null, current: true,
            });
          }
        }
      } catch (e) { /* skip */ }
    }
  }
  return out;
}

export async function handleSkinHistory(identRaw) {
  let ident = decodeURIComponent(identRaw || '').trim();
  if (!ident) return json({ success: false, error: 'No player given.' });
  let uuid = isUuid(ident) ? dashUuid(ident) : null;
  if (!uuid) {
    try { uuid = await resolveUuid(ident); } catch (e) {
      return json({ success: false, error: 'Could not resolve player ' + ident + '.' });
    }
  }
  const und = undashUuid(uuid);
  const tasks = [
    ['crafty.gg', () => histCrafty(uuid)],
    ['mineskin.eu', () => histMineskin(uuid, und)],
    ['minecraftapi.net', () => histMinecraftApi(uuid)],
    ['mcprofiles.me', () => histMcProfiles(uuid)],
    ['names.amplitudes.me', () => histAmplitudes(uuid)],
    ['pitpal.rocks', () => histPitpal(uuid)],
    ['mojang', () => histCurrent(uuid)],
  ];
  const settled = await Promise.allSettled(tasks.map((t) => t[1]()));
  const used = [];
  const failed = [];
  const skinMap = new Map();
  const nameMap = new Map();
  let currentHash = null;

  for (let i = 0; i < tasks.length; i++) {
    const source = tasks[i][0];
    const s = settled[i];
    if (s.status !== 'fulfilled') {
      failed.push(source + ': ' + ((s.reason && s.reason.message) || 'failed'));
      continue;
    }
    used.push(source);
    const res = s.value || {};
    for (const sk of res.skins || []) {
      try {
        const hash = await sha256Hex(sk.bytes);
        if (sk.current) currentHash = hash;
        const cur = skinMap.get(hash);
        if (!cur) {
          skinMap.set(hash, {
            hash, bytes: sk.bytes, textureId: sk.textureId || null, model: sk.model || null,
            firstSeen: sk.firstSeen || null, lastSeen: sk.lastSeen || null, changedAt: sk.changedAt || null,
            sources: new Set([source]),
          });
        } else {
          cur.sources.add(source);
          if (!cur.textureId && sk.textureId) cur.textureId = sk.textureId;
          if (!cur.model && sk.model) cur.model = sk.model;
          if (sk.firstSeen && (!cur.firstSeen || sk.firstSeen < cur.firstSeen)) cur.firstSeen = sk.firstSeen;
          if (sk.lastSeen && (!cur.lastSeen || sk.lastSeen > cur.lastSeen)) cur.lastSeen = sk.lastSeen;
          if (sk.changedAt && (!cur.changedAt || sk.changedAt > cur.changedAt)) cur.changedAt = sk.changedAt;
        }
      } catch (e) { /* skip */ }
    }
    for (const nm of res.names || []) {
      if (!nm || !nm.name) continue;
      const cur = nameMap.get(nm.name);
      if (!cur) nameMap.set(nm.name, { name: nm.name, changedAt: nm.changedAt || null, sources: new Set([source]) });
      else {
        cur.sources.add(source);
        if (nm.changedAt && (!cur.changedAt || nm.changedAt < cur.changedAt)) cur.changedAt = nm.changedAt;
      }
    }
  }

  const skins = Array.from(skinMap.values()).map((s) => ({
    hash: s.hash, textureId: s.textureId, model: s.model || 'classic',
    firstSeen: s.firstSeen, lastSeen: s.lastSeen, changedAt: s.changedAt,
    active: false, sources: Array.from(s.sources),
    skinUrl: 'data:image/png;base64,' + bytesToBase64(s.bytes),
    faceUrl: null, bodyUrl: null,
  }));
  skins.sort((a, b) => (b.firstSeen || b.changedAt || 0) - (a.firstSeen || a.changedAt || 0));
  if (!currentHash && skins.length) {
    currentHash = skins.slice().sort((a, b) => (b.changedAt || b.firstSeen || 0) - (a.changedAt || a.firstSeen || 0))[0].hash;
  }
  for (const s of skins) s.active = (s.hash === currentHash);

  const names = Array.from(nameMap.values()).map((n) => ({ name: n.name, changedAt: n.changedAt, sources: Array.from(n.sources) }));
  names.sort((a, b) => (a.changedAt || 0) - (b.changedAt || 0));

  return json({
    success: true, uuid, currentHash, skins, names,
    providers: { used, failed }, refreshed: true,
  });
}
