// campaign.js — one running campaign's authoritative state.
//
// The server owns every campaign; clients only ever receive a filtered view via
// getStateFor(). The GM (Claude) influences the world ONLY through execTool(),
// which is the single place state mutates from the GM. Dice are rolled here, so
// the model can never fabricate a result.

const dice = require('./dice');
const rules = require('./rules');

const MAX_LOG = 600;        // hard cap kept in memory
const CONTEXT_BEATS = 24;   // how many recent beats we feed the GM each turn
const MAX_PARTY = 6;

class Campaign {
  constructor(code, { adventure, hostToken }) {
    this.code = code;
    this.adventure = adventure;           // { id, title, emoji, tone, hook, suggestedLevel }
    this.hostToken = hostToken;
    this.phase = 'lobby';                 // lobby -> playing -> ended
    this.createdAt = Date.now();
    this.lastActivity = Date.now();

    // token -> seat { token, id, playerName, connected, character|null }
    this.seats = {};
    this.seatSeq = 0;

    this.scene = { location: this.adventure.title, description: 'The adventure has not yet begun.' };
    this.quest = { title: this.adventure.title, objective: 'Gather your party and begin.', status: 'active', notes: '' };

    this.log = [];                        // { id, ts, type, ... }
    this.logSeq = 0;
    this.round = { number: 0, actions: {} };

    this.resolving = false;               // a GM turn is in flight
    this.needsOpening = false;            // host started; opening beat pending
  }

  touch() { this.lastActivity = Date.now(); }

  // ---- presence & characters ------------------------------------------------
  join(token, playerName) {
    let seat = this.seats[token];
    if (!seat) {
      if (Object.keys(this.seats).length >= MAX_PARTY) {
        const err = new Error('This party is full (6 heroes).'); err.isGameError = true; throw err;
      }
      this.seatSeq++;
      seat = { token, id: `pc_${this.seatSeq}`, playerName: '', connected: true, character: null };
      this.seats[token] = seat;
    }
    if (playerName != null) seat.playerName = String(playerName).slice(0, 32);
    seat.connected = true;
    this.touch();
    return seat;
  }

  setConnected(token, connected) {
    const seat = this.seats[token];
    if (seat) { seat.connected = connected; this.touch(); }
  }

  removeSeat(token) {
    if (this.seats[token]) { delete this.seats[token]; this.touch(); }
  }

  isHost(token) { return token === this.hostToken; }

  createCharacter(token, { archetype, name }) {
    const seat = this.seats[token];
    if (!seat) { const e = new Error('Join the party first.'); e.isGameError = true; throw e; }
    const ch = rules.createCharacter({ archetype, name: name || seat.playerName });
    seat.character = ch;
    this.addLog({ type: 'system', text: `${ch.emoji} ${ch.name} the ${ch.archetypeName} has joined the party.` });
    this.touch();
    return ch;
  }

  characters() {
    return Object.values(this.seats).filter((s) => s.character).map((s) => ({ seat: s, ch: s.character }));
  }

  // ---- game lifecycle -------------------------------------------------------
  start(token) {
    if (!this.isHost(token)) { const e = new Error('Only the host can begin the adventure.'); e.isGameError = true; throw e; }
    if (this.phase !== 'lobby') { const e = new Error('The adventure is already underway.'); e.isGameError = true; throw e; }
    if (this.characters().length < 1) { const e = new Error('At least one hero must be created first.'); e.isGameError = true; throw e; }
    this.phase = 'playing';
    this.needsOpening = true;
    this.round.number = 1;
    this.touch();
  }

  submitAction(token, text) {
    const seat = this.seats[token];
    if (!seat || !seat.character) { const e = new Error('Create a hero first.'); e.isGameError = true; throw e; }
    if (this.phase !== 'playing') { const e = new Error('The adventure has not started.'); e.isGameError = true; throw e; }
    const clean = String(text || '').trim().slice(0, 500);
    if (!clean) { const e = new Error('Describe what your hero does.'); e.isGameError = true; throw e; }
    this.round.actions[token] = clean;
    this.touch();
  }

  // Pull the submitted actions for resolution, then clear them for the next round.
  snapshotActions() {
    const actions = [];
    for (const [token, text] of Object.entries(this.round.actions)) {
      const seat = this.seats[token];
      if (seat && seat.character) {
        actions.push({ name: seat.character.name, archetype: seat.character.archetypeName, text });
        this.addLog({ type: 'action', character: seat.character.name, emoji: seat.character.emoji, text });
      }
    }
    this.round.actions = {};
    return actions;
  }

  // All connected heroes have queued an action — used for optional auto-resolve.
  allActed() {
    const live = this.characters().filter(({ seat }) => seat.connected);
    if (!live.length) return false;
    return live.every(({ seat }) => this.round.actions[seat.token]);
  }

  chat(token, text) {
    const seat = this.seats[token];
    if (!seat) return null;
    const clean = String(text || '').trim().slice(0, 300);
    if (!clean) return null;
    const who = seat.character ? seat.character.name : (seat.playerName || 'Someone');
    const entry = this.addLog({ type: 'chat', character: who, emoji: seat.character ? seat.character.emoji : '💬', text: clean });
    this.touch();
    return entry;
  }

  // ---- logging --------------------------------------------------------------
  addLog(entry) {
    this.logSeq++;
    const e = { id: this.logSeq, ts: Date.now(), ...entry };
    this.log.push(e);
    if (this.log.length > MAX_LOG) this.log.splice(0, this.log.length - MAX_LOG);
    return e;
  }

  // ---- GM tool execution (the only GM-driven mutation path) -----------------
  _findSeat(nameOrId) {
    if (!nameOrId) return null;
    const q = String(nameOrId).trim().toLowerCase();
    if (q === 'party' || q === 'all' || q === 'everyone' || q === 'the party') return 'PARTY';
    for (const s of Object.values(this.seats)) {
      if (!s.character) continue;
      if (s.id.toLowerCase() === q) return s;
      if (s.character.name.toLowerCase() === q) return s;
    }
    // loose match: first name token
    for (const s of Object.values(this.seats)) {
      if (s.character && s.character.name.toLowerCase().split(/\s+/)[0] === q) return s;
    }
    return null;
  }

  execTool(name, input) {
    try {
      switch (name) {
        case 'roll_dice': return this._rollDice(input || {});
        case 'update_character': return this._updateCharacter(input || {});
        case 'manage_inventory': return this._manageInventory(input || {});
        case 'set_scene': return this._setScene(input || {});
        case 'update_quest': return this._updateQuest(input || {});
        default: return { error: `unknown tool: ${name}` };
      }
    } catch (e) {
      return { error: String((e && e.message) || e) };
    }
  }

  _rollDice({ notation, reason, character, dc }) {
    const res = dice.roll(notation);
    let outcome = null, crit = null;
    if (res.sides === 20 && res.rolls.length >= 1) {
      const r = dice.d20Outcome(res.rolls[0], res.total, typeof dc === 'number' ? dc : undefined);
      outcome = r.outcome; crit = r.crit;
    }
    this.addLog({
      type: 'roll',
      character: character || '',
      reason: reason || '',
      notation: res.notation,
      rolls: res.rolls,
      mod: res.mod,
      total: res.total,
      dc: typeof dc === 'number' ? dc : null,
      outcome, crit,
    });
    return { result: { notation: res.notation, rolls: res.rolls, total: res.total, dc: dc ?? null, outcome, crit } };
  }

  _updateCharacter(input) {
    const target = this._findSeat(input.character);
    const apply = (seat) => {
      const ch = seat.character;
      const before = { hp: ch.hp, level: ch.level };
      const notes = [];
      if (typeof input.set_hp === 'number') { rules.setHp(ch, input.set_hp); }
      if (typeof input.hp_delta === 'number' && input.hp_delta !== 0) {
        rules.applyHpDelta(ch, input.hp_delta);
        notes.push(input.hp_delta < 0 ? `takes ${-input.hp_delta} damage` : `recovers ${input.hp_delta} HP`);
      }
      if (Array.isArray(input.add_conditions)) {
        for (const c of input.add_conditions) {
          const cc = String(c).slice(0, 24);
          if (cc && !ch.conditions.includes(cc)) { ch.conditions.push(cc); notes.push(`is now ${cc}`); }
        }
      }
      if (Array.isArray(input.remove_conditions)) {
        for (const c of input.remove_conditions) {
          const cc = String(c).slice(0, 24);
          const i = ch.conditions.indexOf(cc);
          if (i >= 0) { ch.conditions.splice(i, 1); notes.push(`is no longer ${cc}`); }
        }
      }
      if (typeof input.gold_delta === 'number' && input.gold_delta !== 0) {
        ch.gold = Math.max(0, ch.gold + Math.round(input.gold_delta));
        notes.push(input.gold_delta < 0 ? `spends ${-input.gold_delta} gold` : `gains ${input.gold_delta} gold`);
      }
      let leveled = [];
      if (typeof input.xp_delta === 'number' && input.xp_delta !== 0) {
        leveled = rules.applyXp(ch, input.xp_delta);
        if (input.xp_delta > 0) notes.push(`earns ${input.xp_delta} XP`);
      }
      if (before.hp > 0 && ch.hp === 0) notes.push('is downed!');
      if (before.hp === 0 && ch.hp > 0) notes.push('is back on their feet');
      if (notes.length) this.addLog({ type: 'system', text: `${ch.emoji} ${ch.name} ${notes.join(', ')}.` });
      for (const lvl of leveled) this.addLog({ type: 'levelup', text: `🌟 ${ch.name} reached level ${lvl}!`, character: ch.name });
      return { name: ch.name, hp: ch.hp, maxHp: ch.maxHp, level: ch.level, xp: ch.xp, gold: ch.gold, conditions: ch.conditions, downed: ch.downed };
    };

    if (target === 'PARTY') {
      const out = this.characters().map(({ seat }) => apply(seat));
      return { result: out };
    }
    if (!target) return { error: `no such character: ${input.character}` };
    return { result: apply(target) };
  }

  _manageInventory(input) {
    const target = this._findSeat(input.character);
    if (!target || target === 'PARTY') return { error: `name a single character for inventory: ${input.character}` };
    const ch = target.character;
    const added = [], removed = [];
    if (Array.isArray(input.add)) {
      for (const it of input.add) { const s = String(it).slice(0, 48).trim(); if (s) { ch.inventory.push(s); added.push(s); } }
    }
    if (Array.isArray(input.remove)) {
      for (const it of input.remove) {
        const s = String(it).slice(0, 48).trim();
        const i = ch.inventory.findIndex((x) => x.toLowerCase() === s.toLowerCase());
        if (i >= 0) { removed.push(ch.inventory[i]); ch.inventory.splice(i, 1); }
      }
    }
    if (added.length) this.addLog({ type: 'system', text: `🎒 ${ch.name} picked up: ${added.join(', ')}.` });
    if (removed.length) this.addLog({ type: 'system', text: `🎒 ${ch.name} no longer has: ${removed.join(', ')}.` });
    return { result: { name: ch.name, inventory: ch.inventory } };
  }

  _setScene({ location, description }) {
    if (location != null) this.scene.location = String(location).slice(0, 80);
    if (description != null) this.scene.description = String(description).slice(0, 600);
    this.addLog({ type: 'scene', location: this.scene.location, text: this.scene.description });
    return { result: { scene: this.scene } };
  }

  _updateQuest(input) {
    if (input.title != null) this.quest.title = String(input.title).slice(0, 100);
    if (input.objective != null) this.quest.objective = String(input.objective).slice(0, 200);
    if (input.notes != null) this.quest.notes = String(input.notes).slice(0, 400);
    if (input.status && ['active', 'complete', 'failed'].includes(input.status)) this.quest.status = input.status;
    const tag = this.quest.status === 'complete' ? '✅' : this.quest.status === 'failed' ? '❌' : '📜';
    this.addLog({ type: 'system', text: `${tag} Quest — ${this.quest.title}: ${this.quest.objective}` });
    return { result: { quest: this.quest } };
  }

  // ---- context for the GM ---------------------------------------------------
  partyLines() {
    return this.characters().map(({ seat, ch }) => {
      const m = ch.mods;
      const modStr = `STR${fmt(m.STR)} DEX${fmt(m.DEX)} CON${fmt(m.CON)} INT${fmt(m.INT)} WIS${fmt(m.WIS)} CHA${fmt(m.CHA)}`;
      const cond = ch.conditions.length ? ` | conditions: ${ch.conditions.join(', ')}` : '';
      const downed = ch.downed ? ' | DOWNED (0 HP)' : '';
      const inv = ch.inventory.slice(0, 8).join(', ');
      return `- ${ch.name} (${ch.archetypeName}, Lv ${ch.level}) HP ${ch.hp}/${ch.maxHp}, AC ${ch.ac} | ${modStr}${cond}${downed} | carrying: ${inv} | gold ${ch.gold}`;
    }).join('\n');
  }

  recentBeats() {
    const kept = this.log.filter((e) => ['narration', 'roll', 'system', 'scene', 'levelup', 'action'].includes(e.type));
    const recent = kept.slice(-CONTEXT_BEATS);
    return recent.map((e) => {
      if (e.type === 'narration') return `GM: ${e.text}`;
      if (e.type === 'action') return `${e.character} declared: "${e.text}"`;
      if (e.type === 'roll') {
        const dc = e.dc != null ? ` vs DC ${e.dc}` : '';
        const oc = e.outcome ? ` → ${e.outcome}${e.crit ? ` (crit ${e.crit})` : ''}` : '';
        return `[roll] ${e.character || ''} ${e.reason || ''}: ${e.notation} = ${e.total}${dc}${oc}`;
      }
      if (e.type === 'scene') return `[scene: ${e.location}] ${e.text}`;
      return `[${e.text}]`;
    }).join('\n');
  }

  // Build the single user message for a GM turn.
  compileContext({ instruction, actions }) {
    const party = this.partyLines() || '(no heroes yet)';
    const beats = this.recentBeats();
    const parts = [];

    parts.push(`ADVENTURE: ${this.adventure.title}`);
    parts.push(`TONE: ${this.adventure.tone}`);
    parts.push('');
    parts.push('THE PARTY:');
    parts.push(party);
    parts.push('');
    parts.push(`CURRENT SCENE: ${this.scene.location} — ${this.scene.description}`);
    parts.push(`ACTIVE QUEST: ${this.quest.title} — ${this.quest.objective} [${this.quest.status}]`);
    if (this.quest.notes) parts.push(`QUEST NOTES: ${this.quest.notes}`);

    if (beats) { parts.push(''); parts.push('STORY SO FAR (most recent last):'); parts.push(beats); }

    parts.push('');
    if (instruction === 'BEGIN') {
      parts.push('TASK: Open the adventure now. Set the opening scene with set_scene, paint it vividly in 3-5 sentences addressed to the party, establish the quest with update_quest, introduce the hook below, and end by inviting the party to act.');
      parts.push(`HOOK: ${this.adventure.hook}`);
    } else {
      parts.push('THIS ROUND — the party declares their actions:');
      for (const a of (actions || [])) parts.push(`- ${a.name} (${a.archetype}): "${a.text}"`);
      parts.push('');
      parts.push('TASK: Resolve this round. Roll for anything uncertain (roll_dice), apply consequences (update_character / manage_inventory), advance the scene, then narrate the outcome in 3-6 sentences and end by inviting the party\'s next move. Address heroes by name and share the spotlight.');
    }
    return parts.join('\n');
  }

  // ---- client view ----------------------------------------------------------
  getStateFor(token) {
    const me = this.seats[token];
    const party = this.characters().map(({ seat, ch }) => ({
      id: seat.id,
      playerName: seat.playerName,
      connected: seat.connected,
      isHost: seat.token === this.hostToken,
      submitted: !!this.round.actions[seat.token],
      name: ch.name, archetypeName: ch.archetypeName, emoji: ch.emoji,
      level: ch.level, hp: ch.hp, maxHp: ch.maxHp, ac: ch.ac,
      conditions: ch.conditions, downed: ch.downed,
    }));
    // Players who joined but haven't made a character yet (lobby presence).
    const pending = Object.values(this.seats)
      .filter((s) => !s.character)
      .map((s) => ({ playerName: s.playerName, connected: s.connected, isHost: s.token === this.hostToken }));

    return {
      code: this.code,
      phase: this.phase,
      adventure: { id: this.adventure.id, title: this.adventure.title, emoji: this.adventure.emoji },
      isHost: token === this.hostToken,
      scene: this.scene,
      quest: this.quest,
      party,
      pending,
      round: {
        number: this.round.number,
        youSubmitted: !!(me && this.round.actions[token]),
        submittedCount: Object.keys(this.round.actions).length,
        liveCount: this.characters().filter(({ seat }) => seat.connected).length,
      },
      gmBusy: this.resolving,
      you: me && me.character ? me.character : null,
      youHaveSeat: !!me,
      log: this.log.slice(-120),
    };
  }

  // ---- persistence ----------------------------------------------------------
  toJSON() {
    return {
      code: this.code,
      adventure: this.adventure,
      hostToken: this.hostToken,
      phase: this.phase,
      createdAt: this.createdAt,
      lastActivity: this.lastActivity,
      seats: this.seats,
      seatSeq: this.seatSeq,
      scene: this.scene,
      quest: this.quest,
      log: this.log.slice(-MAX_LOG),
      logSeq: this.logSeq,
      round: this.round,
    };
  }

  static fromJSON(data) {
    const c = new Campaign(data.code, { adventure: data.adventure, hostToken: data.hostToken });
    c.phase = data.phase || 'lobby';
    c.createdAt = data.createdAt || Date.now();
    c.lastActivity = data.lastActivity || Date.now();
    c.seats = data.seats || {};
    c.seatSeq = data.seatSeq || Object.keys(c.seats).length;
    c.scene = data.scene || c.scene;
    c.quest = data.quest || c.quest;
    c.log = Array.isArray(data.log) ? data.log : [];
    c.logSeq = data.logSeq || (c.log.length ? c.log[c.log.length - 1].id : 0);
    c.round = data.round || { number: 0, actions: {} };
    // On rehydrate everyone is disconnected until they re-join.
    for (const s of Object.values(c.seats)) s.connected = false;
    c.resolving = false;
    c.needsOpening = false;
    return c;
  }
}

function fmt(n) { return n >= 0 ? `+${n}` : `${n}`; }

module.exports = { Campaign, MAX_PARTY };
