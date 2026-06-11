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
