# 🐉 Mythwright

A multiplayer, browser-based tabletop RPG (D&D-style) where **Claude is the Dungeon Master**. Up to 6 players, **no rules knowledge required** — you just type what your hero does in plain English, and the AI Game Master narrates the world, calls for dice rolls, and tracks everything.

Built for people who want to play and learn without anyone having to be the GM.

**Live:** https://mythwright-web-production.up.railway.app

---

## How it plays

1. **Host a campaign** — pick a starter adventure (or write your own one-line premise) and get a 4-letter room code.
2. **Friends join** with the code and each make a hero (Fighter, Wizard, Rogue, Cleric, Ranger, Bard — stats are pre-built).
3. **The GM sets the scene** and asks what you do.
4. Everyone **types an action** ("I sneak toward the door", "I swing at the goblin"). The host hits **Resolve round**.
5. The GM **weaves all the actions together**, rolls any dice needed, applies the results (damage, loot, XP), and narrates what happens.
6. Repeat. Earn XP, find loot, level up, and watch your story unfold.

Dice are rolled **on the server**, so outcomes are fair — even the GM can't fudge them. A hero at 0 HP is *downed*, not dead; the party can help them up.

## Architecture

A single Node service (mirrors the `gofish` project's proven stack):

- **`server.js`** — Express + Socket.IO. Holds all authoritative campaign state in memory, orchestrates GM turns (one Claude call per round), broadcasts each player their own filtered view.
- **`campaign.js`** — one campaign's state: party, scene, quest, narrative log. The GM mutates state *only* through `execTool()`, the single tool-execution path. Dice are rolled here.
- **`gm.js`** — the Game Master. A GM turn is a Claude API tool-use loop: Claude narrates and calls tools (`roll_dice`, `update_character`, `manage_inventory`, `set_scene`, `update_quest`); the server executes each authoritatively and feeds results back. Falls back to a scripted **demo GM** with no API key so the whole app is testable.
- **`dice.js` / `rules.js` / `adventures.js`** — pure, unit-tested logic: dice notation, archetypes/leveling, starter adventures.
- **`db.js`** — optional Supabase persistence via SECURITY DEFINER RPCs (RLS-locked table), so a campaign survives a restart and can be rejoined by code.
- **`public/`** — a no-build vanilla-JS client (mobile-first, candlelit fantasy theme).

### Why round-based?

The party submits actions, then the host resolves the round → **one Claude call per round**, not per message. This keeps the story coherent, gives everyone a turn, and keeps token cost predictable.

## Local development

```bash
npm install
cp .env.example .env      # add your ANTHROPIC_API_KEY for the real GM
npm start                 # http://localhost:3000
```

Without `ANTHROPIC_API_KEY` the app runs in **demo GM mode** — perfect for working on the UI. Set `GM_MOCK=1` to force demo mode even with a key.

### Environment

| Var | Required | Notes |
|---|---|---|
| `ANTHROPIC_API_KEY` | for real play | Your Claude API key. Without it → demo GM. |
| `GM_MODEL` | no | Default `claude-sonnet-4-6`. Use `claude-opus-4-8` for richer narration (slower/pricier). |
| `GM_MOCK` | no | Set `1` to force the scripted demo GM. |
| `SUPABASE_URL` / `SUPABASE_KEY` | no | Enables campaign persistence across restarts. |
| `PORT` | no | Railway sets this. Defaults to 3000. |

## Tests

```bash
npm test                  # dice + rules + campaign/GM-pipeline unit tests
npm run test:integration  # full socket flow with the demo GM (auto-installs socket.io-client)
```

## Deploy (Railway)

Deployed via tarball upload through the Railway MCP. To ship changes: edit, `npm test`, then redeploy the directory to the `mythwright-web` service. Set `ANTHROPIC_API_KEY` in the Railway service variables to enable the real GM.
