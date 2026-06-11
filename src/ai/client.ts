import type { ZodType } from 'zod';

export interface LlmClientOptions {
  apiKey: string;
  baseUrl: string;   // e.g. https://openrouter.ai/api/v1
  model: string;     // OpenRouter model id
  fetchFn?: typeof fetch;
}

export class LlmClient {
  constructor(private opts: LlmClientOptions) {}

  get model(): string { return this.opts.model; }
  withModel(model: string): LlmClient { return new LlmClient({ ...this.opts, model }); }

  private async chat(system: string, user: string, jsonMode: boolean): Promise<string> {
    const fetchFn = this.opts.fetchFn ?? fetch;
    const res = await fetchFn(`${this.opts.baseUrl}/chat/completions`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${this.opts.apiKey}`,
        'Content-Type': 'application/json',
        'HTTP-Referer': 'https://github.com/m3m0ng/ultimate-rpg',
        'X-Title': 'Ultimate RPG',
      },
      body: JSON.stringify({
        model: this.opts.model,
        messages: [{ role: 'system', content: system }, { role: 'user', content: user }],
        ...(jsonMode ? { response_format: { type: 'json_object' } } : {}),
        temperature: jsonMode ? 0.7 : 0.9,
      }),
    });
    if (!res.ok) throw new Error(`LLM request failed: ${res.status} ${await res.text().catch(() => '')}`);
    const data = (await res.json()) as { choices: { message: { content: string } }[] };
    return data.choices[0]?.message?.content ?? '';
  }

  async generateText(system: string, user: string): Promise<string> {
    return (await this.chat(system, user, false)).trim();
  }

  async generateJson<T>(system: string, user: string, schema: ZodType<T>, fallback: T): Promise<T> {
    for (let attempt = 0; attempt < 2; attempt++) {
      try {
        const raw = await this.chat(
          system + '\nRespond with ONLY valid JSON matching the requested shape. No prose.',
          attempt === 0 ? user : user + '\nYour previous response was not valid JSON for the schema. Try again, JSON only.',
          true,
        );
        const cleaned = raw.replace(/^```(?:json)?\s*/i, '').replace(/```\s*$/, '').trim();
        const parsed = schema.safeParse(JSON.parse(cleaned));
        if (parsed.success) return parsed.data;
      } catch { /* fall through to retry/fallback */ }
    }
    return fallback;
  }
}
