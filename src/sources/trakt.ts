import { setTimeout as sleep } from 'node:timers/promises';
import { z } from 'zod';

// Trakt's hosts and requests as developer.trakt.tv and its openapi.json gave them on 29 December 2026
const AUTH_URL = 'https://auth.trakt.tv';
const API_URL = 'https://api.trakt.tv';
// What a sign-in by a code renews with. Trakt asks for a redirect address at each renewal
const DEVICE_REDIRECT_URI = 'urn:ietf:wg:oauth:2.0:oob';
const TIMEOUT_MS = 30_000;
const ATTEMPTS = 4;
// How long "too many calls" is waited out, in all. A longer wait ends the read for today. A renewal holds its
// connection's row, and at a sign-in a person waits, whose page asks again by itself
const PATIENCE_S = { read: 300, renewal: 10, signIn: 0 };
// The most a page holds
const PAGE = 250;

export type TraktKeys = { clientId: string; clientSecret?: string };

export type Tokens = { accessToken: string; refreshToken: string; expiresAt: Date };

/** A reply that is not the one asked for. It says the path and the status, and nothing of what was sent or answered. */
export class TraktError extends Error {
  constructor(
    path: string,
    readonly status: number,
  ) {
    super(`Trakt ${path} returned HTTP ${status}`);
  }
}

// Sent in a header, where a value of another shape would be quoted in fetch's error
const token = z.string().regex(/^[\x21-\x7e]+$/);
const time = z.iso.datetime({ offset: true }).transform((value) => new Date(value));

const deviceSchema = z.object({
  device_code: token,
  user_code: z.string().regex(/^[\w-]{4,32}$/),
  verification_url: z.url({ protocol: /^https$/, hostname: /(^|\.)trakt\.tv$/ }),
  expires_in: z.number().int().positive(),
  interval: z.number().int().nonnegative(),
});

const tokenSchema = z
  .object({ access_token: token, refresh_token: token, expires_in: z.number().int().positive() })
  .transform(({ access_token, refresh_token, expires_in }): Tokens => ({
    accessToken: access_token,
    refreshToken: refresh_token,
    expiresAt: new Date(Date.now() + expires_in * 1000),
  }));

const refusalSchema = z.object({ error: z.literal('invalid_grant') });

const settingsSchema = z.object({ user: z.object({ username: z.string().min(1) }) });

const optionalTime = time.nullish();
const activitySchema = z.object({
  movies: z.object({ watched_at: optionalTime, rated_at: optionalTime }),
  episodes: z.object({ watched_at: optionalTime }),
  shows: z.object({ rated_at: optionalTime }),
});

const media = z.object({
  title: z.string(),
  year: z.number().int().nullish(),
  ids: z.object({ imdb: z.string().nullish(), tmdb: z.number().int().nullish() }),
});

/** A film or a show as Trakt names it. An id of another shape than the two services give counts as none. */
const named = ({ title, year, ids }: z.output<typeof media>, type: 'movie' | 'series') => ({
  name: title,
  year: year ?? undefined,
  type,
  imdbId: ids.imdb && /^tt\d+$/.test(ids.imdb) ? ids.imdb : undefined,
  tmdbId: ids.tmdb && ids.tmdb > 0 ? ids.tmdb : undefined,
});

const rating = z.number().int().min(1).max(10);
const episode = z.object({ season: z.number().int().nonnegative(), number: z.number().int().nonnegative() });

const moviePlaySchema = z
  .object({ watched_at: time, movie: media })
  .transform(({ watched_at, movie }) => ({ ...named(movie, 'movie'), plays: [{ watchedAt: watched_at }] }));

const episodePlaySchema = z
  .object({ watched_at: time, episode, show: media })
  .transform(({ watched_at, episode: { season, number }, show }) => ({
    ...named(show, 'series'),
    plays: [{ season, episode: number, watchedAt: watched_at }],
  }));

const movieRatingSchema = z
  .object({ rated_at: time, rating, movie: media })
  .transform(({ rated_at, rating, movie }) => ({ ...named(movie, 'movie'), rating: { rating, ratedAt: rated_at } }));

const showRatingSchema = z
  .object({ rated_at: time, rating, show: media })
  .transform(({ rated_at, rating, show }) => ({ ...named(show, 'series'), rating: { rating, ratedAt: rated_at } }));

const headers = ({ clientId }: TraktKeys, accessToken?: string) => ({
  'Content-Type': 'application/json',
  'User-Agent': 'stralgo',
  'trakt-api-key': clientId,
  'trakt-api-version': '2',
  ...(accessToken && { Authorization: `Bearer ${accessToken}` }),
});

/**
 * One request, "too many calls" waited out as the reply says, for `patience` seconds at most. No error here quotes what
 * was sent or answered.
 */
async function send(url: string, init: RequestInit, patience: number): Promise<Response> {
  const path = new URL(url).pathname;
  let waited = 0;
  for (let attempt = 1; ; attempt++) {
    let response: Response;
    try {
      response = await fetch(url, { ...init, redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS) });
    } catch {
      throw new Error(`Trakt ${path} did not answer`);
    }
    if (response.status !== 429 || attempt === ATTEMPTS) return response;
    const header = response.headers.get('retry-after');
    const wait = header === null ? 2 ** attempt : Number(header);
    if (!(waited + wait <= patience)) return response;
    waited += wait;
    await sleep(wait * 1000);
  }
}

async function parsed<T extends z.ZodType>(schema: T, path: string, response: Response): Promise<z.output<T>> {
  if (!response.ok) throw new TraktError(path, response.status);
  const result = schema.safeParse(await response.json().catch(() => undefined));
  // Zod's message names the field and never its value
  if (!result.success) throw new Error(`Trakt ${path} answered in another shape: ${z.prettifyError(result.error)}`);
  return result.data;
}

const post = (keys: TraktKeys, path: string, body: Record<string, string>, patience = PATIENCE_S.signIn) => {
  const sent = { ...body, client_id: keys.clientId, ...(keys.clientSecret && { client_secret: keys.clientSecret }) };
  return send(`${AUTH_URL}${path}`, { method: 'POST', headers: headers(keys), body: JSON.stringify(sent) }, patience);
};

const get = (keys: TraktKeys, accessToken: string, path: string, query: Record<string, string> = {}, patience = PATIENCE_S.read) =>
  send(`${API_URL}${path}?${new URLSearchParams(query)}`, { headers: headers(keys, accessToken) }, patience);

/** A new sign-in: the code for the person and where to enter it, and the code this device asks with. */
export async function startDevice(keys: TraktKeys) {
  const path = '/oauth/device/code';
  const { device_code, user_code, verification_url, expires_in, interval } = await parsed(
    deviceSchema,
    path,
    await post(keys, path, {}),
  );
  return { deviceCode: device_code, userCode: user_code, url: verification_url, expiresIn: expires_in, interval };
}

/** Whether the code was entered, asked once. An outage, or asking too soon, is waiting. */
export async function pollDevice(
  keys: TraktKeys,
  deviceCode: string,
): Promise<{ state: 'waiting' | 'refused' | 'expired' } | { state: 'done'; tokens: Tokens }> {
  const path = '/oauth/device/token';
  let response: Response;
  try {
    response = await post(keys, path, { code: deviceCode });
  } catch {
    return { state: 'waiting' };
  }
  const { status } = response;
  // 400 waiting, 418 refused by the person, 410 run out, 404 and 409 a code that is good no more
  if (status === 400 || status === 429 || status >= 500) return { state: 'waiting' };
  if (status === 418) return { state: 'refused' };
  if (status === 404 || status === 409 || status === 410) return { state: 'expired' };
  return { state: 'done', tokens: await parsed(tokenSchema, path, response) };
}

/**
 * Where the browser goes to approve a sign-in by redirect, which needs no secret: the challenge is the SHA-256 of the
 * verifier that the exchange sends (developer.trakt.tv/docs/pkce, 31 December 2026).
 */
export const authorizeUrl = ({ clientId }: TraktKeys, sent: { redirectUri: string; state: string; challenge: string }) =>
  `${AUTH_URL}/oauth/authorize?${new URLSearchParams({
    response_type: 'code',
    client_id: clientId,
    redirect_uri: sent.redirectUri,
    state: sent.state,
    code_challenge: sent.challenge,
    code_challenge_method: 'S256',
  })}`;

/** The tokens for the code that Trakt sent back. The secret is left out: the verifier stands for it. */
export async function exchangeCode({ clientId }: TraktKeys, sent: { code: string; verifier: string; redirectUri: string }): Promise<Tokens> {
  const path = '/oauth/token';
  const body = { grant_type: 'authorization_code', code: sent.code, code_verifier: sent.verifier, redirect_uri: sent.redirectUri };
  return parsed(tokenSchema, path, await post({ clientId }, path, body));
}

/**
 * New tokens for a refresh token, which is used up by it: the caller stores them before anything else. `null` when
 * Trakt refuses, and only a new sign-in helps.
 */
export async function renewTokens(keys: TraktKeys, refreshToken: string, redirectUri?: string | null): Promise<Tokens | null> {
  const path = '/oauth/token';
  const body = { grant_type: 'refresh_token', refresh_token: refreshToken, redirect_uri: redirectUri ?? DEVICE_REDIRECT_URI };
  const response = await post(keys, path, body, PATIENCE_S.renewal);
  if (response.status === 400 || response.status === 401) {
    if (refusalSchema.safeParse(await response.json().catch(() => undefined)).success) return null;
  }
  return parsed(tokenSchema, path, response);
}

/** The name of the account signed in. */
export async function accountName(keys: TraktKeys, accessToken: string): Promise<string> {
  const path = '/users/settings';
  return (await parsed(settingsSchema, path, await get(keys, accessToken, path, {}, PATIENCE_S.signIn))).user.username;
}

/** When a film or an episode was last watched, or a film or a show rated. */
export async function lastActivity(keys: TraktKeys, accessToken: string): Promise<Date | null> {
  const path = '/sync/last_activities';
  const { movies, episodes, shows } = await parsed(activitySchema, path, await get(keys, accessToken, path));
  const times = [movies.watched_at, movies.rated_at, episodes.watched_at, shows.rated_at].flatMap((at) => (at ? [at.getTime()] : []));
  return times.length ? new Date(Math.max(...times)) : null;
}

/** Every page of a list, as its headers count them. */
async function pages<T extends z.ZodType>(
  schema: T,
  keys: TraktKeys,
  accessToken: string,
  path: string,
  query: Record<string, string> = {},
): Promise<z.output<T>[]> {
  const all: z.output<T>[] = [];
  for (let page = 1; ; page++) {
    const response = await get(keys, accessToken, path, { ...query, page: String(page), limit: String(PAGE) });
    const entries = await parsed(z.array(schema), path, response);
    all.push(...entries);
    if (!entries.length || page >= Number(response.headers.get('x-pagination-page-count') ?? 1)) return all;
  }
}

/** The plays of films and of episodes from the day of `since` on, or all of them. */
export async function history(keys: TraktKeys, accessToken: string, since?: Date) {
  const query: Record<string, string> = since ? { start_at: since.toISOString().slice(0, 10) } : {};
  const movies = await pages(moviePlaySchema, keys, accessToken, '/users/me/history/movies', query);
  const episodes = await pages(episodePlaySchema, keys, accessToken, '/users/me/history/episodes', query);
  return [...movies, ...episodes];
}

/** Every rating of a film and of a show. */
export async function ratings(keys: TraktKeys, accessToken: string) {
  const movies = await pages(movieRatingSchema, keys, accessToken, '/users/me/ratings/movies');
  const shows = await pages(showRatingSchema, keys, accessToken, '/users/me/ratings/shows');
  return [...movies, ...shows];
}
