# Ultimate RPG — AI-Gamemaster CLI Prototype (Design Spec)

Date: 2026-06-11
Status: Approved design, pending implementation plan

## Concept

A single-player, terminal-based narrative RPG where an LLM acts as the
gamemaster (D&D-style). The journey starts in a starter village and unfolds
Octopath-style. Jobs and skills are generated dynamically from the player's
personality and choices — but every number that matters is executed by a
deterministic engine and gated by a balance validator. The AI imagines; the
code enforces.

## Scope: Vertical Slice

Starter village → in-fiction personality test (5–6 narrative questions with no
obvious "right" answers) → initial job + 2 starter skills generated → free
exploration with AI-driven scenes and choices → 2–3 combat encounters → learn
1–2 new skills via the skill forge → first job evolution moment → slice ends.

Out of scope: multiplayer, graphics, audio, equipment, economy, persistent
world beyond one local save file.

## Tech Stack

- TypeScript / Node.js CLI.
- LLM access via **OpenRouter** (OpenAI-compatible `/chat/completions` API).
  No Anthropic SDK dependency.
- zod for schema validation of all AI outputs.

### Model selection

- `OPENROUTER_API_KEY` env var for auth; base URL overridable via env/config so
  any OpenAI-compatible endpoint works (including local models).
- `--model <id>` CLI flag and an in-game `/model` command to switch models.
- A settings file (`~/.ultimate-rpg/config.json`) remembers the chosen model.
- Optional per-role model overrides (e.g., a cheap model for personality
  tagging, a stronger model for the skill forge).

## Architecture (3 layers)

### 1. Game engine (pure TypeScript, no AI)

Source of truth for all game state.

- **Character**: level, XP, six stats (VIT, STR, DEX, MAG, SPD, CHA), current
  job, learned skills (max 6 equipped; extras live in a skill library),
  HP/MP, inventory.
- **Combat resolver**: turn-based; executes skill effects from structured data
  (damage formulas, MP costs, cooldowns, status effects, self-debuffs).
  Deterministic given a seeded RNG; fully unit-testable with no API calls.
- **Persistence**: save/load to local JSON.

### 2. AI gamemaster layer (OpenRouter client)

Distinct prompt roles, all returning structured JSON (tool-calling/JSON mode
where supported), validated with zod. Invalid output → one retry → fallback
content so the game never crashes.

- **Narrator**: scene descriptions, NPC dialogue, narrates combat outcomes the
  engine already computed.
- **Encounter generator**: enemies as structured stat blocks, validated
  against player level.
- **Skill forge**: generates new skills from job + personality profile +
  recent actions. Output is a structured skill object, never freeform prose.
- **Personality tracker**: tags meaningful choices (protective, aggressive,
  creative, diplomatic, cautious, ...). Tags accumulate in the profile.
- **Job evolution**: at milestones, proposes an evolved job from dominant
  personality tags (e.g., warrior → magic swordsman if creative dominates,
  → guardian knight if protective dominates).

### 3. Balance validator (pure code — the self-balancing core)

- Every generated skill and enemy is scored against a **power budget**
  `budget(level)`.
- Power score = expected damage/heal/utility per turn. Cost score = MP +
  cooldown + cast time + self-debuffs + activation conditions.
- Rule: `power − cost ≤ budget(level)`.
- Over-budget output: ask the AI once to add drawbacks/reduce numbers; if
  still over budget, deterministically clamp the numbers. This enforces
  "massive damage must carry a debuff" mechanically rather than trusting the
  AI.
- `powerScore` is always computed by the validator, never accepted from the
  AI.

## Data model highlights

- `Skill`: name, flavor description, targeting, costs, `effects[]` (typed:
  damage / heal / buff / debuff / status), cooldown, `drawbacks[]`,
  computed `powerScore`.
- `PersonalityProfile`: tag counts plus a short AI-maintained character
  summary injected into every generation prompt.
- `Enemy`: stat block mirroring the character model, with its own validated
  skills.

## Testing

- Unit tests for the combat engine and balance validator (deterministic, no
  network).
- A combat-sim script pits generated skills against baseline enemies to
  sanity-check the budget curve.
- AI-layer tests use recorded/mocked responses; schema validation paths
  (retry, fallback) covered explicitly.
