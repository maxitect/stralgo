import { setTimeout as sleep } from 'node:timers/promises';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { standInTrakt, SECRETS } from './test-trakt.js';
import { accountName, history, lastActivity, pollDevice, renewTokens, startDevice } from './trakt.js';

vi.mock('node:timers/promises', () => ({ setTimeout: vi.fn(async () => {}) }));

const keys = { clientId: 'client-id', clientSecret: SECRETS.clientSecret };
let trakt: ReturnType<typeof standInTrakt>;

const signIn = async () => {
  trakt.device = 'done';
  const reply = await pollDevice(keys, SECRETS.device);
  if (reply.state !== 'done') throw new Error('not signed in');
  return reply.tokens;
};
const film = (n: number) => ({ watched_at: `2025-01-0${n}T20:00:00.000Z`, movie: { title: `Film ${n}`, year: 2000, ids: { imdb: `tt990000${n}`, tmdb: n } } });

beforeEach(() => {
  vi.mocked(sleep).mockClear();
  trakt = standInTrakt();
  vi.stubGlobal('fetch', trakt.fetch);
});

describe('the sign-in', () => {
  it('gives a code, and says waiting, refused, expired and done', async () => {
    expect(await startDevice(keys)).toMatchObject({ userCode: 'ABCD1234', url: 'https://auth.trakt.tv/activate' });
    for (const state of ['waiting', 'refused', 'expired'] as const) {
      trakt.device = state;
      expect(await pollDevice(keys, SECRETS.device)).toEqual({ state });
    }
    const tokens = await signIn();
    expect(tokens.expiresAt.getTime()).toBeGreaterThan(Date.now() + 6 * 86_400_000);
    expect(new Set(trakt.calls.map((url) => url.host))).toEqual(new Set(['auth.trakt.tv']));
  });

  it('renews a token once, and says when Trakt refuses', async () => {
    const tokens = await signIn();
    const renewed = await renewTokens(keys, tokens.refreshToken);
    expect(renewed?.refreshToken).not.toBe(tokens.refreshToken);
    expect(await renewTokens(keys, tokens.refreshToken)).toBeNull();
  });

  it('takes an outage for no refusal', async () => {
    vi.stubGlobal('fetch', async () => new Response(null, { status: 503 }));
    await expect(renewTokens(keys, 'refresh-secret')).rejects.toThrow('Trakt /oauth/token returned HTTP 503');
    expect(await pollDevice(keys, SECRETS.device)).toEqual({ state: 'waiting' });
  });
});

describe('the reads', () => {
  it('take every page, plays of films and of episodes with their numbers', async () => {
    const { accessToken } = await signIn();
    const held = trakt.accounts.get('alex-at-trakt')!;
    held.movies.push(film(1), film(2), film(3));
    held.episodes.push({ watched_at: '2025-01-04T20:00:00.000Z', episode: { season: 2, number: 5 }, show: { title: 'A Show', ids: { imdb: '', tmdb: 9 } } });
    trakt.perPage = 2;
    const read = await history(keys, accessToken);
    expect(read.map(({ name }) => name)).toEqual(['Film 1', 'Film 2', 'Film 3', 'A Show']);
    expect(read[3]).toEqual({
      name: 'A Show',
      type: 'series',
      imdbId: undefined,
      tmdbId: 9,
      year: undefined,
      plays: [{ season: 2, episode: 5, watchedAt: new Date('2025-01-04T20:00:00Z') }],
    });
    expect(trakt.paths().filter((path) => path === '/users/me/history/movies')).toHaveLength(2);
    expect((await history(keys, accessToken, new Date('2025-01-03T23:00:00Z'))).map(({ name }) => name)).toEqual(['Film 3', 'A Show']);
  });

  it('waits out too many calls a few times, and then gives up', async () => {
    const { accessToken } = await signIn();
    trakt.tooMany = 3;
    expect(await lastActivity(keys, accessToken)).toEqual(new Date('2025-01-01T00:00:00Z'));
    trakt.calls.length = 0;
    trakt.tooMany = 9;
    await expect(lastActivity(keys, accessToken)).rejects.toThrow('returned HTTP 429');
    expect(trakt.calls).toHaveLength(4);
  });

  it('does not wait for hours', async () => {
    const fetch = vi.fn(async () => new Response(null, { status: 429, headers: { 'retry-after': '3600' } }));
    vi.stubGlobal('fetch', fetch);
    await expect(lastActivity(keys, 'access')).rejects.toThrow('returned HTTP 429');
    expect(fetch).toHaveBeenCalledOnce();
  });

  it('waits five minutes in all for a read, ten seconds for a renewal, and not at all where a person waits', async () => {
    const waits = async (seconds: number, ask: () => Promise<unknown>) => {
      vi.stubGlobal('fetch', async () => new Response(null, { status: 429, headers: { 'retry-after': String(seconds) } }));
      vi.mocked(sleep).mockClear();
      await ask().catch(() => undefined);
      return vi.mocked(sleep).mock.calls.map(([ms]) => Number(ms) / 1000);
    };
    expect(await waits(200, () => lastActivity(keys, 'access'))).toEqual([200]);
    expect(await waits(4, () => renewTokens(keys, 'refresh'))).toEqual([4, 4]);
    expect(await waits(1, () => startDevice(keys))).toEqual([]);
    expect(await waits(1, () => pollDevice(keys, SECRETS.device))).toEqual([]);
    expect(await waits(1, () => accountName(keys, 'access'))).toEqual([]);
  });

  it('quotes nothing of a reply, or of what was sent, in an error', async () => {
    vi.stubGlobal('fetch', async () => new Response('access-secret is not JSON'));
    const error = await lastActivity(keys, 'access-secret').catch((thrown: Error) => thrown.message);
    expect(error).toMatch('answered in another shape');
    expect(error).not.toContain('secret');
    vi.stubGlobal('fetch', async () => {
      throw new TypeError('Bearer access-secret is no header value');
    });
    await expect(lastActivity(keys, 'access-secret')).rejects.toThrow(/^Trakt \/sync\/last_activities did not answer$/);
  });
});
