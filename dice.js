// dice.js — dice-notation parsing + rolling, and d20 check outcomes.
// Pure logic so it can be unit-tested. The server is the only place dice are
// rolled, so the GM (Claude) can never invent a result.

function rollDie(sides) {
  return Math.floor(Math.random() * sides) + 1;
}

// Parse "NdM+K" / "NdM-K" / "dM" / "NdM" / a flat number like "5" or "+3".
// Returns { count, sides, mod }. Throws on garbage.
function parseNotation(notation) {
  if (typeof notation !== 'string') throw new Error('dice notation must be a string');
  const s = notation.trim().toLowerCase().replace(/\s+/g, '');
  const m = s.match(/^([+-]?\d+)?(?:d(\d+))?([+-]\d+)?$/);
  if (!m || (!m[1] && !m[2] && !m[3])) throw new Error(`bad dice notation: ${notation}`);
  let count = 0, sides = 0, mod = m[3] ? parseInt(m[3], 10) : 0;
  if (m[2]) {
    sides = parseInt(m[2], 10);
    count = m[1] ? parseInt(m[1], 10) : 1;
  } else {
    // No die — treat the leading number as a flat modifier ("5", "+3").
    mod += m[1] ? parseInt(m[1], 10) : 0;
  }
  if (count < 0 || count > 100) throw new Error('dice count out of range (0-100)');
  if (sides && (sides < 2 || sides > 1000)) throw new Error('dice sides out of range (2-1000)');
  return { count, sides, mod };
}

// Roll a notation string. Returns { notation, rolls, mod, total, sides }.
function roll(notation) {
  const { count, sides, mod } = parseNotation(notation);
  const rolls = [];
  for (let i = 0; i < count; i++) rolls.push(rollDie(sides));
  const total = rolls.reduce((a, b) => a + b, 0) + mod;
  return { notation: String(notation), rolls, mod, total, sides };
}

// Given a rolled d20 result and an optional DC, decide success/crit.
// naturalRoll is the unmodified d20 face (rolls[0]).
function d20Outcome(naturalRoll, total, dc) {
  let crit = null;
  if (naturalRoll === 20) crit = 'hit';
  else if (naturalRoll === 1) crit = 'miss';
  let outcome = null;
  if (typeof dc === 'number') {
    if (crit === 'hit') outcome = 'success';
    else if (crit === 'miss') outcome = 'failure';
    else outcome = total >= dc ? 'success' : 'failure';
  }
  return { outcome, crit };
}

// Difficulty presets, exposed for documentation / the GM prompt.
const DC = { trivial: 5, easy: 8, medium: 12, hard: 16, heroic: 20, legendary: 25 };

module.exports = { rollDie, parseNotation, roll, d20Outcome, DC };
