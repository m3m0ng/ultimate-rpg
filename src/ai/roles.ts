import { z } from 'zod';
import type { LlmClient } from './client.js';
import { EnemySchema, PassiveSkillSchema, SkillSchema, StatsSchema } from '../engine/types.js';
import type { Character, Enemy, PassiveSkill, PersonalityProfile, Skill, Stats } from '../engine/types.js';
import { validatePassive, validateSkill } from '../balance/validator.js';

const STAT_POOL = 39;

function profileBlock(c: Character): string {
  const tags = Object.entries(c.personality.tags).map(([t, n]) => `${t}(${n})`).join(', ') || 'none yet';
  return `Character: ${c.name}, level ${c.level} ${c.job}.\nPersonality tags: ${tags}.\nSummary: ${c.personality.summary || 'unknown'}.`;
}

const GM_VOICE = 'You are the gamemaster of a serious-but-warm fantasy RPG in the style of Octopath Traveler. Be vivid but concise (2-4 short paragraphs max).';

export async function narrate(client: LlmClient, context: string, prompt: string): Promise<string> {
  return client.generateText(GM_VOICE, `Recent events:\n${context}\n\nNarrate: ${prompt}`);
}

const FALLBACK_SKILL: Skill = {
  name: 'Resolute Strike', description: 'A dependable blow honed by training.',
  targeting: 'enemy', mpCost: 3, cooldown: 0,
  effects: [{ kind: 'damage', stat: 'str', multiplier: 1.3 }], drawbacks: [],
};

export async function forgeSkill(client: LlmClient, c: Character, occasion: string): Promise<Skill> {
  const raw = await client.generateJson(
    `You design ONE new RPG skill as JSON. Schema: { name, description, targeting: "enemy"|"all-enemies"|"self", mpCost: int 0-99, cooldown: int 0-6, effects: [{kind:"damage"|"heal", stat, multiplier} | {kind:"buff"|"debuff", stat, flat, turns} | {kind:"status", status:"stun"|"poison"|"burn"|"slow"|"weaken"|"shield", turns, chance}], drawbacks: [{kind:"self-debuff",stat,flat,turns}|{kind:"hp-cost",percentMaxHp}|{kind:"recoil",percentDamageDealt}|{kind:"skip-next-turn"}] }. Powerful effects MUST carry meaningful drawbacks. The skill must fit the character's job and personality.`,
    `${profileBlock(c)}\nOccasion: ${occasion}\nCreate the skill now.`,
    SkillSchema, FALLBACK_SKILL,
  );
  return validateSkill(raw, c.level).skill;
}

const FALLBACK_PASSIVE: PassiveSkill = {
  name: 'Quiet Resilience', description: 'Hardship has toughened them.',
  effects: [{ kind: 'stat-mod', stat: 'vit', flat: 2 }], drawbacks: [], learnedAtLevel: 1,
};

export async function forgePassive(client: LlmClient, c: Character): Promise<PassiveSkill> {
  const raw = await client.generateJson(
    `You design ONE passive RPG trait as JSON reflecting who this character has become. Schema: { name, description, effects: [{kind:"stat-mod",stat,flat:-10..10}|{kind:"resistance",status,reduction:0..1}|{kind:"on-low-hp-buff",stat,flat,thresholdPercent}], drawbacks: [...], learnedAtLevel: int }. Personality traits, not super powers.`,
    `${profileBlock(c)}\nlearnedAtLevel must be ${c.level}. Create the passive now.`,
    PassiveSkillSchema, { ...FALLBACK_PASSIVE, learnedAtLevel: c.level },
  );
  return validatePassive(raw, c.level).passive;
}

const FALLBACK_ENEMY: Enemy = {
  name: 'Wandering Wolf', level: 1,
  stats: { vit: 5, str: 5, dex: 4, mag: 1, spd: 5, cha: 1 },
  hp: 30, mp: 0, skills: [],
};

export async function generateEnemy(client: LlmClient, c: Character, kind: 'mini' | 'boss'): Promise<Enemy> {
  const raw = await client.generateJson(
    `You design ONE RPG enemy stat block as JSON. Schema: { name, level, stats:{vit,str,dex,mag,spd,cha}, hp, mp, skills:[Skill...] }. ${kind === 'boss' ? 'A memorable chapter boss.' : 'A modest story encounter.'}`,
    `${profileBlock(c)}\nTarget difficulty: player level ${c.level}. Create the enemy now.`,
    EnemySchema, { ...FALLBACK_ENEMY, level: c.level },
  );
  const level = Math.min(raw.level, c.level + 1);
  const maxHp = kind === 'boss' ? c.maxHp * 2 : Math.round(c.maxHp * 0.8);
  return {
    ...raw, level,
    hp: Math.min(raw.hp, maxHp),
    skills: raw.skills.map(s => validateSkill(s, level).skill),
  };
}

const TagsSchema = z.object({ tags: z.array(z.string().min(1).max(20)).max(3) });

export async function tagAction(client: LlmClient, profile: PersonalityProfile, action: string): Promise<PersonalityProfile> {
  const r = await client.generateJson(
    'You tag a player action with 1-3 single-word personality traits (e.g. protective, aggressive, creative, diplomatic, cautious, curious, selfless, ruthless). JSON: {"tags":["..."]}',
    `Action: ${action}`, TagsSchema, { tags: [] },
  );
  const tags = { ...profile.tags };
  for (const t of r.tags) tags[t.toLowerCase()] = (tags[t.toLowerCase()] ?? 0) + 1;
  return { ...profile, tags };
}

const PersonalityResultSchema = z.object({
  job: z.string().min(1).max(30),
  summary: z.string().min(1).max(300),
  stats: StatsSchema,
  tags: z.array(z.string()).max(4),
});
export type PersonalityResult = z.infer<typeof PersonalityResultSchema>;

export async function runPersonalityTest(client: LlmClient, answers: string[]): Promise<PersonalityResult> {
  const fallback: PersonalityResult = {
    job: 'Wanderer', summary: 'A traveler whose story is yet unwritten.',
    stats: { vit: 7, str: 7, dex: 7, mag: 6, spd: 6, cha: 6 }, tags: [],
  };
  const r = await client.generateJson(
    `From a player's answers to an in-fiction personality test, derive: a fitting starter job (creative, not generic where possible), a one-sentence character summary, 1-4 personality tags, and six stats (vit,str,dex,mag,spd,cha) each 4-12 that MUST sum to exactly ${STAT_POOL}. JSON: {job, summary, stats:{...}, tags:[...]}`,
    `Answers:\n${answers.map((a, i) => `${i + 1}. ${a}`).join('\n')}`,
    PersonalityResultSchema, fallback,
  );
  // Normalize the stat pool deterministically if the model missed the sum.
  const stats = { ...r.stats };
  let diff = STAT_POOL - Object.values(stats).reduce((a, b) => a + b, 0);
  const keys = Object.keys(stats) as (keyof Stats)[];
  for (let i = 0; diff !== 0 && i < 200; i++) {
    const k = keys[i % keys.length]!;
    const step = Math.sign(diff);
    if (stats[k] + step >= 4 && stats[k] + step <= 12) { stats[k] += step; diff -= step; }
  }
  return { ...r, stats };
}

const EvolutionSchema = z.object({ newJob: z.string().min(1).max(40), rationale: z.string().min(1).max(300) });

export async function proposeJobEvolution(client: LlmClient, c: Character): Promise<z.infer<typeof EvolutionSchema>> {
  return client.generateJson(
    'Propose an evolved job for this RPG character based on their dominant personality tags and play history. JSON: {newJob, rationale}. The evolution should feel earned (e.g. warrior + creative -> Magic Swordsman; warrior + protective -> Guardian Knight).',
    profileBlock(c), EvolutionSchema,
    { newJob: c.job, rationale: 'Their path remains steady.' },
  );
}
