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
