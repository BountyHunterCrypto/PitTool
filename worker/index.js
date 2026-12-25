/* PitTool — Cloudflare Worker entry point.
 * /api/*        -> full PitTool backend (Workers + D1 + PitPanda public API)
 * everything else -> static frontend from the ASSETS binding (site/)
 * scheduled()   -> presence poller for recently tracked players (cron trigger)
 */
import { handleApi } from './api.js';
import { json } from './util.js';
import { ppGet } from './pitpanda.js';
import * as DB from './db.js';

export default {
  async fetch(request, env) {
    const url = new URL(request.url);
    if (url.pathname.startsWith('/api/')) {
      try {
        return await handleApi(request, env, url);
      } catch (err) {
        return json({ success: false, error: 'Server error: ' + ((err && err.message) || err) }, 500);
      }
    }
    return env.ASSETS.fetch(request);
  },

  async scheduled(event, env, ctx) {
    try {
      const res = await env.DB.prepare(
        `SELECT p.uuid, p.name FROM players p
         LEFT JOIN presence_state s ON s.uuid = p.uuid
         ORDER BY COALESCE(s.last_checked, 0) ASC, p.updated_at DESC LIMIT 10`
      ).all();
      const now = Date.now();
      for (const r of res.results || []) {
        try {
          const resp = await ppGet('/api/bot/profile/' + encodeURIComponent(r.uuid), 10000);
          const d = resp && resp.data;
          if (d && d.online !== undefined && d.online !== null) {
            await DB.recordPresence(env.DB, r.uuid, !!d.online, now, 'pitpanda-bot', d.lastLogout || null);
          }
        } catch (e) { /* skip this player */ }
      }
    } catch (e) { /* DB not ready — ignore */ }
  },
};
