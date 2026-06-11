import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { defaultDataDir } from './state.js';

export interface AppConfig {
  model: string;
  baseUrl: string;
  roleModels: Partial<Record<'narrator' | 'skillForge' | 'encounters' | 'personality' | 'jobs', string>>;
}

export const DEFAULT_CONFIG: AppConfig = {
  model: 'anthropic/claude-sonnet-4.6',
  baseUrl: 'https://openrouter.ai/api/v1',
  roleModels: {},
};

export function loadConfig(dir = defaultDataDir()): AppConfig {
  const file = join(dir, 'config.json');
  if (!existsSync(file)) return { ...DEFAULT_CONFIG };
  return { ...DEFAULT_CONFIG, ...JSON.parse(readFileSync(file, 'utf8')) };
}

export function saveConfig(cfg: AppConfig, dir = defaultDataDir()): void {
  mkdirSync(dir, { recursive: true });
  writeFileSync(join(dir, 'config.json'), JSON.stringify(cfg, null, 2));
}
