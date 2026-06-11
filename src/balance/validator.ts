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
