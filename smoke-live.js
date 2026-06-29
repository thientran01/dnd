// One-off smoke test against the LIVE deploy. Connects over a real socket,
// creates a campaign + hero, starts (demo GM), and prints the room code so we
// can confirm it persisted to Supabase. Usage: node smoke-live.js <url>
const ioc = require('socket.io-client');
const URL = process.argv[2] || 'https://mythwright-web-production.up.railway.app';
const s = ioc(URL, { transports: ['websocket'], forceNew: true });
const emit = (ev, data) => new Promise((res) => s.emit(ev, data, res));

s.on('connect', async () => {
  try {
    const c = await emit('create_campaign', { name: 'SmokeHost', pid: 'smoke_' + Date.now(), adventure: 'sunken_crypt' });
    if (!c.ok) throw new Error('create failed: ' + c.error);
    await emit('create_character', { archetype: 'fighter', name: 'SmokeFighter' });
    await emit('start_adventure', {});
    await new Promise((r) => setTimeout(r, 800));
    console.log('LIVE_OK code=' + c.code);
    s.close();
    process.exit(0);
  } catch (e) { console.error('LIVE_FAIL', e.message); s.close(); process.exit(1); }
});
s.on('connect_error', (e) => { console.error('connect_error', e.message); process.exit(1); });
setTimeout(() => { console.error('timeout'); process.exit(1); }, 15000);
