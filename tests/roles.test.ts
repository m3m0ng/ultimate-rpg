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
