/* Keyless Render keep-alive — Cloudflare Worker + Cron Trigger (every 10 minutes).
 * No secrets: only a public TARGET URL in [vars]. Deploy: npx wrangler deploy (OAuth login).
 */
export default {
  async scheduled(_event, env) {
    try {
      await fetch(env.TARGET, { cf: { cacheTtl: 0 } });
    } catch (e) { /* ignore transient errors */ }
  },
  async fetch(_req, env) {
    try {
      const r = await fetch(env.TARGET, { cf: { cacheTtl: 0 } });
      return new Response(`pinged ${env.TARGET} -> ${r.status}\n`);
    } catch (e) {
      return new Response(`pinged ${env.TARGET} -> error: ${e.message}\n`, { status: 502 });
    }
  },
};
