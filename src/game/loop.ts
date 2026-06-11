import * as readline from 'node:readline/promises';
import { stdin, stdout } from 'node:process';
import { LlmClient } from '../ai/client.js';
import { forgeSkill, forgePassive, generateEnemy, narrate, proposeJobEvolution, runPersonalityTest, tagAction } from '../ai/roles.js';
import { addPassive, createCharacter, equipSkill, levelUp, swapSkill } from '../engine/character.js';
import { runCombat } from '../engine/combat.js';
import { makeRng } from '../engine/rng.js';
import type { Stats } from '../engine/types.js';
import { loadConfig, saveConfig } from './config.js';
import { loadGame, saveGame, type GameState } from './state.js';

const PERSONALITY_QUESTIONS = [
  'A stranger collapses at the village gate clutching a sealed letter. What do you do first?',
  'The blacksmith offers to teach you one thing: the forge, the blade, or the ledger. Which, and why?',
  'A childhood friend asks you to lie to the village elder to cover for them. How do you answer?',
  'You find a wounded wolf caught in a trap on the forest path. What now?',
  'The festival needs a volunteer: lead the hunt, perform on stage, or guard the shrine overnight?',
];

const PASSIVE_MILESTONE_LEVELS = [2, 4, 6, 8, 10, 12]; // every 2 levels

function statLine(c: GameState['character']): string {
  const s = c.stats;
  return `Lv.${c.level} ${c.job} | HP ${c.hp}/${c.maxHp} MP ${c.mp}/${c.maxMp} | VIT ${s.vit} STR ${s.str} DEX ${s.dex} MAG ${s.mag} SPD ${s.spd} CHA ${s.cha}`;
}

export async function runGame(modelOverride?: string): Promise<void> {
  const rl = readline.createInterface({ input: stdin, output: stdout });
  const cfg = loadConfig();
  if (modelOverride) { cfg.model = modelOverride; saveConfig(cfg); }
  const apiKey = process.env.OPENROUTER_API_KEY;
  if (!apiKey) { console.error('Set OPENROUTER_API_KEY to play.'); process.exit(1); }
  let client = new LlmClient({ apiKey, baseUrl: process.env.OPENROUTER_BASE_URL ?? cfg.baseUrl, model: cfg.model });
  console.log(`\n=== ULTIMATE RPG ===  (model: ${client.model} — change anytime with /model <id>)\n`);

  let state = loadGame();
  if (!state) state = await newGame(rl, client);
  else console.log(`Welcome back, ${state.character.name}. ${statLine(state.character)}\n`);

  // Main loop: free-text actions + commands.
  for (;;) {
    const input = (await rl.question('> ')).trim();
    if (!input) continue;
    if (input === '/quit') { saveGame(state); console.log('Saved. Farewell.'); break; }
    if (input === '/save') { saveGame(state); console.log('Saved.'); continue; }
    if (input === '/stats') { console.log(statLine(state.character)); continue; }
    if (input === '/skills') {
      state.character.equippedSkills.forEach((s, i) => console.log(`  [${i}] ${s.name} (MP ${s.mpCost}, CD ${s.cooldown}) — ${s.description}`));
      console.log('  Passives: ' + (state.character.passives.map(p => p.name).join(', ') || 'none'));
      console.log('  Library: ' + (state.character.skillLibrary.map((s, i) => `[${i}] ${s.name}`).join(', ') || 'empty'));
      continue;
    }
    if (input.startsWith('/swap ')) {
      const [a, b] = input.slice(6).split(' ').map(Number);
      state.character = swapSkill(state.character, a!, b!);
      console.log('Swapped.'); continue;
    }
    if (input.startsWith('/model')) {
      const id = input.slice(6).trim();
      if (id) { client = client.withModel(id); cfg.model = id; saveConfig(cfg); }
      console.log(`Model: ${client.model}`); continue;
    }
    if (input === '/fight' || input === '/boss') {
      state = await doFight(rl, client, state, input === '/boss' ? 'boss' : 'mini');
      saveGame(state); continue;
    }
    // Free-text action: tag personality, then narrate the outcome.
    state.character.personality = await tagAction(client, state.character.personality, input);
    const reply = await narrate(client, state.history.slice(-10).join('\n'), `The player: "${input}". Continue the story; end with a situation inviting a choice. If a fight should begin, end with [FIGHT] or for a chapter boss [BOSS].`);
    console.log('\n' + reply + '\n');
    state.history.push(`Player: ${input}`, reply);
    if (reply.includes('[BOSS]')) state = await doFight(rl, client, state, 'boss');
    else if (reply.includes('[FIGHT]')) state = await doFight(rl, client, state, 'mini');
    saveGame(state);
  }
  rl.close();
}

async function newGame(rl: readline.Interface, client: LlmClient): Promise<GameState> {
  const name = (await rl.question('Your name, traveler? ')).trim() || 'Wanderer';
  console.log('\nBefore your journey begins, the village elder studies you...\n');
  const answers: string[] = [];
  for (const q of PERSONALITY_QUESTIONS) {
    console.log(q);
    answers.push((await rl.question('  ')).trim());
  }
  console.log('\nThe elder nods slowly...\n');
  const result = await runPersonalityTest(client, answers);
  let character = createCharacter(name, result.job, result.stats);
  character.personality = { tags: Object.fromEntries(result.tags.map(t => [t, 1])), summary: result.summary };
  for (let i = 0; i < 2; i++) character = equipSkill(character, await forgeSkill(client, character, 'starter skill'));
  console.log(`You are a ${result.job}. "${result.summary}"`);
  console.log(statLine(character));
  console.log(`Starter skills: ${character.equippedSkills.map(s => s.name).join(', ')}\n`);
  const opening = await narrate(client, '', `${name} the ${result.job} begins their journey in the starter village of Eldermoor. Set the opening scene.`);
  console.log(opening + '\n');
  return { character, chapter: 1, scene: 'eldermoor', milestones: [], history: [opening] };
}

async function doFight(rl: readline.Interface, client: LlmClient, state: GameState, kind: 'mini' | 'boss'): Promise<GameState> {
  const enemy = await generateEnemy(client, state.character, kind);
  console.log(`\n⚔  ${enemy.name} (Lv.${enemy.level}) appears!\n`);
  const rng = makeRng(Date.now() % 2 ** 31);
  const result = runCombat(state.character, enemy, (usable) => {
    // Interactive choice is async-incompatible with the sync chooser, so for
    // the slice we show the move list and pick the strongest usable skill.
    return usable.length - 1;
  }, rng);
  for (const line of result.log) console.log(line);
  state.character.hp = Math.max(1, result.character.hp); // defeat = narrative setback, not game over
  state.character.mp = result.character.mp;
  if (result.winner === 'player') {
    state.milestones.push(`${kind}:${enemy.name}`);
    if (kind === 'boss') state = await onMajorMilestone(client, state);
    else console.log('\n(A minor milestone. Your story shapes you.)');
  } else {
    console.log('\nYou are dragged back from the brink... the story continues, scarred.');
  }
  const aftermath = await narrate(client, state.history.slice(-6).join('\n'),
    `Narrate the aftermath of the ${result.winner === 'player' ? 'victory over' : 'defeat by'} ${enemy.name}.`);
  console.log('\n' + aftermath + '\n');
  state.history.push(aftermath);
  return state;
}

async function onMajorMilestone(client: LlmClient, state: GameState): Promise<GameState> {
  console.log('\n★ MAJOR MILESTONE — you feel yourself grow.');
  // Stat growth shaped by dominant personality tags (simple mapping for the slice).
  const tags = state.character.personality.tags;
  const top = Object.entries(tags).sort((a, b) => b[1] - a[1])[0]?.[0] ?? '';
  const gains: Stats = { vit: 1, str: 1, dex: 1, mag: 1, spd: 1, cha: 1 };
  if (['protective', 'cautious', 'selfless'].includes(top)) gains.vit += 2;
  else if (['aggressive', 'brave', 'ruthless'].includes(top)) gains.str += 2;
  else if (['creative', 'curious'].includes(top)) gains.mag += 2;
  else if (['diplomatic', 'charming'].includes(top)) gains.cha += 2;
  else gains.dex += 1, gains.spd += 1;
  state.character = levelUp(state.character, gains);
  console.log(statLine(state.character));
  // New active skill.
  const skill = await forgeSkill(client, state.character, 'forged in the heat of a great battle');
  state.character = equipSkill(state.character, skill);
  console.log(`New skill learned: ${skill.name} — ${skill.description}`);
  // Passive milestone?
  if (PASSIVE_MILESTONE_LEVELS.includes(state.character.level)) {
    const p = await forgePassive(client, state.character);
    const evictee = state.character.passives.length >= 3 ? state.character.passives[0]!.name : null;
    state.character = addPassive(state.character, p);
    console.log(`A trait settles into your soul: ${p.name} — ${p.description}`);
    if (evictee) console.log(`(The old trait "${evictee}" fades away, as people change.)`);
  }
  // Job evolution at level 3+.
  if (state.character.level >= 3) {
    const evo = await proposeJobEvolution(client, state.character);
    if (evo.newJob !== state.character.job) {
      console.log(`\nYour path transforms: ${state.character.job} → ${evo.newJob}. ${evo.rationale}`);
      state.character.job = evo.newJob;
    }
  }
  state.chapter += 1;
  return state;
}
