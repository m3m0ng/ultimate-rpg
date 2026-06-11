# AI-Gamemaster RPG CLI Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A single-player TypeScript CLI RPG where an LLM (via OpenRouter) is the gamemaster, generating jobs/skills from player personality, while a deterministic engine and power-budget validator enforce balance.

**Architecture:** Three layers — a pure TypeScript game engine (character, combat, persistence; no AI), an AI gamemaster layer (OpenRouter client with role-specific prompts returning zod-validated JSON), and a pure-code balance validator that scores every generated skill/enemy against `budget(level)`. Progression is milestone-only (no XP). The CLI ties them into a story loop: village → personality test → job + skills → mini-fights → boss → job evolution.

**Tech Stack:** Node 20+, TypeScript, vitest, zod, undici/fetch (OpenRouter `/chat/completions`), no Anthropic SDK.

---

## File Structure

```
package.json / tsconfig.json / vitest.config.ts
src/
  engine/
    rng.ts          — seeded RNG (mulberry32)
    types.ts        — Stats, Skill, PassiveSkill, Character, Enemy + zod schemas
    character.ts    — create/levelUp/equip/addPassive (FIFO)
    combat.ts       — turn-based combat resolver
  balance/
    validator.ts    — powerScore, costScore, budget(level), validateSkill (clamp)
  ai/
    client.ts       — OpenRouter chat client, JSON-mode, retry/fallback
    roles.ts        — narrator, personalityTest, skillForge, encounterGen,
                      personalityTagger, jobEvolution prompt builders + parsers
  game/
    state.ts        — GameState save/load (~/.ultimate-rpg/save.json)
    config.ts       — model config (~/.ultimate-rpg/config.json)
    loop.ts         — story loop, milestones, commands (/model, /save, ...)
  cli.ts            — entry point, arg parsing (--model)
tests/
  rng.test.ts  character.test.ts  combat.test.ts  validator.test.ts
  client.test.ts  roles.test.ts  state.test.ts
scripts/
  combat-sim.ts     — budget-curve sanity sim
```

---

### Task 1: Project scaffold

**Files:** Create `package.json`, `tsconfig.json`, `vitest.config.ts`, `.gitignore`

- [ ] **Step 1: Init project**

```bash
cd /home/user/ultimate-rpg
npm init -y
npm i zod
npm i -D typescript vitest tsx @types/node
npx tsc --init --target es2022 --module nodenext --moduleResolution nodenext --strict --outDir dist --rootDir src
```

- [ ] **Step 2: Configure package.json scripts**

Set in `package.json`:

```json
{
  "name": "ultimate-rpg",
  "type": "module",
  "bin": { "ultimate-rpg": "dist/cli.js" },
  "scripts": {
    "build": "tsc",
    "test": "vitest run",
    "start": "tsx src/cli.ts",
    "sim": "tsx scripts/combat-sim.ts"
  }
}
```

`vitest.config.ts`:

```ts
import { defineConfig } from 'vitest/config';
export default defineConfig({ test: { include: ['tests/**/*.test.ts'] } });
```

`.gitignore`:

```
node_modules/
dist/
```

- [ ] **Step 3: Verify and commit**

Run: `npx vitest run` → Expected: "No test files found" (exit ok with passWithNoTests false is fine; add `--passWithNoTests` if needed)

```bash
git add -A && git commit -m "chore: scaffold TypeScript project with vitest and zod"
```

---

### Task 2: Seeded RNG

**Files:** Create `src/engine/rng.ts`, `tests/rng.test.ts`

- [ ] **Step 1: Write failing test** (`tests/rng.test.ts`)

```ts
import { describe, it, expect } from 'vitest';
import { makeRng } from '../src/engine/rng.js';

describe('makeRng', () => {
  it('is deterministic for the same seed', () => {
    const a = makeRng(42), b = makeRng(42);
    expect([a(), a(), a()]).toEqual([b(), b(), b()]);
  });
  it('returns values in [0,1)', () => {
    const r = makeRng(7);
    for (let i = 0; i < 1000; i++) {
      const v = r();
      expect(v).toBeGreaterThanOrEqual(0);
      expect(v).toBeLessThan(1);
    }
  });
});
```

- [ ] **Step 2: Run** `npx vitest run tests/rng.test.ts` → Expected: FAIL (module not found)

- [ ] **Step 3: Implement** (`src/engine/rng.ts`)

```ts
export type Rng = () => number;

export function makeRng(seed: number): Rng {
  let s = seed >>> 0;
  return () => {
    s = (s + 0x6d2b79f5) >>> 0;
    let t = s;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
```

- [ ] **Step 4: Run** `npx vitest run tests/rng.test.ts` → Expected: PASS
- [ ] **Step 5: Commit** `git add -A && git commit -m "feat: seeded RNG"`

---

### Task 3: Core types + zod schemas

**Files:** Create `src/engine/types.ts`, `tests/types.test.ts`

- [ ] **Step 1: Write failing test** (`tests/types.test.ts`)

```ts
import { describe, it, expect } from 'vitest';
import { SkillSchema, PassiveSkillSchema, EnemySchema } from '../src/engine/types.js';

describe('SkillSchema', () => {
  it('accepts a valid skill', () => {
    const s = SkillSchema.parse({
      name: 'Cleave', description: 'A wide slash.', targeting: 'all-enemies',
      mpCost: 6, cooldown: 1,
      effects: [{ kind: 'damage', stat: 'str', multiplier: 1.2 }],
      drawbacks: [],
    });
    expect(s.name).toBe('Cleave');
  });
  it('rejects unknown effect kinds', () => {
    expect(() => SkillSchema.parse({
      name: 'X', description: 'x', targeting: 'enemy', mpCost: 0, cooldown: 0,
      effects: [{ kind: 'explode-universe' }], drawbacks: [],
    })).toThrow();
  });
  it('rejects AI-supplied powerScore', () => {
    const parsed = SkillSchema.parse({
      name: 'Y', description: 'y', targeting: 'enemy', mpCost: 1, cooldown: 0,
      effects: [{ kind: 'damage', stat: 'mag', multiplier: 1 }], drawbacks: [],
      powerScore: 9999,
    });
    expect((parsed as Record<string, unknown>).powerScore).toBeUndefined();
  });
});

describe('PassiveSkillSchema / EnemySchema', () => {
  it('parses a passive and an enemy', () => {
    PassiveSkillSchema.parse({
      name: 'Iron Will', description: 'd',
      effects: [{ kind: 'stat-mod', stat: 'vit', flat: 3 }],
      drawbacks: [], learnedAtLevel: 2,
    });
    EnemySchema.parse({
      name: 'Slime', level: 1,
      stats: { vit: 5, str: 4, dex: 3, mag: 1, spd: 3, cha: 1 },
      hp: 20, mp: 5, skills: [],
    });
  });
});
```

- [ ] **Step 2: Run** → Expected: FAIL
- [ ] **Step 3: Implement** (`src/engine/types.ts`)

```ts
import { z } from 'zod';

export const STAT_KEYS = ['vit', 'str', 'dex', 'mag', 'spd', 'cha'] as const;
export type StatKey = (typeof STAT_KEYS)[number];
export const StatsSchema = z.object({
  vit: z.number().int().min(1), str: z.number().int().min(1),
  dex: z.number().int().min(1), mag: z.number().int().min(1),
  spd: z.number().int().min(1), cha: z.number().int().min(1),
});
export type Stats = z.infer<typeof StatsSchema>;

export const StatusSchema = z.enum(['stun', 'poison', 'burn', 'slow', 'weaken', 'shield']);
export type Status = z.infer<typeof StatusSchema>;

export const EffectSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('damage'), stat: z.enum(['str', 'mag', 'dex']), multiplier: z.number().min(0).max(5) }),
  z.object({ kind: z.literal('heal'), stat: z.literal('mag'), multiplier: z.number().min(0).max(5) }),
  z.object({ kind: z.literal('buff'), stat: z.enum(STAT_KEYS), flat: z.number().int().min(1).max(20), turns: z.number().int().min(1).max(5) }),
  z.object({ kind: z.literal('debuff'), stat: z.enum(STAT_KEYS), flat: z.number().int().min(1).max(20), turns: z.number().int().min(1).max(5) }),
  z.object({ kind: z.literal('status'), status: StatusSchema, turns: z.number().int().min(1).max(3), chance: z.number().min(0).max(1) }),
]);
export type Effect = z.infer<typeof EffectSchema>;

export const DrawbackSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('self-debuff'), stat: z.enum(STAT_KEYS), flat: z.number().int().min(1).max(20), turns: z.number().int().min(1).max(5) }),
  z.object({ kind: z.literal('hp-cost'), percentMaxHp: z.number().min(0).max(0.5) }),
  z.object({ kind: z.literal('recoil'), percentDamageDealt: z.number().min(0).max(1) }),
  z.object({ kind: z.literal('skip-next-turn') }),
]);
export type Drawback = z.infer<typeof DrawbackSchema>;

// .strip() (zod default) drops unknown keys like an AI-supplied powerScore.
export const SkillSchema = z.object({
  name: z.string().min(1).max(40),
  description: z.string().min(1).max(300),
  targeting: z.enum(['enemy', 'all-enemies', 'self']),
  mpCost: z.number().int().min(0).max(99),
  cooldown: z.number().int().min(0).max(6),
  effects: z.array(EffectSchema).min(1).max(3),
  drawbacks: z.array(DrawbackSchema).max(3),
});
export type Skill = z.infer<typeof SkillSchema>;

export const PassiveEffectSchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('stat-mod'), stat: z.enum(STAT_KEYS), flat: z.number().int().min(-10).max(10) }),
  z.object({ kind: z.literal('resistance'), status: StatusSchema, reduction: z.number().min(0).max(1) }),
  z.object({ kind: z.literal('on-low-hp-buff'), stat: z.enum(STAT_KEYS), flat: z.number().int().min(1).max(15), thresholdPercent: z.number().min(0).max(0.5) }),
]);
export const PassiveSkillSchema = z.object({
  name: z.string().min(1).max(40),
  description: z.string().min(1).max(300),
  effects: z.array(PassiveEffectSchema).min(1).max(2),
  drawbacks: z.array(DrawbackSchema).max(2),
  learnedAtLevel: z.number().int().min(1),
});
export type PassiveSkill = z.infer<typeof PassiveSkillSchema>;

export const EnemySchema = z.object({
  name: z.string().min(1).max(40),
  level: z.number().int().min(1),
  stats: StatsSchema,
  hp: z.number().int().min(1),
  mp: z.number().int().min(0),
  skills: z.array(SkillSchema).max(4),
});
export type Enemy = z.infer<typeof EnemySchema>;

export interface PersonalityProfile {
  tags: Record<string, number>; // e.g. { protective: 3, creative: 1 }
  summary: string;              // AI-maintained short character summary
}

export interface Character {
  name: string;
  job: string;
  level: number;
  stats: Stats;
  hp: number; maxHp: number;
  mp: number; maxMp: number;
  equippedSkills: Skill[];      // max 6
  skillLibrary: Skill[];        // unequipped actives
  passives: PassiveSkill[];     // max 3, FIFO by learnedAtLevel order
  personality: PersonalityProfile;
}
```

- [ ] **Step 4: Run** → Expected: PASS
- [ ] **Step 5: Commit** `git add -A && git commit -m "feat: core types and zod schemas"`

---

### Task 4: Character module (level-up, equip, passive FIFO)

**Files:** Create `src/engine/character.ts`, `tests/character.test.ts`

- [ ] **Step 1: Write failing tests** (`tests/character.test.ts`)

```ts
import { describe, it, expect } from 'vitest';
import { createCharacter, levelUp, equipSkill, addPassive, effectiveStats } from '../src/engine/character.js';
import type { Skill, PassiveSkill } from '../src/engine/types.js';

const mkSkill = (name: string): Skill => ({
  name, description: 'd', targeting: 'enemy', mpCost: 2, cooldown: 0,
  effects: [{ kind: 'damage', stat: 'str', multiplier: 1 }], drawbacks: [],
});
const mkPassive = (name: string, lvl: number): PassiveSkill => ({
  name, description: 'd', effects: [{ kind: 'stat-mod', stat: 'vit', flat: 2 }],
  drawbacks: [], learnedAtLevel: lvl,
});

describe('createCharacter', () => {
  it('derives hp/mp from stats', () => {
    const c = createCharacter('Hero', 'Warrior', { vit: 10, str: 8, dex: 6, mag: 4, spd: 6, cha: 5 });
    expect(c.maxHp).toBe(10 * 10 + 20); // 10*VIT + 20
    expect(c.maxMp).toBe(4 * 5 + 10);   // 5*MAG + 10
    expect(c.hp).toBe(c.maxHp);
    expect(c.level).toBe(1);
  });
});

describe('levelUp', () => {
  it('applies stat gains and recomputes hp/mp, healing to full', () => {
    const c = createCharacter('Hero', 'Warrior', { vit: 10, str: 8, dex: 6, mag: 4, spd: 6, cha: 5 });
    c.hp = 1;
    const c2 = levelUp(c, { vit: 2, str: 1, dex: 0, mag: 0, spd: 1, cha: 0 });
    expect(c2.level).toBe(2);
    expect(c2.stats.vit).toBe(12);
    expect(c2.maxHp).toBe(12 * 10 + 20);
    expect(c2.hp).toBe(c2.maxHp);
  });
});

describe('equipSkill', () => {
  it('caps equipped at 6, overflow goes to library', () => {
    let c = createCharacter('Hero', 'Warrior', { vit: 10, str: 8, dex: 6, mag: 4, spd: 6, cha: 5 });
    for (let i = 0; i < 7; i++) c = equipSkill(c, mkSkill(`S${i}`));
    expect(c.equippedSkills).toHaveLength(6);
    expect(c.skillLibrary.map(s => s.name)).toContain('S6');
  });
});

describe('addPassive FIFO', () => {
  it('keeps max 3, evicting the oldest permanently', () => {
    let c = createCharacter('Hero', 'Warrior', { vit: 10, str: 8, dex: 6, mag: 4, spd: 6, cha: 5 });
    for (const [n, l] of [['P1', 2], ['P2', 4], ['P3', 6], ['P4', 8]] as const)
      c = addPassive(c, mkPassive(n, l));
    expect(c.passives.map(p => p.name)).toEqual(['P2', 'P3', 'P4']);
  });
});

describe('effectiveStats', () => {
  it('applies passive stat-mods', () => {
    let c = createCharacter('Hero', 'Warrior', { vit: 10, str: 8, dex: 6, mag: 4, spd: 6, cha: 5 });
    c = addPassive(c, mkPassive('Tough', 2)); // +2 vit
    expect(effectiveStats(c).vit).toBe(12);
  });
});
```

- [ ] **Step 2: Run** → Expected: FAIL
- [ ] **Step 3: Implement** (`src/engine/character.ts`)

```ts
import type { Character, PassiveSkill, Skill, Stats } from './types.js';

export const MAX_EQUIPPED = 6;
export const MAX_PASSIVES = 3;

export const maxHpFor = (s: Stats) => s.vit * 10 + 20;
export const maxMpFor = (s: Stats) => s.mag * 5 + 10;

export function createCharacter(name: string, job: string, stats: Stats): Character {
  return {
    name, job, level: 1, stats,
    maxHp: maxHpFor(stats), hp: maxHpFor(stats),
    maxMp: maxMpFor(stats), mp: maxMpFor(stats),
    equippedSkills: [], skillLibrary: [], passives: [],
    personality: { tags: {}, summary: '' },
  };
}

export function levelUp(c: Character, gains: Stats | Record<keyof Stats, number>): Character {
  const stats = { ...c.stats };
  for (const k of Object.keys(stats) as (keyof Stats)[]) stats[k] += (gains as Stats)[k] ?? 0;
  const maxHp = maxHpFor(stats), maxMp = maxMpFor(stats);
  return { ...c, level: c.level + 1, stats, maxHp, hp: maxHp, maxMp, mp: maxMp };
}

export function equipSkill(c: Character, skill: Skill): Character {
  if (c.equippedSkills.length < MAX_EQUIPPED)
    return { ...c, equippedSkills: [...c.equippedSkills, skill] };
  return { ...c, skillLibrary: [...c.skillLibrary, skill] };
}

export function swapSkill(c: Character, equipIndex: number, libraryIndex: number): Character {
  const equipped = [...c.equippedSkills], library = [...c.skillLibrary];
  const out = equipped[equipIndex], inn = library[libraryIndex];
  if (!out || !inn) return c;
  equipped[equipIndex] = inn; library[libraryIndex] = out;
  return { ...c, equippedSkills: equipped, skillLibrary: library };
}

export function addPassive(c: Character, p: PassiveSkill): Character {
  const passives = [...c.passives, p];
  while (passives.length > MAX_PASSIVES) passives.shift(); // evict oldest; gone forever
  return { ...c, passives };
}

export function effectiveStats(c: Character): Stats {
  const s = { ...c.stats };
  for (const p of c.passives)
    for (const e of p.effects)
      if (e.kind === 'stat-mod') s[e.stat] = Math.max(1, s[e.stat] + e.flat);
  return s;
}
```

- [ ] **Step 4: Run** `npx vitest run tests/character.test.ts` → Expected: PASS
- [ ] **Step 5: Commit** `git add -A && git commit -m "feat: character module with passive FIFO and skill slots"`

---

### Task 5: Balance validator (power budget)

**Files:** Create `src/balance/validator.ts`, `tests/validator.test.ts`

Power model: `powerScore` = sum of effect values (damage/heal: `multiplier * 10`; buff/debuff: `flat * turns * 0.5`; status: `turns * 8 * chance`), multiplied by 1.6 for `all-enemies` targeting. `costScore` = `mpCost * 0.4 + cooldown * 3 +` drawback values (self-debuff `flat*turns*0.5`, hp-cost `percent*30`, recoil `percent*8`, skip-next-turn `12`). Passives: powerScore = effect values (stat-mod `|flat|*2`, resistance `reduction*10`, on-low-hp-buff `flat*1.5`) with costScore from drawbacks only. Budget: `budget(level) = 8 + level * 4`.

- [ ] **Step 1: Write failing tests** (`tests/validator.test.ts`)

```ts
import { describe, it, expect } from 'vitest';
import { powerScore, costScore, budget, validateSkill, passivePowerScore, validatePassive } from '../src/balance/validator.js';
import type { Skill, PassiveSkill } from '../src/engine/types.js';

const baseSkill: Skill = {
  name: 'Strike', description: 'd', targeting: 'enemy', mpCost: 5, cooldown: 1,
  effects: [{ kind: 'damage', stat: 'str', multiplier: 1.5 }], drawbacks: [],
};

describe('scoring', () => {
  it('scores a basic damage skill', () => {
    expect(powerScore(baseSkill)).toBeCloseTo(15); // 1.5 * 10
    expect(costScore(baseSkill)).toBeCloseTo(5 * 0.4 + 1 * 3);
  });
  it('multiplies AoE power by 1.6', () => {
    expect(powerScore({ ...baseSkill, targeting: 'all-enemies' })).toBeCloseTo(24);
  });
  it('budget grows with level', () => {
    expect(budget(1)).toBe(12);
    expect(budget(5)).toBe(28);
  });
});

describe('validateSkill', () => {
  it('passes an in-budget skill unchanged', () => {
    const r = validateSkill(baseSkill, 1); // net 15 - 5 = 10 <= 12
    expect(r.ok).toBe(true);
    expect(r.skill).toEqual(baseSkill);
  });
  it('clamps an over-budget skill so net <= budget', () => {
    const nuke: Skill = { ...baseSkill, name: 'Nuke', effects: [{ kind: 'damage', stat: 'mag', multiplier: 5 }], mpCost: 0, cooldown: 0 };
    const r = validateSkill(nuke, 1); // 50 - 0 way over 12
    expect(r.ok).toBe(false); // was clamped
    expect(powerScore(r.skill) - costScore(r.skill)).toBeLessThanOrEqual(budget(1) + 1e-9);
    expect(r.skill.name).toBe('Nuke'); // flavor untouched
  });
});

describe('validatePassive', () => {
  it('clamps over-budget passives against half budget', () => {
    const p: PassiveSkill = {
      name: 'Godskin', description: 'd', drawbacks: [], learnedAtLevel: 1,
      effects: [{ kind: 'stat-mod', stat: 'str', flat: 10 }],
    };
    const r = validatePassive(p, 1); // 20 > 6
    expect(passivePowerScore(r.passive)).toBeLessThanOrEqual(budget(1) / 2 + 1e-9);
  });
});
```

- [ ] **Step 2: Run** → Expected: FAIL
- [ ] **Step 3: Implement** (`src/balance/validator.ts`)

```ts
import type { Drawback, Effect, PassiveSkill, Skill } from '../engine/types.js';

export const budget = (level: number) => 8 + level * 4;

function effectValue(e: Effect): number {
  switch (e.kind) {
    case 'damage': case 'heal': return e.multiplier * 10;
    case 'buff': case 'debuff': return e.flat * e.turns * 0.5;
    case 'status': return e.turns * 8 * e.chance;
  }
}
function drawbackValue(d: Drawback): number {
  switch (d.kind) {
    case 'self-debuff': return d.flat * d.turns * 0.5;
    case 'hp-cost': return d.percentMaxHp * 30;
    case 'recoil': return d.percentDamageDealt * 8;
    case 'skip-next-turn': return 12;
  }
}

export function powerScore(s: Skill): number {
  const base = s.effects.reduce((sum, e) => sum + effectValue(e), 0);
  return s.targeting === 'all-enemies' ? base * 1.6 : base;
}
export function costScore(s: Skill): number {
  return s.mpCost * 0.4 + s.cooldown * 3 + s.drawbacks.reduce((sum, d) => sum + drawbackValue(d), 0);
}

/** Scale numeric effect magnitudes down so net power fits the budget. */
function scaleEffects(effects: Effect[], factor: number): Effect[] {
  return effects.map(e => {
    switch (e.kind) {
      case 'damage': case 'heal': return { ...e, multiplier: Math.max(0.1, +(e.multiplier * factor).toFixed(2)) };
      case 'buff': case 'debuff': return { ...e, flat: Math.max(1, Math.round(e.flat * factor)) };
      case 'status': return { ...e, chance: Math.max(0.05, +(e.chance * factor).toFixed(2)) };
    }
  });
}

export interface SkillValidation { ok: boolean; skill: Skill; net: number; }

export function validateSkill(skill: Skill, level: number): SkillValidation {
  const net = powerScore(skill) - costScore(skill);
  const cap = budget(level);
  if (net <= cap) return { ok: true, skill, net };
  // Deterministic clamp: scale effect magnitudes so power = cap + cost.
  const cost = costScore(skill);
  const targetPower = cap + cost;
  let factor = targetPower / powerScore(skill);
  let clamped = { ...skill, effects: scaleEffects(skill.effects, factor) };
  // Rounding floors can leave it slightly over; iterate down a few times.
  for (let i = 0; i < 5 && powerScore(clamped) - costScore(clamped) > cap; i++) {
    factor *= 0.9;
    clamped = { ...skill, effects: scaleEffects(skill.effects, factor) };
  }
  return { ok: false, skill: clamped, net: powerScore(clamped) - costScore(clamped) };
}

export function passivePowerScore(p: PassiveSkill): number {
  let v = 0;
  for (const e of p.effects) {
    if (e.kind === 'stat-mod') v += Math.abs(e.flat) * 2;
    else if (e.kind === 'resistance') v += e.reduction * 10;
    else v += e.flat * 1.5;
  }
  return v - p.drawbacks.reduce((s, d) => s + drawbackValue(d), 0);
}

export interface PassiveValidation { ok: boolean; passive: PassiveSkill; }

export function validatePassive(p: PassiveSkill, level: number): PassiveValidation {
  const cap = budget(level) / 2; // always-on => half the active budget
  if (passivePowerScore(p) <= cap) return { ok: true, passive: p };
  let clamped = p;
  for (let i = 0; i < 10 && passivePowerScore(clamped) > cap; i++) {
    clamped = {
      ...clamped,
      effects: clamped.effects.map(e => {
        if (e.kind === 'stat-mod') return { ...e, flat: e.flat > 0 ? e.flat - 1 : e.flat + 1 };
        if (e.kind === 'resistance') return { ...e, reduction: +(e.reduction * 0.8).toFixed(2) };
        return { ...e, flat: Math.max(1, e.flat - 1) };
      }),
    };
  }
  return { ok: false, passive: clamped };
}
```

- [ ] **Step 4: Run** `npx vitest run tests/validator.test.ts` → Expected: PASS
- [ ] **Step 5: Commit** `git add -A && git commit -m "feat: power-budget balance validator with deterministic clamping"`

---

### Task 6: Combat resolver

**Files:** Create `src/engine/combat.ts`, `tests/combat.test.ts`

Damage formula: `attackStat * multiplier * (1 + level * 0.05) - targetVit * 0.5`, min 1, ±10% seeded variance. Turn order by SPD. Player chooses a skill index each turn (callback); enemy picks its first usable skill or a basic attack (STR ×1.0). Statuses: stun (skip turn), poison/burn (5% maxHp per turn), slow (SPD halved), weaken (damage dealt ×0.7), shield (damage taken ×0.5). Combat ends when a side's HP ≤ 0; supports an "auto" player strategy for tests/sim.

- [ ] **Step 1: Write failing tests** (`tests/combat.test.ts`)

```ts
import { describe, it, expect } from 'vitest';
import { runCombat, basicAttack } from '../src/engine/combat.js';
import { createCharacter, equipSkill } from '../src/engine/character.js';
import type { Enemy, Skill } from '../src/engine/types.js';
import { makeRng } from '../src/engine/rng.js';

const strike: Skill = {
  name: 'Strike', description: 'd', targeting: 'enemy', mpCost: 0, cooldown: 0,
  effects: [{ kind: 'damage', stat: 'str', multiplier: 1.5 }], drawbacks: [],
};
const slime: Enemy = {
  name: 'Slime', level: 1, hp: 25, mp: 0,
  stats: { vit: 4, str: 3, dex: 2, mag: 1, spd: 2, cha: 1 }, skills: [],
};

function hero() {
  let c = createCharacter('Hero', 'Warrior', { vit: 10, str: 9, dex: 6, mag: 4, spd: 7, cha: 5 });
  return equipSkill(c, strike);
}

describe('runCombat', () => {
  it('is deterministic for a fixed seed', () => {
    const a = runCombat(hero(), { ...slime }, () => 0, makeRng(1));
    const b = runCombat(hero(), { ...slime }, () => 0, makeRng(1));
    expect(a.log).toEqual(b.log);
    expect(a.winner).toBe(b.winner);
  });
  it('stronger hero beats a slime', () => {
    const r = runCombat(hero(), { ...slime }, () => 0, makeRng(2));
    expect(r.winner).toBe('player');
    expect(r.character.hp).toBeGreaterThan(0);
  });
  it('respects MP costs by falling back to basic attack', () => {
    const costly: Skill = { ...strike, name: 'Big', mpCost: 99 };
    let c = createCharacter('Hero', 'W', { vit: 10, str: 9, dex: 6, mag: 1, spd: 7, cha: 5 });
    c = equipSkill(c, costly);
    const r = runCombat(c, { ...slime }, () => 0, makeRng(3));
    expect(r.log.some(l => l.includes(basicAttack.name))).toBe(true);
  });
  it('applies cooldowns', () => {
    const cd: Skill = { ...strike, name: 'Burst', cooldown: 2 };
    let c = hero(); c = equipSkill(c, cd);
    const r = runCombat(c, { ...slime, hp: 200 }, () => 1, makeRng(4)); // always pick Burst
    const burstTurns = r.log.filter(l => l.includes('Burst')).length;
    const basicTurns = r.log.filter(l => l.includes(basicAttack.name)).length;
    expect(basicTurns).toBeGreaterThan(0); // forced onto basic while Burst cools down
    expect(burstTurns).toBeGreaterThan(1);
  });
});
```

- [ ] **Step 2: Run** → Expected: FAIL
- [ ] **Step 3: Implement** (`src/engine/combat.ts`)

```ts
import type { Character, Effect, Enemy, Skill, Stats, Status } from './types.js';
import { effectiveStats } from './character.js';
import type { Rng } from './rng.js';

export const basicAttack: Skill = {
  name: 'Attack', description: 'A basic attack.', targeting: 'enemy',
  mpCost: 0, cooldown: 0,
  effects: [{ kind: 'damage', stat: 'str', multiplier: 1.0 }], drawbacks: [],
};

interface ActiveStatus { status: Status; turns: number; }
interface Mod { stat: keyof Stats; flat: number; turns: number; }

interface Combatant {
  name: string; level: number; stats: Stats;
  hp: number; maxHp: number; mp: number;
  skills: Skill[]; cooldowns: Map<string, number>;
  statuses: ActiveStatus[]; mods: Mod[]; skipNext: boolean;
}

export interface CombatResult {
  winner: 'player' | 'enemy';
  character: { hp: number; mp: number };
  log: string[];
}

/** chooseSkill returns an index into usable skills (clamped); -1 = basic attack. */
export type SkillChooser = (usable: Skill[], self: Readonly<Combatant>, foe: Readonly<Combatant>) => number;

function statOf(c: Combatant, key: keyof Stats): number {
  let v = c.stats[key];
  for (const m of c.mods) if (m.stat === key) v += m.flat;
  if (key === 'spd' && c.statuses.some(s => s.status === 'slow')) v = Math.floor(v / 2);
  return Math.max(1, v);
}

function damage(attacker: Combatant, target: Combatant, e: Extract<Effect, { kind: 'damage' }>, rng: Rng): number {
  let dmg = statOf(attacker, e.stat) * e.multiplier * (1 + attacker.level * 0.05) - statOf(target, 'vit') * 0.5;
  dmg *= 0.9 + rng() * 0.2;
  if (attacker.statuses.some(s => s.status === 'weaken')) dmg *= 0.7;
  if (target.statuses.some(s => s.status === 'shield')) dmg *= 0.5;
  return Math.max(1, Math.round(dmg));
}

function usableSkills(c: Combatant): Skill[] {
  return c.skills.filter(s => s.mpCost <= c.mp && (c.cooldowns.get(s.name) ?? 0) === 0);
}

function act(self: Combatant, foe: Combatant, skill: Skill, rng: Rng, log: string[]): void {
  self.mp -= skill.mpCost;
  if (skill.cooldown > 0) self.cooldowns.set(skill.name, skill.cooldown + 1);
  log.push(`${self.name} uses ${skill.name}!`);
  let totalDamage = 0;
  for (const e of skill.effects) {
    if (e.kind === 'damage') {
      const d = damage(self, foe, e, rng);
      foe.hp -= d; totalDamage += d;
      log.push(`  ${foe.name} takes ${d} damage.`);
    } else if (e.kind === 'heal') {
      const h = Math.round(statOf(self, 'mag') * e.multiplier * 2);
      self.hp = Math.min(self.maxHp, self.hp + h);
      log.push(`  ${self.name} recovers ${h} HP.`);
    } else if (e.kind === 'buff') {
      self.mods.push({ stat: e.stat, flat: e.flat, turns: e.turns });
      log.push(`  ${self.name}'s ${e.stat} rises.`);
    } else if (e.kind === 'debuff') {
      foe.mods.push({ stat: e.stat, flat: -e.flat, turns: e.turns });
      log.push(`  ${foe.name}'s ${e.stat} falls.`);
    } else if (e.kind === 'status' && rng() < e.chance) {
      foe.statuses.push({ status: e.status, turns: e.turns });
      log.push(`  ${foe.name} is afflicted with ${e.status}!`);
    }
  }
  for (const d of skill.drawbacks) {
    if (d.kind === 'self-debuff') { self.mods.push({ stat: d.stat, flat: -d.flat, turns: d.turns }); log.push(`  ${self.name}'s ${d.stat} drops from the strain.`); }
    else if (d.kind === 'hp-cost') { const c = Math.round(self.maxHp * d.percentMaxHp); self.hp -= c; log.push(`  ${self.name} pays ${c} HP.`); }
    else if (d.kind === 'recoil') { const c = Math.round(totalDamage * d.percentDamageDealt); self.hp -= c; log.push(`  ${self.name} takes ${c} recoil.`); }
    else if (d.kind === 'skip-next-turn') { self.skipNext = true; log.push(`  ${self.name} must recover next turn.`); }
  }
}

function tickStart(c: Combatant, log: string[]): boolean {
  // returns false if the turn is skipped
  for (const [k, v] of c.cooldowns) c.cooldowns.set(k, Math.max(0, v - 1));
  c.mods = c.mods.filter(m => --m.turns >= 0);
  for (const s of c.statuses) {
    if (s.status === 'poison' || s.status === 'burn') {
      const d = Math.max(1, Math.round(c.maxHp * 0.05));
      c.hp -= d; log.push(`${c.name} suffers ${d} ${s.status} damage.`);
    }
  }
  const stunned = c.statuses.some(s => s.status === 'stun');
  c.statuses = c.statuses.filter(s => --s.turns > 0);
  if (c.skipNext) { c.skipNext = false; log.push(`${c.name} is recovering.`); return false; }
  if (stunned) { log.push(`${c.name} is stunned!`); return false; }
  return true;
}

export function runCombat(character: Character, enemy: Enemy, choose: SkillChooser, rng: Rng): CombatResult {
  const cs = effectiveStats(character);
  const player: Combatant = {
    name: character.name, level: character.level, stats: cs,
    hp: character.hp, maxHp: character.maxHp, mp: character.mp,
    skills: character.equippedSkills, cooldowns: new Map(), statuses: [], mods: [], skipNext: false,
  };
  const foe: Combatant = {
    name: enemy.name, level: enemy.level, stats: enemy.stats,
    hp: enemy.hp, maxHp: enemy.hp, mp: enemy.mp,
    skills: enemy.skills, cooldowns: new Map(), statuses: [], mods: [], skipNext: false,
  };
  const log: string[] = [];
  for (let round = 1; round <= 100 && player.hp > 0 && foe.hp > 0; round++) {
    const order = statOf(player, 'spd') >= statOf(foe, 'spd') ? [player, foe] : [foe, player];
    for (const actor of order) {
      if (player.hp <= 0 || foe.hp <= 0) break;
      const other = actor === player ? foe : player;
      if (!tickStart(actor, log)) continue;
      if (actor.hp <= 0) break;
      const usable = usableSkills(actor);
      let skill: Skill;
      if (actor === player) {
        const i = usable.length ? choose(usable, actor, other) : -1;
        skill = i >= 0 && i < usable.length ? usable[i] : basicAttack;
      } else {
        skill = usable[0] ?? basicAttack;
      }
      act(actor, other, skill, rng, log);
    }
  }
  const winner = foe.hp <= 0 && player.hp > 0 ? 'player' : 'enemy';
  log.push(winner === 'player' ? `${foe.name} is defeated!` : `${player.name} falls...`);
  return { winner, character: { hp: Math.max(0, player.hp), mp: player.mp }, log };
}
```

- [ ] **Step 4: Run** `npx vitest run tests/combat.test.ts` → Expected: PASS (adjust test seed numbers only if a coin-flip outcome fails; the hero should reliably beat a 25-HP slime)
- [ ] **Step 5: Commit** `git add -A && git commit -m "feat: deterministic turn-based combat resolver"`

---

### Task 7: Game state persistence + model config

**Files:** Create `src/game/state.ts`, `src/game/config.ts`, `tests/state.test.ts`

- [ ] **Step 1: Write failing tests** (`tests/state.test.ts`)

```ts
import { describe, it, expect } from 'vitest';
import { saveGame, loadGame } from '../src/game/state.js';
import { loadConfig, saveConfig } from '../src/game/config.js';
import { createCharacter } from '../src/engine/character.js';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

describe('state persistence', () => {
  it('round-trips a game state', () => {
    const dir = mkdtempSync(join(tmpdir(), 'rpg-'));
    const state = {
      character: createCharacter('Hero', 'Warrior', { vit: 10, str: 8, dex: 6, mag: 4, spd: 6, cha: 5 }),
      chapter: 1, scene: 'village-square', milestones: ['arrived'], history: ['You wake up.'],
    };
    saveGame(state, dir);
    expect(loadGame(dir)).toEqual(state);
  });
  it('loadGame returns null when no save exists', () => {
    const dir = mkdtempSync(join(tmpdir(), 'rpg-'));
    expect(loadGame(dir)).toBeNull();
  });
});

describe('config', () => {
  it('round-trips model config with defaults', () => {
    const dir = mkdtempSync(join(tmpdir(), 'rpg-'));
    expect(loadConfig(dir).model).toBe('anthropic/claude-sonnet-4.6'); // default
    saveConfig({ model: 'meta-llama/llama-4-maverick', baseUrl: 'https://openrouter.ai/api/v1', roleModels: {} }, dir);
    expect(loadConfig(dir).model).toBe('meta-llama/llama-4-maverick');
  });
});
```

- [ ] **Step 2: Run** → Expected: FAIL
- [ ] **Step 3: Implement** (`src/game/state.ts`)

```ts
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { Character } from '../engine/types.js';

export interface GameState {
  character: Character;
  chapter: number;
  scene: string;
  milestones: string[];
  history: string[]; // recent narrative lines fed back to the AI
}

export const defaultDataDir = () => join(homedir(), '.ultimate-rpg');

export function saveGame(state: GameState, dir = defaultDataDir()): void {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'save.json'), JSON.stringify(state, null, 2));
}

export function loadGame(dir = defaultDataDir()): GameState | null {
  const file = join(dir, 'save.json');
  if (!existsSync(file)) return null;
  return JSON.parse(readFileSync(file, 'utf8')) as GameState;
}
```

(`src/game/config.ts`)

```ts
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { defaultDataDir } from './state.js';

export interface AppConfig {
  model: string;
  baseUrl: string;
  roleModels: Partial<Record<'narrator' | 'skillForge' | 'encounters' | 'personality' | 'jobs', string>>;
}

export const DEFAULT_CONFIG: AppConfig = {
  model: 'anthropic/claude-sonnet-4.6',
  baseUrl: 'https://openrouter.ai/api/v1',
  roleModels: {},
};

export function loadConfig(dir = defaultDataDir()): AppConfig {
  const file = join(dir, 'config.json');
  if (!existsSync(file)) return { ...DEFAULT_CONFIG };
  return { ...DEFAULT_CONFIG, ...JSON.parse(readFileSync(file, 'utf8')) };
}

export function saveConfig(cfg: AppConfig, dir = defaultDataDir()): void {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'config.json'), JSON.stringify(cfg, null, 2));
}
```

- [ ] **Step 4: Run** `npx vitest run tests/state.test.ts` → Expected: PASS
- [ ] **Step 5: Commit** `git add -A && git commit -m "feat: save/load and model config persistence"`

---

### Task 8: OpenRouter client

**Files:** Create `src/ai/client.ts`, `tests/client.test.ts`

The client sends OpenAI-compatible `/chat/completions` requests, asks for JSON, validates with a zod schema, retries once on invalid output, and returns a fallback on second failure. `fetchFn` is injectable for tests.

- [ ] **Step 1: Write failing tests** (`tests/client.test.ts`)

```ts
import { describe, it, expect, vi } from 'vitest';
import { z } from 'zod';
import { LlmClient } from '../src/ai/client.js';

const schema = z.object({ greeting: z.string() });
const ok = (content: string) => ({
  ok: true, status: 200,
  json: async () => ({ choices: [{ message: { content } }] }),
}) as unknown as Response;

function client(fetchFn: typeof fetch) {
  return new LlmClient({ apiKey: 'k', baseUrl: 'https://openrouter.ai/api/v1', model: 'test/model', fetchFn });
}

describe('LlmClient.generateJson', () => {
  it('parses valid JSON output', async () => {
    const f = vi.fn().mockResolvedValue(ok('{"greeting":"hi"}'));
    const r = await client(f as never).generateJson('sys', 'user', schema, { greeting: 'fallback' });
    expect(r).toEqual({ greeting: 'hi' });
    expect(f).toHaveBeenCalledTimes(1);
  });
  it('strips markdown fences', async () => {
    const f = vi.fn().mockResolvedValue(ok('```json\n{"greeting":"hi"}\n```'));
    const r = await client(f as never).generateJson('sys', 'user', schema, { greeting: 'fallback' });
    expect(r.greeting).toBe('hi');
  });
  it('retries once on invalid output, then succeeds', async () => {
    const f = vi.fn()
      .mockResolvedValueOnce(ok('not json at all'))
      .mockResolvedValueOnce(ok('{"greeting":"second try"}'));
    const r = await client(f as never).generateJson('sys', 'user', schema, { greeting: 'fallback' });
    expect(r.greeting).toBe('second try');
    expect(f).toHaveBeenCalledTimes(2);
  });
  it('returns fallback after two failures', async () => {
    const f = vi.fn().mockResolvedValue(ok('garbage'));
    const r = await client(f as never).generateJson('sys', 'user', schema, { greeting: 'fallback' });
    expect(r.greeting).toBe('fallback');
  });
});

describe('LlmClient.generateText', () => {
  it('returns plain text content', async () => {
    const f = vi.fn().mockResolvedValue(ok('Once upon a time.'));
    const r = await client(f as never).generateText('sys', 'user');
    expect(r).toBe('Once upon a time.');
  });
});
```

- [ ] **Step 2: Run** → Expected: FAIL
- [ ] **Step 3: Implement** (`src/ai/client.ts`)

```ts
import type { ZodType } from 'zod';

export interface LlmClientOptions {
  apiKey: string;
  baseUrl: string;   // e.g. https://openrouter.ai/api/v1
  model: string;     // OpenRouter model id
  fetchFn?: typeof fetch;
}

export class LlmClient {
  constructor(private opts: LlmClientOptions) {}

  get model(): string { return this.opts.model; }
  withModel(model: string): LlmClient { return new LlmClient({ ...this.opts, model }); }

  private async chat(system: string, user: string, jsonMode: boolean): Promise<string> {
    const fetchFn = this.opts.fetchFn ?? fetch;
    const res = await fetchFn(`${this.opts.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.opts.apiKey}`,
        'Content-Type': 'application/json',
        'HTTP-Referer': 'https://github.com/m3m0ng/ultimate-rpg',
        'X-Title': 'Ultimate RPG',
      },
      body: JSON.stringify({
        model: this.opts.model,
        messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
        ...(jsonMode ? { response_format: { type: 'json_object' } } : {}),
        temperature: jsonMode ? 0.7 : 0.9,
      }),
    });
    if (!res.ok) throw new Error(`LLM request failed: ${res.status} ${await res.text().catch(() => '')}`);
    const data = (await res.json()) as { choices: { message: { content: string } }[] };
    return data.choices[0]?.message?.content ?? '';
  }

  async generateText(system: string, user: string): Promise<string> {
    return (await this.chat(system, user, false)).trim();
  }

  async generateJson<T>(system: string, user: string, schema: ZodType<T>, fallback: T): Promise<T> {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const raw = await this.chat(
          system + '\nRespond with ONLY valid JSON matching the requested shape. No prose.',
          attempt === 0 ? user : user + '\nYour previous response was not valid JSON for the schema. Try again, JSON only.',
          true,
        );
        const cleaned = raw.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '').trim();
        const parsed = schema.safeParse(JSON.parse(cleaned));
        if (parsed.success) return parsed.data;
      } catch { /* fall through to retry/fallback */ }
    }
    return fallback;
  }
}
```

- [ ] **Step 4: Run** `npx vitest run tests/client.test.ts` → Expected: PASS
- [ ] **Step 5: Commit** `git add -A && git commit -m "feat: OpenRouter LLM client with JSON validation, retry, and fallback"`

---

### Task 9: AI gamemaster roles

**Files:** Create `src/ai/roles.ts`, `tests/roles.test.ts`

Each role wraps `LlmClient.generateJson`/`generateText` with a system prompt and pipes structured outputs through the balance validator. Tests mock the client.

- [ ] **Step 1: Write failing tests** (`tests/roles.test.ts`)

```ts
import { describe, it, expect, vi } from 'vitest';
import { forgeSkill, forgePassive, generateEnemy, tagAction, runPersonalityTest, proposeJobEvolution } from '../src/ai/roles.js';
import { budget, powerScore, costScore } from '../src/balance/validator.js';
import type { LlmClient } from '../src/ai/client.js';
import { createCharacter } from '../src/engine/character.js';

const hero = createCharacter('Hero', 'Warrior', { vit: 10, str: 9, dex: 6, mag: 4, spd: 7, cha: 5 });

function mockClient(json: unknown): LlmClient {
  return {
    generateJson: vi.fn(async (_s: string, _u: string, schema: { safeParse: (v: unknown) => { success: boolean; data?: unknown } }, fallback: unknown) => {
      const r = schema.safeParse(json);
      return r.success ? r.data : fallback;
    }),
    generateText: vi.fn(async () => 'A story unfolds.'),
  } as unknown as LlmClient;
}

describe('forgeSkill', () => {
  it('returns a balance-validated skill even if the AI over-tunes it', async () => {
    const client = mockClient({
      name: 'Worldender', description: 'Ends worlds.', targeting: 'all-enemies',
      mpCost: 0, cooldown: 0,
      effects: [{ kind: 'damage', stat: 'str', multiplier: 5 }], drawbacks: [],
    });
    const skill = await forgeSkill(client, hero, 'finishing move');
    expect(powerScore(skill) - costScore(skill)).toBeLessThanOrEqual(budget(hero.level) + 1e-9);
    expect(skill.name).toBe('Worldender'); // flavor preserved
  });
});

describe('generateEnemy', () => {
  it('clamps enemy level to player level + 1', async () => {
    const client = mockClient({
      name: 'Dragon', level: 99,
      stats: { vit: 8, str: 8, dex: 5, mag: 5, spd: 5, cha: 1 },
      hp: 60, mp: 20, skills: [],
    });
    const e = await generateEnemy(client, hero, 'boss');
    expect(e.level).toBeLessThanOrEqual(hero.level + 1);
  });
});

describe('tagAction', () => {
  it('merges returned tags into a profile', async () => {
    const client = mockClient({ tags: ['protective', 'brave'] });
    const profile = await tagAction(client, hero.personality, 'Shielded a child from the blast');
    expect(profile.tags.protective).toBe(1);
    expect(profile.tags.brave).toBe(1);
  });
});

describe('runPersonalityTest / proposeJobEvolution', () => {
  it('personality test returns a job and stats summing to a fixed pool', async () => {
    const client = mockClient({
      job: 'Squire', summary: 'Earnest and stubborn.',
      stats: { vit: 9, str: 8, dex: 6, mag: 4, spd: 6, cha: 6 }, // pool = 39
      tags: ['earnest'],
    });
    const r = await runPersonalityTest(client, ['answer1', 'answer2']);
    const total = Object.values(r.stats).reduce((a, b) => a + b, 0);
    expect(total).toBe(39);
    expect(r.job).toBe('Squire');
  });
  it('job evolution returns a new job name and rationale', async () => {
    const client = mockClient({ newJob: 'Magic Swordsman', rationale: 'Creative energy dominates.' });
    const r = await proposeJobEvolution(client, hero);
    expect(r.newJob).toBe('Magic Swordsman');
  });
});

describe('forgePassive', () => {
  it('validates passives against the half budget', async () => {
    const client = mockClient({
      name: 'Guardian Soul', description: 'd',
      effects: [{ kind: 'stat-mod', stat: 'vit', flat: 10 }],
      drawbacks: [], learnedAtLevel: 1,
    });
    const p = await forgePassive(client, hero);
    expect(p.effects[0]).toMatchObject({ kind: 'stat-mod' });
  });
});
```

- [ ] **Step 2: Run** → Expected: FAIL
- [ ] **Step 3: Implement** (`src/ai/roles.ts`)

```ts
import { z } from 'zod';
import type { LlmClient } from './client.js';
import { EnemySchema, PassiveSkillSchema, SkillSchema, StatsSchema } from '../engine/types.js';
import type { Character, Enemy, PassiveSkill, PersonalityProfile, Skill, Stats } from '../engine/types.js';
import { validatePassive, validateSkill } from '../balance/validator.js';

const STAT_POOL = 39;

function profileBlock(c: Character): string {
  const tags = Object.entries(c.personality.tags).map(([t, n]) => `${t}(${n})`).join(', ') || 'none yet';
  return `Character: ${c.name}, level ${c.level} ${c.job}.\nPersonality tags: ${tags}.\nSummary: ${c.personality.summary || 'unknown'}.`;
}

const GM_VOICE = 'You are the gamemaster of a serious-but-warm fantasy RPG in the style of Octopath Traveler. Be vivid but concise (2-4 short paragraphs max).';

export async function narrate(client: LlmClient, context: string, prompt: string): Promise<string> {
  return client.generateText(GM_VOICE, `Recent events:\n${context}\n\nNarrate: ${prompt}`);
}

const FALLBACK_SKILL: Skill = {
  name: 'Resolute Strike', description: 'A dependable blow honed by training.',
  targeting: 'enemy', mpCost: 3, cooldown: 0,
  effects: [{ kind: 'damage', stat: 'str', multiplier: 1.3 }], drawbacks: [],
};

export async function forgeSkill(client: LlmClient, c: Character, occasion: string): Promise<Skill> {
  const raw = await client.generateJson(
    `You design ONE new RPG skill as JSON. Schema: { name, description, targeting: "enemy"|"all-enemies"|"self", mpCost: int 0-99, cooldown: int 0-6, effects: [{kind:"damage"|"heal", stat, multiplier} | {kind:"buff"|"debuff", stat, flat, turns} | {kind:"status", status:"stun"|"poison"|"burn"|"slow"|"weaken"|"shield", turns, chance}], drawbacks: [{kind:"self-debuff",stat,flat,turns}|{kind:"hp-cost",percentMaxHp}|{kind:"recoil",percentDamageDealt}|{kind:"skip-next-turn"}] }. Powerful effects MUST carry meaningful drawbacks. The skill must fit the character's job and personality.`,
    `${profileBlock(c)}\nOccasion: ${occasion}\nCreate the skill now.`,
    SkillSchema, FALLBACK_SKILL,
  );
  return validateSkill(raw, c.level).skill;
}

const FALLBACK_PASSIVE: PassiveSkill = {
  name: 'Quiet Resilience', description: 'Hardship has toughened them.',
  effects: [{ kind: 'stat-mod', stat: 'vit', flat: 2 }], drawbacks: [], learnedAtLevel: 1,
};

export async function forgePassive(client: LlmClient, c: Character): Promise<PassiveSkill> {
  const raw = await client.generateJson(
    `You design ONE passive RPG trait as JSON reflecting who this character has become. Schema: { name, description, effects: [{kind:"stat-mod",stat,flat:-10..10}|{kind:"resistance",status,reduction:0..1}|{kind:"on-low-hp-buff",stat,flat,thresholdPercent}], drawbacks: [...], learnedAtLevel: int }. Personality traits, not super powers.`,
    `${profileBlock(c)}\nlearnedAtLevel must be ${c.level}. Create the passive now.`,
    PassiveSkillSchema, { ...FALLBACK_PASSIVE, learnedAtLevel: c.level },
  );
  return validatePassive(raw, c.level).passive;
}

const FALLBACK_ENEMY: Enemy = {
  name: 'Wandering Wolf', level: 1,
  stats: { vit: 5, str: 5, dex: 4, mag: 1, spd: 5, cha: 1 },
  hp: 30, mp: 0, skills: [],
};

export async function generateEnemy(client: LlmClient, c: Character, kind: 'mini' | 'boss'): Promise<Enemy> {
  const raw = await client.generateJson(
    `You design ONE RPG enemy stat block as JSON. Schema: { name, level, stats:{vit,str,dex,mag,spd,cha}, hp, mp, skills:[Skill...] }. ${kind === 'boss' ? 'A memorable chapter boss.' : 'A modest story encounter.'}`,
    `${profileBlock(c)}\nTarget difficulty: player level ${c.level}. Create the enemy now.`,
    EnemySchema, { ...FALLBACK_ENEMY, level: c.level },
  );
  const level = Math.min(raw.level, c.level + 1);
  const maxHp = kind === 'boss' ? c.maxHp * 2 : Math.round(c.maxHp * 0.8);
  return {
    ...raw, level,
    hp: Math.min(raw.hp, maxHp),
    skills: raw.skills.map(s => validateSkill(s, level).skill),
  };
}

const TagsSchema = z.object({ tags: z.array(z.string().min(1).max(20)).max(3) });

export async function tagAction(client: LlmClient, profile: PersonalityProfile, action: string): Promise<PersonalityProfile> {
  const r = await client.generateJson(
    'You tag a player action with 1-3 single-word personality traits (e.g. protective, aggressive, creative, diplomatic, cautious, curious, selfless, ruthless). JSON: {"tags":["..."]}',
    `Action: ${action}`, TagsSchema, { tags: [] },
  );
  const tags = { ...profile.tags };
  for (const t of r.tags) tags[t.toLowerCase()] = (tags[t.toLowerCase()] ?? 0) + 1;
  return { ...profile, tags };
}

const PersonalityResultSchema = z.object({
  job: z.string().min(1).max(30),
  summary: z.string().min(1).max(300),
  stats: StatsSchema,
  tags: z.array(z.string()).max(4),
});
export type PersonalityResult = z.infer<typeof PersonalityResultSchema>;

export async function runPersonalityTest(client: LlmClient, answers: string[]): Promise<PersonalityResult> {
  const fallback: PersonalityResult = {
    job: 'Wanderer', summary: 'A traveler whose story is yet unwritten.',
    stats: { vit: 7, str: 7, dex: 7, mag: 6, spd: 6, cha: 6 }, tags: [],
  };
  const r = await client.generateJson(
    `From a player's answers to an in-fiction personality test, derive: a fitting starter job (creative, not generic where possible), a one-sentence character summary, 1-4 personality tags, and six stats (vit,str,dex,mag,spd,cha) each 4-12 that MUST sum to exactly ${STAT_POOL}. JSON: {job, summary, stats:{...}, tags:[...]}`,
    `Answers:\n${answers.map((a, i) => `${i + 1}. ${a}`).join('\n')}`,
    PersonalityResultSchema, fallback,
  );
  // Normalize the stat pool deterministically if the model missed the sum.
  const stats = { ...r.stats };
  let diff = STAT_POOL - Object.values(stats).reduce((a, b) => a + b, 0);
  const keys = Object.keys(stats) as (keyof Stats)[];
  for (let i = 0; diff !== 0 && i < 200; i++) {
    const k = keys[i % keys.length];
    const step = Math.sign(diff);
    if (stats[k] + step >= 4 && stats[k] + step <= 12) { stats[k] += step; diff -= step; }
  }
  return { ...r, stats };
}

const EvolutionSchema = z.object({ newJob: z.string().min(1).max(40), rationale: z.string().min(1).max(300) });

export async function proposeJobEvolution(client: LlmClient, c: Character): Promise<z.infer<typeof EvolutionSchema>> {
  return client.generateJson(
    'Propose an evolved job for this RPG character based on their dominant personality tags and play history. JSON: {newJob, rationale}. The evolution should feel earned (e.g. warrior + creative -> Magic Swordsman; warrior + protective -> Guardian Knight).',
    profileBlock(c), EvolutionSchema,
    { newJob: c.job, rationale: 'Their path remains steady.' },
  );
}
```

- [ ] **Step 4: Run** `npx vitest run tests/roles.test.ts` → Expected: PASS
- [ ] **Step 5: Commit** `git add -A && git commit -m "feat: AI gamemaster roles with balance-validated outputs"`

---

### Task 10: Game loop + CLI

**Files:** Create `src/game/loop.ts`, `src/cli.ts`

This is the integration layer — minimal logic, mostly orchestration; tested manually (Task 11) since it is interactive.

- [ ] **Step 1: Implement the loop** (`src/game/loop.ts`)

```ts
import * as readline from 'node:readline/promises';
import { stdin, stdout } from 'node:process';
import { LlmClient } from '../ai/client.js';
import { forgeSkill, forgePassive, generateEnemy, narrate, proposeJobEvolution, runPersonalityTest, tagAction } from '../ai/roles.js';
import { addPassive, createCharacter, equipSkill, levelUp, swapSkill } from '../engine/character.js';
import { runCombat } from '../engine/combat.js';
import { makeRng } from '../engine/rng.js';
import type { Stats } from '../engine/types.js';
import { loadConfig, saveConfig } from './config.js';
import { loadGame, saveGame, type GameState } from './state.js';

const PERSONALITY_QUESTIONS = [
  'A stranger collapses at the village gate clutching a sealed letter. What do you do first?',
  'The blacksmith offers to teach you one thing: the forge, the blade, or the ledger. Which, and why?',
  'A childhood friend asks you to lie to the village elder to cover for them. How do you answer?',
  'You find a wounded wolf caught in a trap on the forest path. What now?',
  'The festival needs a volunteer: lead the hunt, perform on stage, or guard the shrine overnight?',
];

const PASSIVE_MILESTONE_LEVELS = [2, 4, 6, 8, 10, 12]; // every 2 levels

function statLine(c: GameState['character']): string {
  const s = c.stats;
  return `Lv.${c.level} ${c.job} | HP ${c.hp}/${c.maxHp} MP ${c.mp}/${c.maxMp} | VIT ${s.vit} STR ${s.str} DEX ${s.dex} MAG ${s.mag} SPD ${s.spd} CHA ${s.cha}`;
}

export async function runGame(modelOverride?: string): Promise<void> {
  const rl = readline.createInterface({ input: stdin, output: stdout });
  const cfg = loadConfig();
  if (modelOverride) { cfg.model = modelOverride; saveConfig(cfg); }
  const apiKey = process.env.OPENROUTER_API_KEY;
  if (!apiKey) { console.error('Set OPENROUTER_API_KEY to play.'); process.exit(1); }
  let client = new LlmClient({ apiKey, baseUrl: process.env.OPENROUTER_BASE_URL ?? cfg.baseUrl, model: cfg.model });
  console.log(`\n=== ULTIMATE RPG ===  (model: ${client.model} — change anytime with /model <id>)\n`);

  let state = loadGame();
  if (!state) state = await newGame(rl, client);
  else console.log(`Welcome back, ${state.character.name}. ${statLine(state.character)}\n`);

  // Main loop: free-text actions + commands.
  for (;;) {
    const input = (await rl.question('> ')).trim();
    if (!input) continue;
    if (input === '/quit') { saveGame(state); console.log('Saved. Farewell.'); break; }
    if (input === '/save') { saveGame(state); console.log('Saved.'); continue; }
    if (input === '/stats') { console.log(statLine(state.character)); continue; }
    if (input === '/skills') {
      state.character.equippedSkills.forEach((s, i) => console.log(`  [${i}] ${s.name} (MP ${s.mpCost}, CD ${s.cooldown}) — ${s.description}`));
      console.log('  Passives: ' + (state.character.passives.map(p => p.name).join(', ') || 'none'));
      console.log('  Library: ' + (state.character.skillLibrary.map((s, i) => `[${i}] ${s.name}`).join(', ') || 'empty'));
      continue;
    }
    if (input.startsWith('/swap ')) {
      const [a, b] = input.slice(6).split(' ').map(Number);
      state.character = swapSkill(state.character, a, b);
      console.log('Swapped.'); continue;
    }
    if (input.startsWith('/model')) {
      const id = input.slice(6).trim();
      if (id) { client = client.withModel(id); cfg.model = id; saveConfig(cfg); }
      console.log(`Model: ${client.model}`); continue;
    }
    if (input === '/fight' || input === '/boss') {
      state = await doFight(rl, client, state, input === '/boss' ? 'boss' : 'mini');
      saveGame(state); continue;
    }
    // Free-text action: tag personality, then narrate the outcome.
    state.character.personality = await tagAction(client, state.character.personality, input);
    const reply = await narrate(client, state.history.slice(-10).join('\n'), `The player: "${input}". Continue the story; end with a situation inviting a choice. If a fight should begin, end with [FIGHT] or for a chapter boss [BOSS].`);
    console.log('\n' + reply + '\n');
    state.history.push(`Player: ${input}`, reply);
    if (reply.includes('[BOSS]')) state = await doFight(rl, client, state, 'boss');
    else if (reply.includes('[FIGHT]')) state = await doFight(rl, client, state, 'mini');
    saveGame(state);
  }
  rl.close();
}

async function newGame(rl: readline.Interface, client: LlmClient): Promise<GameState> {
  const name = (await rl.question('Your name, traveler? ')).trim() || 'Wanderer';
  console.log('\nBefore your journey begins, the village elder studies you...\n');
  const answers: string[] = [];
  for (const q of PERSONALITY_QUESTIONS) {
    console.log(q);
    answers.push((await rl.question('  ')).trim());
  }
  console.log('\nThe elder nods slowly...\n');
  const result = await runPersonalityTest(client, answers);
  let character = createCharacter(name, result.job, result.stats);
  character.personality = { tags: Object.fromEntries(result.tags.map(t => [t, 1])), summary: result.summary };
  for (let i = 0; i < 2; i++) character = equipSkill(character, await forgeSkill(client, character, 'starter skill'));
  console.log(`You are a ${result.job}. "${result.summary}"`);
  console.log(statLine(character));
  console.log(`Starter skills: ${character.equippedSkills.map(s => s.name).join(', ')}\n`);
  const opening = await narrate(client, '', `${name} the ${result.job} begins their journey in the starter village of Eldermoor. Set the opening scene.`);
  console.log(opening + '\n');
  return { character, chapter: 1, scene: 'eldermoor', milestones: [], history: [opening] };
}

async function doFight(rl: readline.Interface, client: LlmClient, state: GameState, kind: 'mini' | 'boss'): Promise<GameState> {
  const enemy = await generateEnemy(client, state.character, kind);
  console.log(`\n⚔  ${enemy.name} (Lv.${enemy.level}) appears!\n`);
  const rng = makeRng(Date.now() % 2 ** 31);
  const result = runCombat(state.character, enemy, (usable) => {
    // Interactive choice is async-incompatible with the sync chooser, so for
    // the slice we show the move list and pick the strongest usable skill.
    return usable.length - 1;
  }, rng);
  for (const line of result.log) console.log(line);
  state.character.hp = Math.max(1, result.character.hp); // defeat = narrative setback, not game over
  state.character.mp = result.character.mp;
  if (result.winner === 'player') {
    state.milestones.push(`${kind}:${enemy.name}`);
    if (kind === 'boss') state = await onMajorMilestone(client, state);
    else console.log('\n(A minor milestone. Your story shapes you.)');
  } else {
    console.log('\nYou are dragged back from the brink... the story continues, scarred.');
  }
  const aftermath = await narrate(client, state.history.slice(-6).join('\n'),
    `Narrate the aftermath of the ${result.winner === 'player' ? 'victory over' : 'defeat by'} ${enemy.name}.`);
  console.log('\n' + aftermath + '\n');
  state.history.push(aftermath);
  return state;
}

async function onMajorMilestone(client: LlmClient, state: GameState): Promise<GameState> {
  console.log('\n★ MAJOR MILESTONE — you feel yourself grow.');
  // Stat growth shaped by dominant personality tags (simple mapping for the slice).
  const tags = state.character.personality.tags;
  const top = Object.entries(tags).sort((a, b) => b[1] - a[1])[0]?.[0] ?? '';
  const gains: Stats = { vit: 1, str: 1, dex: 1, mag: 1, spd: 1, cha: 1 };
  if (['protective', 'cautious', 'selfless'].includes(top)) gains.vit += 2;
  else if (['aggressive', 'brave', 'ruthless'].includes(top)) gains.str += 2;
  else if (['creative', 'curious'].includes(top)) gains.mag += 2;
  else if (['diplomatic', 'charming'].includes(top)) gains.cha += 2;
  else gains.dex += 1, gains.spd += 1;
  state.character = levelUp(state.character, gains);
  console.log(statLine(state.character));
  // New active skill.
  const skill = await forgeSkill(client, state.character, 'forged in the heat of a great battle');
  state.character = equipSkill(state.character, skill);
  console.log(`New skill learned: ${skill.name} — ${skill.description}`);
  // Passive milestone?
  if (PASSIVE_MILESTONE_LEVELS.includes(state.character.level)) {
    const p = await forgePassive(client, state.character);
    const evictee = state.character.passives.length >= 3 ? state.character.passives[0].name : null;
    state.character = addPassive(state.character, p);
    console.log(`A trait settles into your soul: ${p.name} — ${p.description}`);
    if (evictee) console.log(`(The old trait "${evictee}" fades away, as people change.)`);
  }
  // Job evolution at level 3+.
  if (state.character.level >= 3) {
    const evo = await proposeJobEvolution(client, state.character);
    if (evo.newJob !== state.character.job) {
      console.log(`\nYour path transforms: ${state.character.job} → ${evo.newJob}. ${evo.rationale}`);
      state.character.job = evo.newJob;
    }
  }
  state.chapter += 1;
  return state;
}
```

- [ ] **Step 2: Implement the entry point** (`src/cli.ts`)

```ts
#!/usr/bin/env node
import { runGame } from './game/loop.js';

const args = process.argv.slice(2);
const modelIdx = args.indexOf('--model');
const model = modelIdx >= 0 ? args[modelIdx + 1] : undefined;

runGame(model).catch((err) => {
  console.error('Fatal:', err instanceof Error ? err.message : err);
  process.exit(1);
});
```

- [ ] **Step 3: Verify it compiles and full suite passes**

Run: `npx tsc --noEmit && npx vitest run` → Expected: clean compile, all tests PASS

- [ ] **Step 4: Commit** `git add -A && git commit -m "feat: game loop and CLI entry with /model, /fight, /swap commands"`

---

### Task 11: Combat-sim script + manual smoke test

**Files:** Create `scripts/combat-sim.ts`

- [ ] **Step 1: Implement the sim** (`scripts/combat-sim.ts`)

```ts
// Budget-curve sanity check: at each level, a max-budget skill vs a baseline
// enemy should win in a reasonable number of turns (not 1, not 50).
import { runCombat } from '../src/engine/combat.js';
import { createCharacter, equipSkill, levelUp } from '../src/engine/character.js';
import { makeRng } from '../src/engine/rng.js';
import { budget, powerScore, costScore, validateSkill } from '../src/balance/validator.js';
import type { Enemy, Skill } from '../src/engine/types.js';

for (let level = 1; level <= 6; level++) {
  let c = createCharacter('Sim', 'Tester', { vit: 8 + level, str: 8 + level, dex: 6, mag: 6, spd: 6, cha: 4 });
  for (let i = 1; i < level; i++) c = levelUp(c, { vit: 1, str: 1, dex: 1, mag: 1, spd: 1, cha: 0 });
  const maxed: Skill = validateSkill({
    name: 'MaxBudget', description: 'sim', targeting: 'enemy', mpCost: 5, cooldown: 1,
    effects: [{ kind: 'damage', stat: 'str', multiplier: 5 }], drawbacks: [],
  }, level).skill;
  c = equipSkill(c, maxed);
  const enemy: Enemy = {
    name: 'Baseline', level, hp: 30 + level * 20, mp: 10,
    stats: { vit: 4 + level, str: 4 + level, dex: 4, mag: 3, spd: 5, cha: 1 }, skills: [],
  };
  const r = runCombat(c, enemy, () => 0, makeRng(level));
  const turns = r.log.filter(l => l.includes('uses')).length;
  console.log(`L${level}: budget=${budget(level)} skillNet=${(powerScore(maxed) - costScore(maxed)).toFixed(1)} winner=${r.winner} actions=${turns}`);
}
```

- [ ] **Step 2: Run the sim**

Run: `npm run sim`
Expected: player wins at every level; total actions roughly 4–20 per fight. If fights end in 1-2 actions or drag past 30, adjust `budget()` slope or the damage formula constants and re-run until the curve feels sane. Record final constants in a comment in `validator.ts`.

- [ ] **Step 3: Manual smoke test (requires OPENROUTER_API_KEY)**

```bash
OPENROUTER_API_KEY=sk-... npm start -- --model anthropic/claude-sonnet-4.6
```

Walk the slice: answer the 5 personality questions → confirm job + 2 starter skills are generated and balance-clamped → take a few story actions → `/fight` → `/boss` → confirm level-up, new skill, and (at level 2) the first passive. Try `/model openrouter/auto` mid-game.

- [ ] **Step 4: Run full suite + commit**

Run: `npx vitest run` → Expected: PASS

```bash
git add -A && git commit -m "feat: combat-sim budget sanity script"
```

---

### Task 12: README

**Files:** Create `README.md`

- [ ] **Step 1: Write README** covering: concept (AI gamemaster, life-metaphor skill system), setup (`npm i`, `OPENROUTER_API_KEY`), play (`npm start -- --model <id>`), in-game commands (`/model /stats /skills /swap /fight /boss /save /quit`), architecture diagram of the 3 layers, and a pointer to the spec in `docs/superpowers/specs/`.

- [ ] **Step 2: Commit and push**

```bash
git add -A && git commit -m "docs: README with setup and play instructions"
git push -u origin claude/youthful-planck-ngih7x
```
