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
