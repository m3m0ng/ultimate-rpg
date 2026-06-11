import { describe, it, expect, vi } from 'vitest';
import { z } from 'zod';
import { LlmClient } from '../src/ai/client.js';

const schema = z.object({ greeting: z.string() });
const ok = (content: string) => ({
  ok: true, status: 200,
  json: async () => ({ choices: [{ message: { content } }] }),
}) as unknown as Response;

function client(fetchFn: typeof fetch) {
  return new LlmClient({ apiKey: 'k', baseUrl: 'https://openrouter.ai/api/v1', model: 'test/model', fetchFn });
}

describe('LlmClient.generateJson', () => {
  it('parses valid JSON output', async () => {
    const f = vi.fn().mockResolvedValue(ok('{"greeting":"hi"}'));
    const r = await client(f as never).generateJson('sys', 'user', schema, { greeting: 'fallback' });
    expect(r).toEqual({ greeting: 'hi' });
    expect(f).toHaveBeenCalledTimes(1);
  });
  it('strips markdown fences', async () => {
    const f = vi.fn().mockResolvedValue(ok('```json\n{"greeting":"hi"}\n```'));
    const r = await client(f as never).generateJson('sys', 'user', schema, { greeting: 'fallback' });
    expect(r.greeting).toBe('hi');
  });
  it('retries once on invalid output, then succeeds', async () => {
    const f = vi.fn()
      .mockResolvedValueOnce(ok('not json at all'))
      .mockResolvedValueOnce(ok('{"greeting":"second try"}'));
    const r = await client(f as never).generateJson('sys', 'user', schema, { greeting: 'fallback' });
    expect(r.greeting).toBe('second try');
    expect(f).toHaveBeenCalledTimes(2);
  });
  it('returns fallback after two failures', async () => {
    const f = vi.fn().mockResolvedValue(ok('garbage'));
    const r = await client(f as never).generateJson('sys', 'user', schema, { greeting: 'fallback' });
    expect(r.greeting).toBe('fallback');
  });
});

describe('LlmClient.generateText', () => {
  it('returns plain text content', async () => {
    const f = vi.fn().mockResolvedValue(ok('Once upon a time.'));
    const r = await client(f as never).generateText('sys', 'user');
    expect(r).toBe('Once upon a time.');
  });
});
