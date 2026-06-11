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
