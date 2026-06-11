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
exploration with AI-driven scenes and choices → 1–2 story mini-fights → learn
1–2 new skills via the skill forge → chapter boss fight (major milestone:
level up, stat growth shaped by play) → first job evolution moment → slice
ends.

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

- **Character**: level (milestone-driven, no XP), six stats (VIT, STR, DEX, MAG, SPD, CHA), current
  job, learned skills (max 6 equipped; extras live in a skill library),
  HP/MP, inventory, three passive-skill slots (FIFO by acquisition level).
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

## Progression: milestone-only, no grind

There is no XP and no kill-count grinding. The game is story-first (CLI/text),
so the character grows only at **milestones** — story beats the AI gamemaster
authors: surviving a boss, completing an arc, making a major personal
decision.

- **Major milestones** (boss defeated, arc completed): level up — stat growth
  shaped by how the player acted during the arc (fought physically → STR/VIT,
  talked their way through → CHA, etc.), plus a skill forge trigger.
- **Minor milestones** (significant scenes, mini-fights, big choices): smaller
  rewards — a single stat bump, a skill upgrade, or personality tags.
- **Passive-skill milestones** occur at fixed levels as described below.
- "Level" remains as a numeric anchor for the balance budget, but it only
  moves at major milestones.

### Combat structure (Octopath-flavored, story-driven)

- **Boss fights**: the combat centerpiece — full tactical turn-based fights,
  roughly one per chapter/arc.
- **Story mini-fights**: shorter tactical fights (ambushes, duels, escorts)
  when the narrative calls for them.
- **No filler wild encounters.** If the AI injects a roaming-monster event, it
  is rare and always counts as a minor milestone — every fight that happens
  matters; none exist for grinding.
- Minor conflicts outside these resolve narratively via stat checks (a roll
  modified by stats and personality, narrated by the AI).

## Skill system: active vs passive

The design mirrors a human life: you don't choose your talents at birth (job),
you accumulate personality traits as you age (passive skills), you gain
knowledge over time that you apply deliberately (active skills), and how you
choose to develop yourself shapes your body and mind (stats).

### Active skills (6 slots, player-chosen)

- Generated by the skill forge based on job type and progression.
- The player chooses which 6 to equip; unequipped skills stay in the skill
  library and can be swapped outside combat.

### Passive skills (3 slots, AI-chosen, FIFO)

- Always-on effects (e.g., stat modifiers, conditional triggers, resistances)
  — never activated manually.
- Learned automatically at fixed level milestones. At each milestone, the game
  runs a short in-fiction personality check (AI-driven, drawing on the
  accumulated personality profile and recent choices) to determine what the
  passive is. The player does not pick it.
- The first 3 milestones fill the 3 slots. From the 4th onward, each new
  passive evicts the **oldest** passive (FIFO) — traits fade as new ones form.
  Evicted passives are gone, not stored in a library.
- Passive skills go through the same balance validator and power budget as
  active skills; their always-on nature is priced into their cost score.

The vertical slice includes at least the first passive-skill milestone so the
mechanic is exercised end-to-end.

## Data model highlights

- `Skill` (active): name, flavor description, targeting, costs, `effects[]`
  (typed: damage / heal / buff / debuff / status), cooldown, `drawbacks[]`,
  computed `powerScore`.
- `PassiveSkill`: name, flavor description, `effects[]` (typed: stat modifier /
  conditional trigger / resistance), `drawbacks[]`, computed `powerScore`,
  `learnedAtLevel` (drives FIFO eviction order).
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
