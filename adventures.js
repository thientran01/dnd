// adventures.js — ready-to-run starter adventures so a brand-new party can jump
// straight in. Each "hook" is the seed the GM uses to open the story. There's
// also a Custom option where the host writes their own premise.

const ADVENTURES = {
  sunken_crypt: {
    id: 'sunken_crypt',
    title: 'The Sunken Crypt',
    emoji: '⚰️',
    tagline: 'A classic dungeon crawl — undead are stirring beneath a quiet village.',
    tone: 'Heroic fantasy dungeon crawl. Spooky but not grim; plenty of treasure, traps, and goblin/undead foes.',
    hook: 'The riverside village of Mossford has a problem: every night the dead claw their way out of the old crypt beneath the graveyard, and last night they reached the first houses. The village elder offers the party 200 gold to descend into the flooded crypt, find what is raising the dead, and end it. The adventure opens at dawn at the cracked, half-submerged crypt entrance behind the graveyard chapel.',
    suggestedLevel: 1,
  },
  goblin_toll: {
    id: 'goblin_toll',
    title: 'The Goblin Toll',
    emoji: '👺',
    tagline: 'A lighter romp — cheeky goblins have blockaded the mountain pass.',
    tone: 'Light, comedic adventure. Clever goblins, a kidnapped merchant, room for talking your way out of fights as much as fighting.',
    hook: 'A band of unusually well-organized goblins has strung a rope-and-bell barricade across the only mountain pass to the trade town of Highcrook and is charging an outrageous "toll" — they\'ve already nabbed a merchant who couldn\'t pay. The merchants\' guild hires the party to reopen the pass and rescue the captured trader, Doran Fent. The adventure opens on the forest road as the party rounds a bend and spots the goblins\' barricade ahead, a hand-painted sign reading "PAY OR GO BACK" swinging above it.',
    suggestedLevel: 1,
  },
  whispering_inn: {
    id: 'whispering_inn',
    title: 'The Whispering Inn',
    emoji: '🕯️',
    tagline: 'A mystery with a chill — travelers keep vanishing from a roadside inn.',
    tone: 'Atmospheric mystery / light horror. Investigation, clues, and a creeping dread. Combat is rarer but tense when it comes.',
    hook: 'The Gilded Lantern is the only inn for a day\'s ride in any direction — and lately, guests who check in are gone by morning, beds cold, belongings left behind. The local reeve quietly asks the party to spend the night, find out what is taking people, and stop it. The adventure opens at dusk as the party arrives at the warmly lit inn in a thin drizzle, the innkeeper smiling a little too widely from the doorway.',
    suggestedLevel: 1,
  },
  custom: {
    id: 'custom',
    title: 'Custom Adventure',
    emoji: '✍️',
    tagline: 'Write your own one-line premise and let the GM build the rest.',
    tone: 'Set by the host. The GM will flesh out the world, NPCs, and quest from the premise.',
    hook: null, // filled from the host's custom premise
    suggestedLevel: 1,
  },
};

function listAdventures() {
  return Object.values(ADVENTURES).map((a) => ({
    id: a.id, title: a.title, emoji: a.emoji, tagline: a.tagline,
    custom: a.id === 'custom',
  }));
}

// Resolve an adventure choice into the seed the GM/campaign will use.
function resolveAdventure(id, customPremise) {
  const base = ADVENTURES[id] || ADVENTURES.sunken_crypt;
  if (base.id === 'custom') {
    const premise = String(customPremise || '').trim().slice(0, 600);
    return {
      id: 'custom',
      title: 'A Custom Tale',
      emoji: '✍️',
      tone: 'Set by the host\'s premise. Flesh out the world, NPCs, and quest faithfully from it.',
      hook: premise
        ? `The host set this premise for the adventure: "${premise}". Open the story from here — establish the scene, the hook, and an inviting first decision for the party.`
        : 'The host did not provide a premise. Improvise a fun, beginner-friendly fantasy opening: a tavern, a job offer, and a clear first quest.',
      suggestedLevel: 1,
    };
  }
  return { id: base.id, title: base.title, emoji: base.emoji, tone: base.tone, hook: base.hook, suggestedLevel: base.suggestedLevel };
}

module.exports = { ADVENTURES, listAdventures, resolveAdventure };
