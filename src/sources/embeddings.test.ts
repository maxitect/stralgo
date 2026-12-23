import { readFileSync } from 'node:fs';
import { setTimeout as sleep } from 'node:timers/promises';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { BATCH_SIZE, embedDocuments, KEY_REJECTED } from './embeddings.js';

vi.mock('node:timers/promises', () => ({ setTimeout: vi.fn(async () => {}) }));

const fixture = (name: string) => readFileSync(`fixtures/embeddings/${name}.json`, 'utf8');
const request = { apiKey: 'synthetic-key' };
const answer = (body: string, status = 200, headers?: Record<string, string>) => new Response(body, { status, headers });
const refusal = (status: string, reason?: string) =>
  JSON.stringify({ error: { status, message: 'quoting synthetic-key', details: [{ reason }] } });

function stubFetch(...responses: Response[]) {
  const fetch = vi.fn<typeof globalThis.fetch>();
  for (const response of responses) fetch.mockResolvedValueOnce(response);
  vi.stubGlobal('fetch', fetch);
  return fetch;
}

afterEach(() => {
  vi.unstubAllGlobals();
  vi.mocked(sleep).mockClear();
});

describe('embedDocuments', () => {
  it('sends one request per document, with the prefix, and returns the vectors in order', async () => {
    const fetch = stubFetch(answer(fixture('batch')));
    const { vectors, tokens } = await embedDocuments(['first', 'second'], request);
    expect(vectors.map((vector) => vector.length)).toEqual([768, 768]);
    expect(tokens).toBe(42);

    const [url, init] = fetch.mock.calls[0]!;
    expect(String(url)).toContain('models/gemini-embedding-2:batchEmbedContents');
    expect(String(url)).not.toContain('synthetic-key');
    const { requests } = JSON.parse(String(init!.body)) as { requests: object[] };
    expect(requests).toEqual(
      ['first', 'second'].map((document) => ({
        model: 'models/gemini-embedding-2',
        content: { parts: [{ text: `title: none | text: ${document}` }] },
        embedContentConfig: { outputDimensionality: 768 },
      })),
    );
    expect(BATCH_SIZE).toBe(100);
  });

  it('rejects a vector of the wrong length', async () => {
    stubFetch(answer(fixture('wrong-length')));
    await expect(embedDocuments(['first'], request)).rejects.toThrow('unexpected response at embeddings.0.values');
  });

  it('rejects a response with another number of vectors', async () => {
    stubFetch(answer(fixture('batch')));
    await expect(embedDocuments(['first'], request)).rejects.toThrow('2 vectors for 1 documents');
  });

  it('waits and asks again when it is rate limited or the server fails', async () => {
    const fetch = stubFetch(
      answer(refusal('RESOURCE_EXHAUSTED'), 429, { 'retry-after': '2' }),
      answer('<html>', 503),
      answer(fixture('batch')),
    );
    expect((await embedDocuments(['first', 'second'], request)).tokens).toBe(42);
    expect(fetch).toHaveBeenCalledTimes(3);
    expect(vi.mocked(sleep).mock.calls).toEqual([[2000], [20_000]]);
  });

  it('waits no longer than a minute, whatever the server asks for', async () => {
    stubFetch(answer(refusal('RESOURCE_EXHAUSTED'), 429, { 'retry-after': '86400' }), answer(fixture('batch')));
    await embedDocuments(['first', 'second'], request);
    expect(vi.mocked(sleep).mock.calls).toEqual([[60_000]]);
  });

  it('asks again when the connection drops', async () => {
    const fetch = stubFetch();
    fetch.mockRejectedValueOnce(new TypeError('fetch failed')).mockResolvedValueOnce(answer(fixture('batch')));
    expect((await embedDocuments(['first', 'second'], request)).tokens).toBe(42);
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('gives up on a server that keeps failing', async () => {
    const fetch = stubFetch(...Array.from({ length: 6 }, () => answer('', 500)));
    await expect(embedDocuments(['first'], request)).rejects.toThrow('HTTP 500');
    expect(fetch).toHaveBeenCalledTimes(6);
  });

  it.each([
    ['a daily quota', 429, '{"error":{"status":"RESOURCE_EXHAUSTED","message":"PerDay"}}', 'Gemini refused a batch'],
    ['a bad request', 400, refusal('INVALID_ARGUMENT'), 'Gemini refused a batch'],
    ['a key that is not valid', 400, refusal('INVALID_ARGUMENT', 'API_KEY_INVALID'), KEY_REJECTED],
    ['a key without access', 403, refusal('PERMISSION_DENIED'), KEY_REJECTED],
  ])('does not ask again after %s, and repeats none of the answer', async (_case, status, body, message) => {
    const fetch = stubFetch(answer(body, status));
    const error = await embedDocuments(['first'], request).catch((error: Error) => error);
    expect((error as Error).message).toMatch(new RegExp(`^${message} \\(\\w+\\): HTTP ${status}$`));
    expect(fetch).toHaveBeenCalledOnce();
  });
});
