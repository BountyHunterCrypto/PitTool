/* Shared helpers for the PitTool Cloudflare Worker backend. */

export const USER_AGENT = 'PitTool/1.0 (+https://github.com/BountyHunterCrypto/PitTool)';
export const PITPANDA_BASE = 'https://pitpanda.rocks';

export function stripMc(s) {
  return String(s == null ? '' : s).replace(/\u00a7./g, '');
}

export function dashUuid(u) {
  let s = String(u || '').replace(/-/g, '').toLowerCase();
  if (s.length !== 32) return String(u || '');
  return s.slice(0, 8) + '-' + s.slice(8, 12) + '-' + s.slice(12, 16) + '-' + s.slice(16, 20) + '-' + s.slice(20);
}

export function undashUuid(u) {
  return String(u || '').replace(/-/g, '').toLowerCase();
}

export function isUuid(s) {
  return /^[0-9a-f]{8}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{4}-?[0-9a-f]{12}$/i.test(String(s || '').trim());
}

export function parseIsoMs(v) {
  if (v == null || v === '') return null;
  if (typeof v === 'number') return isFinite(v) ? (v < 1e12 ? Math.round(v * 1000) : Math.round(v)) : null;
  const t = Date.parse(String(v));
  return isFinite(t) ? t : null;
}

export function json(obj, status = 200) {
  return new Response(JSON.stringify(obj), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' },
  });
}

export function escapeXml(s) {
  return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

export function fmtInt(n) {
  const x = Number(n);
  if (!isFinite(x)) return '0';
  return Math.round(x).toLocaleString('en-US');
}

export function fmtPlaytime(minutes) {
  const m = Math.max(0, Math.floor(Number(minutes) || 0));
  return Math.floor(m / 60) + 'h ' + (m % 60) + 'm';
}

/* Deterministic 64-bit-ish string hash (two 32-bit FNV-1a passes) -> 16 hex chars.
   Used only to detect whether an item's state changed between lookups. */
export function fnvHash(str) {
  const s = String(str);
  let h1 = 0x811c9dc5;
  let h2 = 0xcbf29ce4;
  for (let i = 0; i < s.length; i++) {
    const c = s.charCodeAt(i);
    h1 ^= c;
    h1 = Math.imul(h1, 0x01000193) >>> 0;
    h2 ^= c + i;
    h2 = Math.imul(h2, 0x01000193) >>> 0;
  }
  return h1.toString(16).padStart(8, '0') + h2.toString(16).padStart(8, '0');
}

export function bytesToBase64(bytes) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < u8.length; i += chunk) {
    bin += String.fromCharCode.apply(null, u8.subarray(i, i + chunk));
  }
  return btoa(bin);
}

export function base64ToBytes(b64) {
  const bin = atob(String(b64 || ''));
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export async function sha256Hex(bytes) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  const digest = await crypto.subtle.digest('SHA-256', u8);
  return Array.from(new Uint8Array(digest)).map((b) => b.toString(16).padStart(2, '0')).join('');
}

/* Read width/height from a PNG's IHDR chunk without decoding the image. */
export function pngSize(bytes) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  if (u8.length < 24) return null;
  const dv = new DataView(u8.buffer, u8.byteOffset, u8.byteLength);
  const w = dv.getUint32(16);
  const h = dv.getUint32(20);
  if (!w || !h || w > 4096 || h > 4096) return null;
  return { width: w, height: h };
}

export function isPng(bytes) {
  const u8 = bytes instanceof Uint8Array ? bytes : new Uint8Array(bytes);
  return u8.length > 8 && u8[0] === 0x89 && u8[1] === 0x50 && u8[2] === 0x4e && u8[3] === 0x47;
}
