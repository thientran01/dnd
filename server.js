// server.js — realtime room server for Mythwright.
// Express serves the client; Socket.IO runs the live tables. The server holds all
// authoritative campaign state and orchestrates GM turns (one Claude call per
// round). Players are bound to a seat by a private device token; only public ids
// are broadcast.
const path = require('path');
const http = require('http');
const express = require('express');
const { Server } = require('socket.io');

const { Campaign } = require('./campaign');
const rules = require('./rules');
const adventures = require('./adventures');
const gm = require('./gm');
const db = require('./db');

const app = express();
const server = http.createServer(app);
const io = new Server(server, { cors: { origin: '*' }, maxHttpBufferSize: 16 * 1024 });

app.use(express.static(path.join(__dirname, 'public')));
app.get('/health', (_req, res) => res.json({ ok: true, campaigns: rooms.size, gm: gm.MOCK ? 'demo' : 'live', model: gm.MODEL }));
app.get('/api/meta', (_req, res) => res.json({
  archetypes: rules.listArchetypes(),
  adventures: adventures.listAdventures(),
  gmMode: gm.MOCK ? 'demo' : 'live',
  model: gm.MODEL,
}));

// ---- room registry ----------------------------------------------------------
/** code -> { campaign } */
const rooms = new Map();
const MAX_ROOMS = 1000;
const CREATE_COOLDOWN_MS = 2000;

class GameError extends Error { constructor(m) { super(m); this.isGameError = true; } }

const isStr = (v) => typeof v === 'string';
function reqToken(pid) { if (!isStr(pid) || pid.length < 4 || pid.length > 128) throw new GameError('Invalid session.'); }
function capName(name) { if (name != null && (!isStr(name) || name.length > 64)) throw new GameError('Invalid name.'); }

const CODE_ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // no I,O,0,1
function makeCode() {
  let code;
  do {
    code = '';
    for (let i = 0; i < 4; i++) code += CODE_ALPHABET[Math.floor(Math.random() * CODE_ALPHABET.length)];
  } while (rooms.has(code));
  return code;
}

function broadcast(code) {
  const room = rooms.get(code);
  if (!room) return;
  const sockets = io.sockets.adapter.rooms.get(code);
  if (!sockets) return;
  for (const sid of sockets) {
    const s = io.sockets.sockets.get(sid);
    if (s) s.emit('state', room.campaign.getStateFor(s.data.token));
  }
}

function save(code) {
  const room = rooms.get(code);
  if (room) db.saveCampaign(code, room.campaign.toJSON());
}

function ack(cb, payload) { if (typeof cb === 'function') cb(payload); }

// Run a GM turn for a campaign, with a lock so only one is in flight at a time.
async function runGmTurn(code, opts) {
  const room = rooms.get(code);
  if (!room) return;
  const c = room.campaign;
  if (c.resolving) return;
  c.resolving = true;
  broadcast(code); // show "GM is weaving fate…"
  try {
    await gm.runTurn(c, opts);
  } catch (e) {
    console.error('[gm] turn failed:', e && e.message ? e.message : e);
    c.addLog({ type: 'system', text: '⚠️ The Game Master lost the thread for a moment. Try resolving again.' });
  } finally {
    c.resolving = false;
    c.needsOpening = false;
    broadcast(code);
    save(code);
  }
}

io.on('connection', (socket) => {
  socket.data.token = null;
  socket.data.code = null;

  const guard = (fn) => async (...args) => {
    const cb = args[args.length - 1];
    try {
      await fn(...args);
    } catch (e) {
      const msg = e && e.isGameError ? e.message : 'Something went wrong.';
      if (!(e && e.isGameError)) console.error('[socket] error:', e);
      if (typeof cb === 'function') ack(cb, { ok: false, error: msg });
      else socket.emit('error_msg', msg);
    }
  };

  function bind(code, token) {
    socket.data.code = code;
    socket.data.token = token;
    socket.join(code);
  }

  socket.on('create_campaign', guard(({ name, pid, adventure, customPremise } = {}, cb) => {
    reqToken(pid); capName(name);
    const now = Date.now();
    if (socket.data.lastCreate && now - socket.data.lastCreate < CREATE_COOLDOWN_MS) {
      throw new GameError('Slow down a moment, then try again.');
    }
    if (rooms.size >= MAX_ROOMS) throw new GameError('Server is busy — try again shortly.');
    socket.data.lastCreate = now;

    const adv = adventures.resolveAdventure(adventure, customPremise);
    const code = makeCode();
    const campaign = new Campaign(code, { adventure: adv, hostToken: pid });
    rooms.set(code, { campaign });
    campaign.join(pid, name);
    bind(code, pid);
    ack(cb, { ok: true, code });
    broadcast(code);
    save(code);
  }));

  socket.on('join_campaign', guard(async ({ code, name, pid } = {}, cb) => {
    reqToken(pid); capName(name);
    if (!isStr(code) || code.length > 8) throw new GameError('Invalid room code.');
    code = code.toUpperCase().trim();
    let room = rooms.get(code);
    if (!room) {
      // Try to rehydrate a persisted campaign (survives restarts/redeploys).
      const data = await db.loadCampaign(code);
      if (data) { room = { campaign: Campaign.fromJSON(data) }; rooms.set(code, room); }
    }
    if (!room) throw new GameError('No campaign with that code.');
    room.campaign.join(pid, name);
    bind(code, pid);
    ack(cb, { ok: true, code });
    broadcast(code);
    save(code);
  }));

  socket.on('create_character', guard(({ archetype, name } = {}, cb) => {
    const room = rooms.get(socket.data.code);
    if (!room) throw new GameError('You are not in a campaign.');
    if (!isStr(archetype)) throw new GameError('Pick a class.');
    room.campaign.createCharacter(socket.data.token, { archetype, name });
    ack(cb, { ok: true });
    broadcast(socket.data.code);
    save(socket.data.code);
  }));

  socket.on('start_adventure', guard((_p, cb) => {
    const room = rooms.get(socket.data.code);
    if (!room) throw new GameError('You are not in a campaign.');
    room.campaign.start(socket.data.token);
    ack(cb, { ok: true });
    broadcast(socket.data.code);
    // Kick off the opening narration.
    runGmTurn(socket.data.code, { instruction: 'BEGIN' });
  }));

  socket.on('submit_action', guard(({ text } = {}, cb) => {
    const room = rooms.get(socket.data.code);
    if (!room) throw new GameError('You are not in a campaign.');
    room.campaign.submitAction(socket.data.token, text);
    ack(cb, { ok: true });
    broadcast(socket.data.code);
  }));

  socket.on('resolve_round', guard((_p, cb) => {
    const room = rooms.get(socket.data.code);
    if (!room) throw new GameError('You are not in a campaign.');
    const c = room.campaign;
    if (!c.isHost(socket.data.token)) throw new GameError('Only the host can resolve the round.');
    if (c.resolving) throw new GameError('The Game Master is already resolving.');
    if (Object.keys(c.round.actions).length === 0) throw new GameError('No actions submitted yet.');
    const actions = c.snapshotActions();
    c.round.number++;
    ack(cb, { ok: true });
    runGmTurn(socket.data.code, { instruction: 'RESOLVE_ROUND', actions });
  }));

  socket.on('chat', guard(({ text } = {}, cb) => {
    const room = rooms.get(socket.data.code);
    if (!room) throw new GameError('You are not in a campaign.');
    room.campaign.chat(socket.data.token, text);
    ack(cb, { ok: true });
    broadcast(socket.data.code);
  }));

  socket.on('react', ({ emoji } = {}) => {
    const room = rooms.get(socket.data.code);
    if (!room) return;
    const seat = room.campaign.seats[socket.data.token];
    const safe = isStr(emoji) ? emoji.slice(0, 8) : '';
    if (!seat || !safe) return;
    const who = seat.character ? seat.character.name : (seat.playerName || 'Someone');
    io.to(socket.data.code).emit('reaction', { from: who, emoji: safe });
  });

  socket.on('leave', guard((_p, cb) => {
    const code = socket.data.code;
    const room = rooms.get(code);
    if (room) {
      const c = room.campaign;
      // In the lobby, leaving before making a character frees the seat.
      const seat = c.seats[socket.data.token];
      if (c.phase === 'lobby' && seat && !seat.character) c.removeSeat(socket.data.token);
      else c.setConnected(socket.data.token, false);
      broadcast(code);
      save(code);
    }
    socket.leave(code);
    socket.data.code = null;
    socket.data.token = null;
    ack(cb, { ok: true });
  }));

  socket.on('disconnect', () => {
    const code = socket.data.code;
    const room = rooms.get(code);
    if (!room) return;
    // Only mark disconnected if no other socket holds the same token (multi-tab).
    const sockets = io.sockets.adapter.rooms.get(code);
    let stillHere = false;
    if (sockets) {
      for (const sid of sockets) {
        const s = io.sockets.sockets.get(sid);
        if (s && s.id !== socket.id && s.data.token === socket.data.token) { stillHere = true; break; }
      }
    }
    if (!stillHere) {
      room.campaign.setConnected(socket.data.token, false);
      broadcast(code);
    }
  });
});

// ---- housekeeping: sweep idle/empty campaigns from memory --------------------
setInterval(() => {
  const now = Date.now();
  for (const [code, room] of rooms) {
    const sockets = io.sockets.adapter.rooms.get(code);
    const live = sockets ? sockets.size : 0;
    const idleHours = (now - (room.campaign.lastActivity || room.campaign.createdAt)) / 3600000;
    const ageHours = (now - room.campaign.createdAt) / 3600000;
    // Persisted campaigns can be rehydrated on rejoin, so dropping from memory is safe.
    if (live === 0 && idleHours > 3) rooms.delete(code);
    else if (ageHours > 24) rooms.delete(code);
  }
}, 10 * 60 * 1000);

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`🐉 Mythwright listening on :${PORT}  (GM: ${gm.MOCK ? 'DEMO mode — set ANTHROPIC_API_KEY' : `live, ${gm.MODEL}`})`);
});
