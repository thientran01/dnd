# CLAUDE.md — Mythwright

Multiplayer browser tabletop RPG (D&D-lite) where **Claude is the Dungeon Master**.
Up to 6 players, no rules knowledge required — players type actions in plain
English; the AI GM narrates, calls for server-rolled dice, and tracks
HP/inventory/quests/XP. Live at https://mythwright-web-production.up.railway.app.

## Architecture

Single Node + Express + Socket.IO service (mirrors the gofish stack).

- `server.js` — Socket.IO rooms + GM-turn orchestration. Authoritative campaign
  state in memory; **round-based loop**: party submits actions → host clicks
  "Resolve round" → ONE Claude call resolves the whole round (keeps story coherent
  and token cost predictable). One in-flight GM lock per campaign. Broadcasts each
  player a filtered view.
- `campaign.js` — one campaign's state (party, scene, quest, log). The GM mutates
  state ONLY through `execTool()`, the single tool-execution path. **Dice are
  rolled here, server-side — never by the model.**
- `gm.js` — the GM: a Claude tool-use loop with 5 tools (`roll_dice`,
  `update_character`, `manage_inventory`, `set_scene`, `update_quest`). Falls back
  to a scripted **demo GM** when `ANTHROPIC_API_KEY` is unset, so the app stays
  testable and the deploy stays green.
- `dice.js` / `rules.js` / `adventures.js` — pure, unit-tested logic (dice
  notation; 6 archetypes + XP/leveling; 3 starter adventures + custom premise).
- `db.js` — optional Supabase persistence over PostgREST (plain fetch, no SDK), so
  a campaign survives a restart and can be rejoined by code.
- `public/` — no-build vanilla-JS client (`index.html`, `app.js`, `styles.css`),
  mobile-first candlelit fantasy theme (Cinzel/Garamond, gold-on-ink).

## Run locally

```bash
npm install
npm start            # http://localhost:3000  (demo GM without ANTHROPIC_API_KEY)
```

`.claude/launch.json` has a preview config named `mythwright` (port 3000).
Env: `ANTHROPIC_API_KEY` (real GM), `GM_MODEL` (default claude-sonnet-4-6),
`SUPABASE_URL`/`SUPABASE_KEY` (persistence), `PORT`.

## Testing

- `npm test` — dice + rules + campaign/GM-pipeline unit tests.
- `npm run test:integration` — full socket flow with the demo GM (auto-installs
  socket.io-client `--no-save`).
- `node smoke-live.js [url]` — real-socket smoke test against the live deploy.

## Deploy

Railway via **tarball upload** (`mcp__railway__deploy`), NOT GitHub auto-deploy —
pushing to GitHub (`thientran01/dnd`) is source control only. Railway project /
service / env / workspace IDs, env-var state, and the CLI fallback live in project
memory:
`~/.claude/projects/C--Users-Thien-OneDrive-Documents/memory/project_mythwright_live.md`.
Read it before deploying. Known state as of 2026-06-28: the live service has NO
`ANTHROPIC_API_KEY` set, so production runs the scripted demo GM until Thien adds
one (setting it triggers a redeploy).

## Supabase

Shared project "thientran01's Project" (ref `lvifnuladhwtmmhrntdp`, same as gofish
and crypto-bot). Table `rpg_campaigns(code pk, state jsonb, updated_at)`,
RLS-enabled with NO policies **by design**; access only via SECURITY DEFINER RPCs
`rpg_save_campaign(text,jsonb)` / `rpg_load_campaign(text)`. Advisor warnings
about RLS-no-policy are expected — do not "fix" them.

## Gotchas / conventions

- Never let the model roll or fabricate dice — all randomness goes through
  `campaign.js`; the GM only requests rolls via the `roll_dice` tool.
- All state mutation flows through `execTool()`; don't add side channels.
- 0 HP means "downed", not dead — beginner-kind by design.
- Keep the demo-GM fallback working: every feature must be exercisable without an
  API key, or tests and the keyless deploy break.

## Git workflow

Never commit to main. Branch → focused commits → PR via `gh pr create` →
self-review + `/quick-review` → squash-merge. Deploy is a separate manual step.
