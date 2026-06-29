// db.js — Supabase persistence over PostgREST (plain fetch, no SDK).
// A campaign's full JSON state is upserted through SECURITY DEFINER RPCs so the
// table itself stays RLS-locked (same pattern as the gofish project). Persistence
// lets a campaign survive a server restart / redeploy and be rejoined by code.
const URL = process.env.SUPABASE_URL;
const KEY = process.env.SUPABASE_KEY;
const enabled = !!(URL && KEY);

if (enabled) console.log('[db] Supabase persistence enabled.');
else console.warn('[db] SUPABASE_URL / SUPABASE_KEY not set — campaigns live in memory only.');

async function rpc(fn, body) {
  const res = await fetch(`${URL}/rest/v1/rpc/${fn}`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      apikey: KEY,
      Authorization: `Bearer ${KEY}`,
    },
    body: JSON.stringify(body || {}),
  });
  if (!res.ok) {
    const text = await res.text().catch(() => '');
    throw new Error(`${fn} ${res.status}: ${text.slice(0, 200)}`);
  }
  const ct = res.headers.get('content-type') || '';
  return ct.includes('application/json') ? res.json() : null;
}

async function saveCampaign(code, state) {
  if (!enabled) return;
  try {
    await rpc('rpg_save_campaign', { p_code: code, p_state: state });
  } catch (e) {
    console.error('[db] saveCampaign failed:', e.message);
  }
}

async function loadCampaign(code) {
  if (!enabled) return null;
  try {
    const data = await rpc('rpg_load_campaign', { p_code: code });
    // RPC returns the jsonb state, or null if not found.
    if (!data) return null;
    return typeof data === 'string' ? JSON.parse(data) : data;
  } catch (e) {
    console.error('[db] loadCampaign failed:', e.message);
    return null;
  }
}

module.exports = { saveCampaign, loadCampaign, enabled };
