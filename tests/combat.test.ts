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
