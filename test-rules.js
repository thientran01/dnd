// Unit tests for rules.js — run with: node test-rules.js
const rules = require('./rules');
let pass = 0, fail = 0;
function ok(cond, msg) { if (cond) { pass++; } else { fail++; console.error('  ✗', msg); } }

// archetypes
const list = rules.listArchetypes();
ok(list.length === 6, 'six archetypes');
ok(list.every((a) => a.maxHp > 0 && a.ac > 0 && a.abilities.length >= 2), 'archetypes well-formed');

// creation
const ch = rules.createCharacter({ archetype: 'fighter', name: 'Thalia' });
ok(ch.name === 'Thalia' && ch.archetype === 'fighter', 'character created');
ok(ch.hp === ch.maxHp && ch.level === 1 && ch.xp === 0, 'fresh stats');
ok(ch.mods.STR === rules.mod(ch.stats.STR), 'modifier computed');
ok(ch.inventory.length > 0 && ch.gold === rules.STARTING_GOLD, 'starting kit');

let threw = false; try { rules.createCharacter({ archetype: 'wizardz' }); } catch { threw = true; } ok(threw, 'bad archetype throws');
const noName = rules.createCharacter({ archetype: 'wizard' }); ok(noName.name === 'Wizard', 'name falls back to class');

// HP clamp
rules.applyHpDelta(ch, -1000); ok(ch.hp === 0 && ch.downed, 'damage floors at 0 → downed');
rules.applyHpDelta(ch, 5); ok(ch.hp === 5 && !ch.downed, 'healing revives');
rules.applyHpDelta(ch, 9999); ok(ch.hp === ch.maxHp, 'healing caps at max');
rules.setHp(ch, 3); ok(ch.hp === 3, 'setHp works');

// leveling
const lvl = rules.createCharacter({ archetype: 'rogue', name: 'Bramble' });
const before = lvl.maxHp;
const gained = rules.applyXp(lvl, 100);
ok(lvl.level === 2 && gained.includes(2), 'reaches level 2 at 100xp');
ok(lvl.maxHp > before && lvl.hp === lvl.maxHp, 'level-up grants HP + full heal');
rules.applyXp(lvl, 1000); ok(lvl.level >= 4, 'big xp multi-levels');
ok(rules.levelForXp(0) === 1 && rules.levelForXp(300) === 3, 'levelForXp thresholds');

console.log(`rules.js: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
