import { describe, it, expect } from 'vitest';
import { saveGame, loadGame } from '../src/game/state.js';
import { loadConfig, saveConfig } from '../src/game/config.js';
import { createCharacter } from '../src/engine/character.js';
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

describe('state persistence', () => {
  it('round-trips a game state', () => {
    const dir = mkdtempSync(join(tmpdir(), 'rpg-'));
    const state = {
      character: createCharacter('Hero', 'Warrior', { vit: 10, str: 8, dex: 6, mag: 4, spd: 6, cha: 5 }),
      chapter: 1, scene: 'village-square', milestones: ['arrived'], history: ['You wake up.'],
    };
    saveGame(state, dir);
    expect(loadGame(dir)).toEqual(state);
  });
  it('loadGame returns null when no save exists', () => {
    const dir = mkdtempSync(join(tmpdir(), 'rpg-'));
    expect(loadGame(dir)).toBeNull();
  });
});

describe('config', () => {
  it('round-trips model config with defaults', () => {
    const dir = mkdtempSync(join(tmpdir(), 'rpg-'));
    expect(loadConfig(dir).model).toBe('anthropic/claude-sonnet-4.6'); // default
    saveConfig({ model: 'meta-llama/llama-4-maverick', baseUrl: 'https://openrouter.ai/api/v1', roleModels: {} }, dir);
    expect(loadConfig(dir).model).toBe('meta-llama/llama-4-maverick');
  });
});
