// Unit tests for dice.js — run with: node test-dice.js
const dice = require('./dice');
let pass = 0, fail = 0;
function ok(cond, msg) { if (cond) { pass++; } else { fail++; console.error('  ✗', msg); } }

// parsing
ok(JSON.stringify(dice.parseNotation('1d20+3')) === JSON.stringify({ count: 1, sides: 20, mod: 3 }), '1d20+3 parses');
ok(JSON.stringify(dice.parseNotation('d20')) === JSON.stringify({ count: 1, sides: 20, mod: 0 }), 'd20 parses');
ok(JSON.stringify(dice.parseNotation('2d6-1')) === JSON.stringify({ count: 2, sides: 6, mod: -1 }), '2d6-1 parses');
ok(JSON.stringify(dice.parseNotation('5')) === JSON.stringify({ count: 0, sides: 0, mod: 5 }), 'flat 5 parses');
ok(JSON.stringify(dice.parseNotation(' 1D8 +2 ')) === JSON.stringify({ count: 1, sides: 8, mod: 2 }), 'whitespace/caps tolerated');

let threw = false; try { dice.parseNotation('hello'); } catch { threw = true; } ok(threw, 'garbage throws');
threw = false; try { dice.parseNotation('200d6'); } catch { threw = true; } ok(threw, 'too many dice throws');

// rolling ranges
for (let i = 0; i < 500; i++) {
  const r = dice.roll('1d20+3');
  ok(r.rolls.length === 1 && r.rolls[0] >= 1 && r.rolls[0] <= 20, 'd20 in [1,20]');
  ok(r.total === r.rolls[0] + 3, 'total = roll + mod');
}
for (let i = 0; i < 200; i++) {
  const r = dice.roll('3d6');
  ok(r.rolls.length === 3 && r.total >= 3 && r.total <= 18, '3d6 in range');
}

// outcomes
ok(dice.d20Outcome(20, 23, 25).crit === 'hit', 'nat 20 = crit hit');
ok(dice.d20Outcome(20, 23, 25).outcome === 'success', 'nat 20 always succeeds');
ok(dice.d20Outcome(1, 19, 10).crit === 'miss', 'nat 1 = crit miss');
ok(dice.d20Outcome(1, 19, 10).outcome === 'failure', 'nat 1 always fails');
ok(dice.d20Outcome(15, 17, 16).outcome === 'success', 'total>=dc succeeds');
ok(dice.d20Outcome(8, 10, 16).outcome === 'failure', 'total<dc fails');
ok(dice.d20Outcome(15, 17, undefined).outcome === null, 'no dc = no outcome');

console.log(`dice.js: ${pass} passed, ${fail} failed`);
process.exit(fail ? 1 : 0);
