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
        skill = i >= 0 && i < usable.length ? usable[i]! : basicAttack;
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
