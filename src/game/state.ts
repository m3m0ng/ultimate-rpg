import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import type { Character } from '../engine/types.js';

export interface GameState {
  character: Character;
  chapter: number;
  scene: string;
  milestones: string[];
  history: string[]; // recent narrative lines fed back to the AI
}

export const defaultDataDir = () => join(homedir(), '.ultimate-rpg');

export function saveGame(state: GameState, dir = defaultDataDir()): void {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'save.json'), JSON.stringify(state, null, 2));
}

export function loadGame(dir = defaultDataDir()): GameState | null {
  const file = join(dir, 'save.json');
  if (!existsSync(file)) return null;
  return JSON.parse(readFileSync(file, 'utf8')) as GameState;
}
