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
