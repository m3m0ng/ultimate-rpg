# Ultimate RPG

A single-player, terminal-based fantasy RPG where a large language model is the
**gamemaster**. The AI generates your starter job, your skills, your enemies, and
the narrative — all driven by a personality test and your in-game choices — while
a deterministic TypeScript engine and a power-budget validator keep everything
balanced and fair.

## Concept

- **AI gamemaster.** An LLM (served through [OpenRouter](https://openrouter.ai/))
  narrates the story, runs a personality test to derive your job and starting
  stats, forges skills and passives that reflect who your character has become,
  and designs enemies and chapter bosses.
- **Life-metaphor skill system.** Skills are generated from your *personality*,
  not picked from a static list. Active skills are equipped (max 6) with a
  swappable library; passive traits live in **3 FIFO slots** — as you change, old
  traits fade and new ones settle in. Progression is **milestone-only** (no XP
  grind): bosses are major milestones that level you up, forge a new skill, and
  may evolve your job (e.g. Warrior + creative → Magic Swordsman).
- **Deterministic balance.** Every AI-generated skill, passive, and enemy is
  scored against `budget(level)` by a pure-code validator and deterministically
  clamped if the model over-tunes it — so the flavor is the AI's, but the numbers
  are always fair.

## Setup

Requires Node 20+.

```bash
npm install
```

You need an OpenRouter API key. Set it in your environment:

```bash
export OPENROUTER_API_KEY=sk-or-...
```

(Optionally set `OPENROUTER_BASE_URL` to override the API endpoint.)

## Play

```bash
npm start -- --model anthropic/claude-sonnet-4.6
```

The `--model` flag is optional; if omitted, the saved/default model is used. Your
save lives at `~/.ultimate-rpg/save.json` and model config at
`~/.ultimate-rpg/config.json`.

On first run you'll be asked your name and five personality questions. The elder
then reveals your job, stats, and two starter skills, and the journey begins in
the village of Eldermoor. Type free-text actions to act in the story, or use the
in-game commands below.

### In-game commands

| Command | Effect |
| --- | --- |
| `/model <id>` | Switch the LLM model mid-game (persists to config). |
| `/stats` | Show your current level, job, HP/MP, and stats. |
| `/skills` | List equipped skills, passives, and your skill library. |
| `/swap <equipIndex> <libraryIndex>` | Swap an equipped skill with one from your library. |
| `/fight` | Trigger a mini-encounter (minor milestone). |
| `/boss` | Trigger a chapter boss (major milestone: level-up, new skill, possible passive and job evolution). |
| `/save` | Save your progress. |
| `/quit` | Save and exit. |

Defeat in combat is a narrative setback, not a game over — you're dragged back
from the brink and the story continues, scarred.

## Architecture

Three clean layers:

```
┌──────────────────────────────────────────────────────────────┐
│  CLI / Game Loop  (src/cli.ts, src/game/loop.ts)             │
│  story loop · milestones · commands · save/config            │
└───────────────┬───────────────────────────┬──────────────────┘
                │                            │
   ┌────────────▼───────────┐   ┌────────────▼───────────────┐
   │  AI Gamemaster         │   │  Balance Validator         │
   │  (src/ai/)             │   │  (src/balance/validator.ts)│
   │  OpenRouter client +   │──▶│  powerScore / costScore /  │
   │  role prompts → zod    │   │  budget(level) → clamp      │
   │  JSON (skills, enemies,│   │  every generated entity     │
   │  personality, jobs)    │   └────────────────────────────┘
   └────────────┬───────────┘
                │
   ┌────────────▼─────────────────────────────────────────────┐
   │  Game Engine  (src/engine/)  — pure TypeScript, no AI     │
   │  rng · types/zod schemas · character (level/equip/passive)│
   │  combat (deterministic, seeded turn-based resolver)       │
   └──────────────────────────────────────────────────────────┘
```

1. **Game engine** (`src/engine/`) — a pure, deterministic core: seeded RNG,
   typed data with zod schemas, character creation/level-up/skill+passive
   management, and a turn-based combat resolver. No AI, fully testable.
2. **AI gamemaster** (`src/ai/`) — an OpenRouter chat client that requests
   JSON-mode responses, validates them with zod, and retries/falls back on bad
   output; role-specific prompt builders (narrator, personality test, skill
   forge, encounter generator, personality tagger, job evolution) pipe their
   structured outputs through the balance validator.
3. **Balance validator** (`src/balance/`) — pure code that scores every
   AI-generated skill/passive/enemy against `budget(level)` and deterministically
   clamps anything over budget.

## Development

```bash
npm test        # run the vitest suite
npm run sim     # combat budget-curve sanity simulation (no API key needed)
npm run build   # compile to dist/
```

## Spec

The full design spec lives at
[`docs/superpowers/specs/2026-06-11-ai-gamemaster-rpg-design.md`](docs/superpowers/specs/2026-06-11-ai-gamemaster-rpg-design.md),
and the implementation plan at
[`docs/superpowers/plans/2026-06-11-ai-gamemaster-rpg.md`](docs/superpowers/plans/2026-06-11-ai-gamemaster-rpg.md).
