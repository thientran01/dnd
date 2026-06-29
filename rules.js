// rules.js — character archetypes, creation, ability modifiers, and leveling.
// Deliberately simplified ("D&D-lite") so brand-new players never touch a rulebook.
// Pure logic, unit-tested.

const ABILITIES = ['STR', 'DEX', 'CON', 'INT', 'WIS', 'CHA'];
const mod = (score) => Math.floor((score - 10) / 2);

// Six beginner-friendly archetypes. Stats are pre-assigned (no point-buy math).
const ARCHETYPES = {
  fighter: {
    id: 'fighter', name: 'Fighter', emoji: '⚔️',
    tagline: 'Front-line warrior — hit hard, soak hits.',
    description: 'A master of weapons and armor who stands between the party and danger. Simple, sturdy, and great for a first character.',
    stats: { STR: 16, DEX: 13, CON: 15, INT: 9, WIS: 12, CHA: 10 },
    maxHp: 24, ac: 16, hitDie: 10,
    inventory: ['Longsword', 'Shield', 'Chain mail', 'Healing potion', '3 rations', 'Torch'],
    abilities: [
      { name: 'Second Wind', desc: 'Once per fight, catch your breath to recover a little HP.' },
      { name: 'Cleave', desc: 'On a strong hit, your swing can carry into a second nearby foe.' },
    ],
  },
  wizard: {
    id: 'wizard', name: 'Wizard', emoji: '🪄',
    tagline: 'Glass cannon — devastating spells, fragile body.',
    description: 'A scholar of arcane secrets who solves problems with fire, frost, and clever magic. Powerful but you must pick your moments.',
    stats: { STR: 8, DEX: 13, CON: 12, INT: 16, WIS: 12, CHA: 11 },
    maxHp: 14, ac: 12, hitDie: 6,
    inventory: ['Oak staff', 'Spellbook', 'Component pouch', 'Healing potion', 'Dagger', 'Lantern'],
    abilities: [
      { name: 'Firebolt', desc: 'Hurl a mote of flame at a single enemy.' },
      { name: 'Arcane Shield', desc: 'Briefly conjure a barrier to blunt an incoming blow.' },
      { name: 'Detect Magic', desc: 'Sense enchantments, wards, and lingering sorcery nearby.' },
    ],
  },
  rogue: {
    id: 'rogue', name: 'Rogue', emoji: '🗡️',
    tagline: 'Sneaky striker — stealth, traps, and surprise hits.',
    description: 'A nimble trickster who picks locks, finds traps, and stabs where it hurts. The party\'s problem-solver out of combat and assassin in it.',
    stats: { STR: 10, DEX: 16, CON: 13, INT: 12, WIS: 12, CHA: 13 },
    maxHp: 18, ac: 14, hitDie: 8,
    inventory: ['Two daggers', 'Shortbow', 'Thieves\' tools', 'Healing potion', 'Smoke bomb', 'Rope (50ft)'],
    abilities: [
      { name: 'Sneak Attack', desc: 'Deal extra damage when you strike from hiding or with an ally flanking.' },
      { name: 'Nimble Escape', desc: 'Disengage and slip away without drawing an attack.' },
      { name: 'Pick Locks & Traps', desc: 'Expertly handle locks, traps, and other fiddly mechanisms.' },
    ],
  },
  cleric: {
    id: 'cleric', name: 'Cleric', emoji: '✨',
    tagline: 'Holy support — heal allies, smite the wicked.',
    description: 'A divine champion who mends wounds and channels holy power. The heart of any party — keep your friends alive.',
    stats: { STR: 14, DEX: 10, CON: 14, INT: 10, WIS: 16, CHA: 12 },
    maxHp: 20, ac: 16, hitDie: 8,
    inventory: ['Mace', 'Shield', 'Chain shirt', 'Holy symbol', '2 healing potions', 'Torch'],
    abilities: [
      { name: 'Heal', desc: 'Channel divine energy to restore an ally\'s HP.' },
      { name: 'Bless', desc: 'Grant allies a small bonus to their next rolls.' },
      { name: 'Turn Undead', desc: 'Brandish your holy symbol to repel the undead.' },
    ],
  },
  ranger: {
    id: 'ranger', name: 'Ranger', emoji: '🏹',
    tagline: 'Wilderness hunter — bow, beast, and tracking.',
    description: 'A scout and survivalist deadly at range and at home in the wild. Tracks foes, reads the land, and never misses what others overlook.',
    stats: { STR: 12, DEX: 16, CON: 13, INT: 11, WIS: 14, CHA: 10 },
    maxHp: 20, ac: 14, hitDie: 10,
    inventory: ['Longbow', 'Quiver (40 arrows)', 'Two short swords', 'Leather armor', 'Healing potion', 'Survival kit'],
    abilities: [
      { name: 'Hunter\'s Mark', desc: 'Mark a quarry and deal extra damage to it.' },
      { name: 'Track', desc: 'Follow trails, read signs, and navigate the wilderness.' },
      { name: 'Animal Companion', desc: 'A loyal beast (a hawk or wolf) aids you on the journey.' },
    ],
  },
  bard: {
    id: 'bard', name: 'Bard', emoji: '🎵',
    tagline: 'Silver tongue — charm, trickery, a dash of magic.',
    description: 'A charismatic performer who talks past trouble, inspires allies, and bends a few minds with song. The face of the party and a jack-of-all-trades.',
    stats: { STR: 10, DEX: 14, CON: 12, INT: 12, WIS: 11, CHA: 16 },
    maxHp: 18, ac: 13, hitDie: 8,
    inventory: ['Rapier', 'Lute', 'Leather armor', 'Healing potion', 'Disguise kit', 'Coin purse'],
    abilities: [
      { name: 'Inspire', desc: 'Hearten an ally, granting a bonus to their next roll.' },
      { name: 'Charm', desc: 'Sway a creature\'s attitude with honeyed words or song.' },
      { name: 'Cutting Words', desc: 'A withering quip that throws off an enemy\'s attack or check.' },
    ],
  },
};

const STARTING_GOLD = 15;

// Cumulative XP needed to reach each level (index 0 = level 1).
const XP_THRESHOLDS = [0, 100, 300, 600, 1000, 1500, 2100, 2800, 3600, 4500];

function levelForXp(xp) {
  let level = 1;
  for (let i = 0; i < XP_THRESHOLDS.length; i++) {
    if (xp >= XP_THRESHOLDS[i]) level = i + 1;
  }
  return level;
}

function listArchetypes() {
  return Object.values(ARCHETYPES).map((a) => ({
    id: a.id, name: a.name, emoji: a.emoji, tagline: a.tagline, description: a.description,
    stats: { ...a.stats }, maxHp: a.maxHp, ac: a.ac,
    abilities: a.abilities.map((x) => ({ ...x })),
    inventory: [...a.inventory],
  }));
}

function createCharacter({ archetype, name }) {
  const a = ARCHETYPES[archetype];
  if (!a) throw new Error(`unknown archetype: ${archetype}`);
  const clean = String(name || '').trim().slice(0, 32) || a.name;
  const mods = {};
  for (const k of ABILITIES) mods[k] = mod(a.stats[k]);
  return {
    name: clean,
    archetype: a.id,
    archetypeName: a.name,
    emoji: a.emoji,
    level: 1,
    xp: 0,
    maxHp: a.maxHp,
    hp: a.maxHp,
    ac: a.ac,
    hitDie: a.hitDie,
    stats: { ...a.stats },
    mods,
    conditions: [],
    inventory: [...a.inventory],
    gold: STARTING_GOLD,
    abilities: a.abilities.map((x) => ({ ...x })),
    downed: false,
  };
}

// Clamp HP into [0, maxHp]; mark downed at 0. Returns new hp.
function applyHpDelta(ch, delta) {
  const d = Math.round(Number(delta) || 0);
  ch.hp = Math.max(0, Math.min(ch.maxHp, ch.hp + d));
  ch.downed = ch.hp === 0;
  return ch.hp;
}

function setHp(ch, value) {
  const v = Math.round(Number(value) || 0);
  ch.hp = Math.max(0, Math.min(ch.maxHp, v));
  ch.downed = ch.hp === 0;
  return ch.hp;
}

// Award (or remove) XP and auto-level. Returns the list of new levels reached.
function applyXp(ch, delta) {
  ch.xp = Math.max(0, ch.xp + Math.round(Number(delta) || 0));
  const target = levelForXp(ch.xp);
  const gained = [];
  while (ch.level < target) {
    ch.level++;
    const hpGain = Math.max(1, Math.floor(ch.hitDie / 2) + 1 + ch.mods.CON);
    ch.maxHp += hpGain;
    ch.hp = ch.maxHp; // full heal on level-up — kind to beginners
    ch.downed = false;
    gained.push(ch.level);
  }
  return gained;
}

module.exports = {
  ABILITIES, ARCHETYPES, STARTING_GOLD, XP_THRESHOLDS,
  mod, levelForXp, listArchetypes, createCharacter,
  applyHpDelta, setHp, applyXp,
};
