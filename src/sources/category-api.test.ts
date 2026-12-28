import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { params } from '../engine/params.js';
import type { TitleFacts } from './categories.js';
import { categoryClient, costUsd, mostUsd, RefusedError } from './category-api.js';
import { standIn } from './test-category-api.js';

const known = ['sport', 'drama'];
const film: TitleFacts = { name: 'Film 1', year: 2001, type: 'film', genres: ['Drama'], imdbGenres: ['Sport'], wikidataGenres: [], wikipediaCategories: [], keywords: [], overview: 'About 1.' };

const named = (category: string, number = 1) =>
  JSON.stringify({ titles: [{ number, categories: [{ category, verdict: 'about', reason: 'x' }] }] });

let printed: unknown[];
beforeEach(() => {
  printed = [];
  for (const method of ['log', 'warn', 'error', 'info', 'debug'] as const) {
    vi.spyOn(console, method).mockImplementation((...args) => void printed.push(...args));
  }
});
afterEach(() => vi.unstubAllEnvs());

describe('the client of the categories', () => {
  it('refuses to be made without a key, whatever else could sign in', () => {
    vi.stubEnv('ANTHROPIC_AUTH_TOKEN', 'a-token');
    expect(() => categoryClient({})).toThrow('ANTHROPIC_API_KEY is not set');
  });

  it('asks the chosen model, in the pilot’s settings', async () => {
    const sent: { system: string; messages: { content: string }[] }[] = [];
    const client = categoryClient({
      apiKey: 'k',
      fetch: async (_url, init) => {
        sent.push(JSON.parse(String(init!.body)) as (typeof sent)[number]);
        return Response.json({ stop_reason: 'end_turn', content: [{ type: 'text', text: named('sport') }], usage: { input_tokens: 1000, output_tokens: 100 } });
      },
    });
    expect(await client.ask([film], known)).toEqual({ usd: 0.003, named: new Map([[1, [{ category: 'sport', verdict: 'about', reason: 'x' }]]]) });
    expect(sent).toMatchObject([
      { model: 'claude-sonnet-5-6', max_tokens: params.category_max_tokens, output_config: { effort: 'medium', format: { type: 'json_schema' } } },
    ]);
    expect(Object.keys(sent[0]!)).not.toContain('tools');
    expect(sent[0]!.system).toContain('it is what IMDb lists the title as');
    expect(JSON.parse(sent[0]!.messages[0]!.content)).toMatchObject([{ genres: ['Drama'], imdbGenres: ['Sport'] }]);
  });

  it('sends what is paid for once, also when the reply is lost or the API is busy', async () => {
    for (const kind of ['lost', 'down', 500, 529] as const) {
      const api = standIn();
      api.trouble.push({ path: 'any', kind, times: 9 });
      await expect(api.client.ask([film], known)).rejects.toThrow();
      await expect(api.client.send('key', [[film]])).rejects.toThrow();
      expect(api.calls).toEqual(['message', 'batch']);
    }
  });

  it.each([
    [400, true, false], [401, true, false], [429, true, true], [529, true, true], [408, false, false], [500, false, false],
  ])('tells a refusal from a call that may have gone through: %i', async (status, refused, passing) => {
    const api = standIn();
    api.trouble.push({ path: 'any', kind: status, times: 1 });
    const error = await api.client.send('key', [[film]]).then(() => undefined, (one: unknown) => one);
    expect(error instanceof RefusedError).toBe(refused);
    if (refused) expect((error as RefusedError).passing).toBe(passing);
  });

  it.each([
    ['ENOTFOUND', true],
    ['ECONNREFUSED', true],
    // Each can also end a connection that has carried the request
    ['ECONNRESET', false],
    ['EHOSTUNREACH', false],
  ])('knows by the error whether the request can have arrived: %s', async (code, unsent) => {
    const fetch = () => Promise.reject(new TypeError('fetch failed', { cause: Object.assign(new Error('no'), { code }) }));
    const error = await categoryClient({ apiKey: 'test-key', fetch }).send('key', []).catch((one: unknown) => one);
    expect(error instanceof RefusedError).toBe(unsent);
  });

  it('gives the answers of a batch by request, and tells a request that failed from one that was not answered', async () => {
    const line = (n: number, result: object) => JSON.stringify({ custom_id: `key_${n}`, result });
    const lines = [
      line(2, { type: 'succeeded', message: { stop_reason: 'end_turn', content: [{ type: 'text', text: named('drama') }], usage: { input_tokens: 1000, output_tokens: 100 } } }),
      line(0, { type: 'errored', error: { type: 'error', error: { type: 'invalid_request_error', message: 'x' } } }),
      line(1, { type: 'errored', error: { type: 'error', error: { type: 'overloaded_error', message: 'x' } } }),
      line(3, { type: 'expired' }),
    ].join('\n');
    const show = { id: 'b', processing_status: 'ended', created_at: '2026-12-26T00:00:00Z', results_url: 'https://api.anthropic.com/v1/messages/batches/b/results' };
    const client = categoryClient({
      apiKey: 'k',
      fetch: async (url) => (String(url).endsWith('/results') ? new Response(lines) : Response.json(show)),
    });
    const asked = { categories: known, sizes: [1, 1, 1, 1] };
    expect(await client.results('b', 'key', asked)).toEqual(
      new Map<number, object>([
        [2, { usd: 0.0015, named: new Map([[1, [{ category: 'drama', verdict: 'about', reason: 'x' }]]]) }],
        [0, { usd: 0 }],
        [1, { usd: 0, unanswered: true }],
        [3, { usd: 0, unanswered: true }],
      ]),
    );
    expect(await client.results('b', 'other', asked)).toBeUndefined();
    // Judged for other categories, or a title that the request did not hold: paid for, and of no use
    expect((await client.results('b', 'key', { ...asked, categories: ['sport'] }))!.get(2)).toEqual({ usd: 0.0015 });
    expect((await client.results('b', 'key', { ...asked, sizes: [1, 1, 0, 1] }))!.get(2)).toEqual({ usd: 0.0015 });
  });

  it('prints and throws nothing of a request or its key', async () => {
    vi.stubEnv('ANTHROPIC_LOG', 'debug');
    const client = categoryClient({
      apiKey: 'secret-key',
      fetch: async (_url, init) => Response.json({ type: 'error', error: { type: 'invalid_request_error', message: String(init!.body) } }, { status: 400 }),
    });
    const error = await client.ask([film], known).then(() => '', (one: Error) => one.message);
    expect(error).toBe('Claude API request failed: 400 invalid_request_error');
    expect(printed.join()).not.toMatch(/secret-key|About 1/);
  });
});

it('prices a batch at half, and never below what the longest reply would cost', () => {
  expect(costUsd({ input: 1_000_000, output: 1_000_000 }, false)).toBe(12);
  expect(costUsd({ input: 1_000_000, output: 1_000_000 }, true)).toBe(6);
  // The pilot's requests of ten titles had 10,742 input tokens at most
  const ten = Array.from({ length: 10 }, () => ({ ...film, overview: 'x'.repeat(280), keywords: Array.from({ length: 12 }, () => 'a keyword') }));
  expect(mostUsd(ten, true)).toBeGreaterThan(costUsd({ input: 10_742, output: params.category_max_tokens }, true));
});
