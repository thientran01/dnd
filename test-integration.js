// End-to-end socket test with the scripted demo GM (no API key needed).
// Usage: node test-integration.js [port]
// Requires socket.io-client:  npm i --no-save socket.io-client
process.env.GM_MOCK = '1';
const PORT = parseInt(process.argv[2] || '3999', 10);
process.env.PORT = String(PORT);

let ioc;
try { ioc = require('socket.io-client'); }
catch { console.error('Install the client first:  npm i --no-save socket.io-client'); process.exit(2); }

require('./server'); // boots the server on PORT

let pass = 0, fail = 0;
function ok(cond, msg) { if (cond) pass++; else { fail++; console.error('  ✗', msg); } }
// Each socket keeps its latest broadcast state so we never miss a fast event.
const conn = () => {
  const s = ioc(`http://localhost:${PORT}`, { transports: ['websocket'], forceNew: true });
  s.last = null;
  s.on('state', (st) => { s.last = st; });
  return s;
};
const emit = (s, ev, data) => new Promise((res) => s.emit(ev, data, res));
const wait = (ms) => new Promise((r) => setTimeout(r, ms));
// Poll a socket's latest state until predicate holds (or timeout).
async function until(s, pred, ms = 8000) {
  const t0 = Date.now();
  while (Date.now() - t0 < ms) { if (s.last && pred(s.last)) return s.last; await wait(60); }
  return null;
}

(async () => {
  await wait(400); // let server bind

  const host = conn();
  const friend = conn();
  await new Promise((r) => host.on('connect', r));
  await new Promise((r) => friend.on('connect', r));

  // host creates a campaign
  const created = await emit(host, 'create_campaign', { name: 'Thien', pid: 'host_tok', adventure: 'goblin_toll' });
  ok(created.ok && created.code, 'campaign created');
  const code = created.code;

  // friend joins
  const joined = await emit(friend, 'join_campaign', { code, name: 'Andrew', pid: 'friend_tok' });
  ok(joined.ok, 'friend joined');

  // both make characters
  ok((await emit(host, 'create_character', { archetype: 'fighter', name: 'Thalia' })).ok, 'host made fighter');
  ok((await emit(friend, 'create_character', { archetype: 'rogue', name: 'Bramble' })).ok, 'friend made rogue');

  // host starts → opening narration arrives
  const startAck = await emit(host, 'start_adventure', {});
  ok(startAck.ok, 'adventure started');
  // wait for the GM opening beat to broadcast
  const opened = await until(host, (st) => st.phase === 'playing' && st.log.some((e) => e.type === 'narration'));
  ok(!!opened, 'GM opening narration broadcast');

  // both submit actions
  ok((await emit(host, 'submit_action', { text: 'I charge the goblin barricade.' })).ok, 'host action submitted');
  ok((await emit(friend, 'submit_action', { text: 'I sneak around the side.' })).ok, 'friend action submitted');

  // non-host cannot resolve
  const badResolve = await emit(friend, 'resolve_round', {});
  ok(!badResolve.ok, 'non-host cannot resolve');

  // host resolves the round
  const resolved = await emit(host, 'resolve_round', {});
  ok(resolved.ok, 'host resolved round');

  // wait for the resolution narration + a roll to appear (to ALL players)
  const resolvedBeat = await until(friend, (st) => st.log.filter((e) => e.type === 'narration').length >= 2 && st.log.some((e) => e.type === 'roll'));
  ok(!!resolvedBeat, 'round resolution narration broadcast to all players');

  // chat relays
  ok((await emit(friend, 'chat', { text: 'this is fun!' })).ok, 'chat accepted');

  host.close(); friend.close();
  await wait(150);
  console.log(`integration: ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})().catch((e) => { console.error(e); process.exit(1); });
