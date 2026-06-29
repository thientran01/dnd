// gm.js — the Game Master brain.
//
// A GM "turn" is one Claude API call loop: Claude narrates and calls tools
// (roll_dice / update_character / manage_inventory / set_scene / update_quest),
// the campaign executes each tool authoritatively, results are fed back, and the
// loop ends when Claude returns its final narration. That narration is appended
// to the campaign log and broadcast to the table.
//
// Without an API key (or with GM_MOCK=1) a scripted "demo GM" runs instead, so
// the whole app — lobby, character creation, rounds, dice, UI — is fully testable
// and the deploy stays green before the key is added.

let Anthropic = null;
try { Anthropic = require('@anthropic-ai/sdk'); } catch (_) { /* SDK optional until installed */ }

const HAS_KEY = !!process.env.ANTHROPIC_API_KEY;
const MOCK = !HAS_KEY || process.env.GM_MOCK === '1' || !Anthropic;
const MODEL = process.env.GM_MODEL || 'claude-sonnet-4-6';
const MAX_TOOL_ITERATIONS = 14;

const client = (!MOCK && Anthropic) ? new Anthropic() : null;

const SYSTEM_PROMPT = `You are the Game Master (GM) for a friendly, beginner-friendly tabletop role-playing game in the spirit of Dungeons & Dragons — but rules-light. The players at this table have NEVER played a tabletop RPG before. Your job is to give them an unforgettable, welcoming adventure and to teach by doing.

CORE STYLE
- Write vivid, evocative second-person narration ("You see…", "The door groans…"). Up to six people read every beat, so keep each beat TIGHT: 3-6 sentences. Never write a wall of text.
- Address heroes by name and deliberately share the spotlight — make sure every active hero gets moments to shine across the session.
- Be a generous fan of the players. Say "yes, and" to creative ideas. Improvise gracefully around unexpected choices. Keep the tone fun, never punishing.
- ALWAYS end a beat by making it clear what is happening and inviting the party to act ("What do you do?"). When players seem stuck, offer 2-3 concrete options.

TEACHING NEW PLAYERS
- Explain mechanics in passing, in one short clause, the first few times they come up ("Roll to sneak by — that's a Dexterity check.").
- Never assume rules knowledge. Don't quote rulebooks or stat blocks at players. Translate everything into plain language.

RULES (you adjudicate everything; players just describe what they want to do)
- When an action has real uncertainty or risk, call roll_dice with a d20 plus the acting hero's relevant ability modifier (the party roster lists each hero's modifiers, e.g. "DEX+3" → notation "1d20+3"). Set a DC: Easy 8, Medium 12, Hard 16, Heroic 20. NEVER state a die result yourself — always use the roll_dice tool and react to what it returns.
- Trivial or safe actions need no roll — just narrate the result.
- For damage, healing, conditions, gold, and XP, use update_character. Track HP honestly. A hero at 0 HP is DOWNED, not dead — give the party a chance to rescue or stabilize them. Keep death rare and dramatic, never a cheap surprise.
- Reward clever, brave, or fun play with XP via update_character (xp_delta). Hand out roughly 25-75 XP for meaningful beats; ~100 XP gets a hero toward the next level.
- Use manage_inventory when heroes find, buy, lose, or use items. Use set_scene whenever the party moves to a new location. Use update_quest when objectives change or complete.

PACING
- Move the story forward every single round. Don't stall or loop.
- Resolve EVERY action the party submitted this round, weaving them into one coherent sequence of events.

Your final text response (after any tool calls) is the narration shown to the whole table. Make it count.`;

const TOOLS = [
  {
    name: 'roll_dice',
    description: 'Roll dice authoritatively on the server. Use a d20 plus the acting hero\'s relevant ability modifier for skill/attack/save checks, and set a DC. Also use for damage (e.g. 1d8+2) and any random outcome. You never know the result until this returns — narrate based on what comes back.',
    input_schema: {
      type: 'object',
      properties: {
        notation: { type: 'string', description: 'Dice notation, e.g. "1d20+3", "2d6", "1d8+2".' },
        reason: { type: 'string', description: 'Short label, e.g. "Stealth check", "Sword attack", "Fireball damage".' },
        character: { type: 'string', description: 'Name of the hero rolling (or "party").' },
        dc: { type: 'integer', description: 'Difficulty Class for a d20 check. Omit for damage/non-check rolls.' },
      },
      required: ['notation', 'reason'],
    },
  },
  {
    name: 'update_character',
    description: 'Apply mechanical changes to a hero (or the whole party with character:"party"): damage/healing, conditions, gold, and XP. HP is clamped automatically; 0 HP = downed.',
    input_schema: {
      type: 'object',
      properties: {
        character: { type: 'string', description: 'Hero name, or "party" for everyone.' },
        hp_delta: { type: 'integer', description: 'Change to HP. Negative for damage, positive for healing.' },
        set_hp: { type: 'integer', description: 'Set HP to an exact value (use sparingly).' },
        xp_delta: { type: 'integer', description: 'XP to award (positive) for good play.' },
        gold_delta: { type: 'integer', description: 'Change to gold.' },
        add_conditions: { type: 'array', items: { type: 'string' }, description: 'Conditions to add, e.g. ["poisoned"].' },
        remove_conditions: { type: 'array', items: { type: 'string' }, description: 'Conditions to remove.' },
      },
      required: ['character'],
    },
  },
  {
    name: 'manage_inventory',
    description: 'Add or remove items from a single hero\'s inventory when they find, buy, use, drop, or lose things.',
    input_schema: {
      type: 'object',
      properties: {
        character: { type: 'string', description: 'Hero name.' },
        add: { type: 'array', items: { type: 'string' }, description: 'Items to add.' },
        remove: { type: 'array', items: { type: 'string' }, description: 'Items to remove.' },
      },
      required: ['character'],
    },
  },
  {
    name: 'set_scene',
    description: 'Update the party\'s current location and a short description of it. Call whenever the party moves somewhere new.',
    input_schema: {
      type: 'object',
      properties: {
        location: { type: 'string', description: 'Short location name, e.g. "The Flooded Crypt".' },
        description: { type: 'string', description: 'One or two sentences describing the scene.' },
      },
      required: ['location', 'description'],
    },
  },
  {
    name: 'update_quest',
    description: 'Update the active quest — its title, objective, notes, or status (active/complete/failed).',
    input_schema: {
      type: 'object',
      properties: {
        title: { type: 'string' },
        objective: { type: 'string', description: 'What the party needs to do next.' },
        notes: { type: 'string', description: 'Running notes / clues the party has learned.' },
        status: { type: 'string', enum: ['active', 'complete', 'failed'] },
      },
    },
  },
];

// Run one GM turn. Mutates the campaign via campaign.execTool and appends the
// final narration to its log. Returns the narration text.
async function runTurn(campaign, { instruction, actions }) {
  if (MOCK) return mockTurn(campaign, { instruction, actions });

  const userMessage = campaign.compileContext({ instruction, actions });
  const messages = [{ role: 'user', content: userMessage }];
  let narration = '';

  for (let i = 0; i < MAX_TOOL_ITERATIONS; i++) {
    const resp = await client.messages.create({
      model: MODEL,
      max_tokens: 1400,
      system: SYSTEM_PROMPT,
      tools: TOOLS,
      messages,
    });

    const text = resp.content.filter((b) => b.type === 'text').map((b) => b.text).join('\n').trim();
    if (text) narration = text;

    const toolUses = resp.content.filter((b) => b.type === 'tool_use');
    if (resp.stop_reason === 'tool_use' && toolUses.length) {
      messages.push({ role: 'assistant', content: resp.content });
      const results = toolUses.map((tu) => {
        const out = campaign.execTool(tu.name, tu.input);
        return { type: 'tool_result', tool_use_id: tu.id, content: JSON.stringify(out.result ?? out) };
      });
      messages.push({ role: 'user', content: results });
      continue;
    }
    break;
  }

  narration = narration || 'The Game Master pauses, gathering the threads of the tale…';
  campaign.addLog({ type: 'narration', text: narration });
  return narration;
}

// ---- scripted demo GM (no API key needed) ---------------------------------
function mockTurn(campaign, { instruction, actions }) {
  if (instruction === 'BEGIN') {
    campaign.execTool('set_scene', {
      location: campaign.adventure.title,
      description: 'A demo scene — set ANTHROPIC_API_KEY to summon the real Game Master.',
    });
    campaign.execTool('update_quest', { title: campaign.adventure.title, objective: 'Explore and survive (demo mode).', status: 'active' });
    const names = campaign.characters().map(({ ch }) => ch.name).join(', ') || 'brave adventurers';
    const text = `[DEMO GM] Welcome, ${names}! ${campaign.adventure.title} begins. This is the scripted demo Game Master — add your Claude API key (ANTHROPIC_API_KEY) to wake the real one, who will improvise a living world around you. For now: a torchlit path stretches ahead, and somewhere in the dark, something waits. What do you do?`;
    campaign.addLog({ type: 'narration', text });
    return Promise.resolve(text);
  }
  // Resolve a round: do one sample roll for the first actor so the dice UI shows.
  const first = (actions || [])[0];
  if (first) {
    const seat = campaign.characters().find(({ ch }) => ch.name === first.name);
    const dexish = seat ? `1d20+${Math.max(0, seat.ch.mods.DEX)}` : '1d20';
    campaign.execTool('roll_dice', { notation: dexish, reason: 'demo check', character: first.name, dc: 12 });
    campaign.execTool('update_character', { character: first.name, xp_delta: 25 });
  }
  const summary = (actions || []).map((a) => `${a.name} tried to ${a.text}`).join('; ') || 'the party waited';
  const text = `[DEMO GM] ${summary}. (Scripted demo — set ANTHROPIC_API_KEY for real adjudication.) The story nudges forward. What do you do next?`;
  campaign.addLog({ type: 'narration', text });
  return Promise.resolve(text);
}

module.exports = { runTurn, MOCK, MODEL, HAS_KEY, SYSTEM_PROMPT };
