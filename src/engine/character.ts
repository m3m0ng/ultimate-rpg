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
