// Tests for campaign.js + the GM tool pipeline (using the scripted demo GM).
// run with: node test-campaign.js   (GM_MOCK forced so no API key is needed)
process.env.GM_MOCK = '1';
const { Campaign } = require('./campaign');
const adventures = require('./adventures');
const gm = require('./gm');
let pass = 0, fail = 0;
function ok(cond, msg) { if (cond) { pass++; } else { fail++; console.error('  ✗', msg); } }

const adv = adventures.resolveAdventure('sunken_crypt');
const c = new Campaign('TEST', { adventure: adv, hostToken: 'host1' });

// join + characters
c.join('host1', 'Thien');
c.join('p2', 'Andrew');
ok(Object.keys(c.seats).length === 2, 'two seats');
c.createCharacter('host1', { archetype: 'fighter', name: 'Thalia' });
c.createCharacter('p2', { archetype: 'wizard', name: 'Mage' });
ok(c.characters().length === 2, 'two characters');

// host gating
let threw = false; try { c.start('p2'); } catch { threw = true; } ok(threw, 'non-host cannot start');
c.start('host1');
ok(c.phase === 'playing' && c.needsOpening, 'host starts → playing');

// tool execution: roll
const rolled = c.execTool('roll_dice', { notation: '1d20+2', reason: 'Stealth', character: 'Thalia', dc: 12 });
ok(rolled.result && typeof rolled.result.total === 'number', 'roll_dice returns total');
ok(c.log.some((e) => e.type === 'roll'), 'roll logged');

// tool execution: damage + downed
const dmg = c.execTool('update_character', { character: 'Thalia', hp_delta: -1000 });
ok(dmg.result.downed === true && dmg.result.hp === 0, 'damage downs hero');
const heal = c.execTool('update_character', { character: 'Thalia', hp_delta: 10 });
ok(heal.result.hp === 10, 'healing applies');

// party-wide
const partyHeal = c.execTool('update_character', { character: 'party', hp_delta: 5 });
ok(Array.isArray(partyHeal.result) && partyHeal.result.length === 2, 'party update hits everyone');

// xp/level
c.execTool('update_character', { character: 'Mage', xp_delta: 150 });
const mage = c.characters().find((x) => x.ch.name === 'Mage').ch;
ok(mage.level === 2, 'xp tool levels up');

// inventory
c.execTool('manage_inventory', { character: 'Thalia', add: ['Ancient Key'] });
const thalia = c.characters().find((x) => x.ch.name === 'Thalia').ch;
ok(thalia.inventory.includes('Ancient Key'), 'item added');
c.execTool('manage_inventory', { character: 'Thalia', remove: ['Ancient Key'] });
ok(!thalia.inventory.includes('Ancient Key'), 'item removed');

// scene + quest
c.execTool('set_scene', { location: 'Crypt Entrance', description: 'Cold stone, dripping water.' });
ok(c.scene.location === 'Crypt Entrance', 'scene set');
c.execTool('update_quest', { objective: 'Find the necromancer', status: 'active' });
ok(c.quest.objective === 'Find the necromancer', 'quest set');

// bad tool / bad target are handled gracefully
ok(c.execTool('nonsense', {}).error, 'unknown tool returns error');
ok(c.execTool('update_character', { character: 'Ghost' }).error, 'unknown character returns error');

// actions + round snapshot
c.submitAction('host1', 'I push open the crypt door.');
c.submitAction('p2', 'I ready a firebolt.');
ok(c.round.actions.host1 && c.round.actions.p2, 'actions stored');
ok(c.allActed(), 'allActed true when everyone submitted');
const snap = c.snapshotActions();
ok(snap.length === 2 && Object.keys(c.round.actions).length === 0, 'snapshot clears actions');

// GM mock turn (opening)
(async () => {
  const c2 = new Campaign('T2', { adventure: adv, hostToken: 'h' });
  c2.join('h', 'Solo'); c2.createCharacter('h', { archetype: 'ranger', name: 'Fenn' }); c2.start('h');
  const narr = await gm.runTurn(c2, { instruction: 'BEGIN' });
  ok(typeof narr === 'string' && narr.length > 0, 'mock opening returns narration');
  ok(c2.log.some((e) => e.type === 'narration'), 'opening narration logged');
  ok(c2.scene.description.length > 0, 'opening set a scene');

  // round resolution via mock
  c2.submitAction('h', 'I scout ahead quietly.');
  const acts = c2.snapshotActions();
  const narr2 = await gm.runTurn(c2, { instruction: 'RESOLVE_ROUND', actions: acts });
  ok(narr2.length > 0 && c2.log.some((e) => e.type === 'roll'), 'mock round narrates + rolls');

  // serialization round-trips
  const json = JSON.parse(JSON.stringify(c2.toJSON()));
  const restored = Campaign.fromJSON(json);
  ok(restored.code === 'T2' && restored.characters().length === 1, 'fromJSON restores characters');
  ok(restored.scene.location === c2.scene.location, 'fromJSON restores scene');
  ok(Object.values(restored.seats).every((s) => s.connected === false), 'rehydrated seats start disconnected');

  // getStateFor view
  const view = c2.getStateFor('h');
  ok(view.you && view.you.name === 'Fenn', 'getStateFor includes your character');
  ok(Array.isArray(view.log) && view.party.length === 1, 'getStateFor includes log + party');

  console.log(`campaign.js: ${pass} passed, ${fail} failed`);
  process.exit(fail ? 1 : 0);
})();
