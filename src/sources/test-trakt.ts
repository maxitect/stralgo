import { createHash } from 'node:crypto';

// For tests alone: a stand-in for Trakt, built from its documentation, with invented titles. The build leaves it out

export type StandInMedia = { title: string; year?: number; ids: { imdb?: string | null; tmdb?: number | null } };

type Account = {
  username: string;
  movies: { watched_at: string; movie: StandInMedia }[];
  episodes: { watched_at: string; episode: { season: number; number: number }; show: StandInMedia }[];
  movieRatings: { rated_at: string; rating: number; movie: StandInMedia }[];
  showRatings: { rated_at: string; rating: number; show: StandInMedia }[];
  activity: string;
  /** Its refresh token is taken no more. */
  refused: boolean;
};

export const SECRETS = { device: 'device-code-of-the-stand-in', clientSecret: 'client-secret-of-the-stand-in' };

const account = (username: string): Account => ({
  username,
  movies: [],
  episodes: [],
  movieRatings: [],
  showRatings: [],
  activity: '2025-01-01T00:00:00.000Z',
  refused: false,
});

/**
 * `fetch` answers as Trakt would. A sign-in approved is that of `signsIn`. `perPage` is the most a page holds, whatever
 * was asked, and `tooMany` the next calls refused for too many. `calls` are the paths asked for, with their queries.
 */
export function standInTrakt() {
  const state = {
    accounts: new Map([['alex-at-trakt', account('alex-at-trakt')]]),
    signsIn: 'alex-at-trakt',
    device: 'waiting' as 'waiting' | 'done' | 'refused' | 'expired',
    perPage: 250,
    interval: 0,
    tooMany: 0,
    calls: [] as URL[],
    /** The bodies posted to `/oauth/token`. */
    exchanges: [] as Record<string, string>[],
    /** The person approves at Trakt: the code Trakt sends back to `redirect_uri`, for the challenge of the address. */
    approve: (authorize: string) => {
      const query = new URL(authorize).searchParams;
      const code = `code-${approved.size + 1}-of-the-stand-in`;
      approved.set(code, { challenge: query.get('code_challenge')!, redirectUri: query.get('redirect_uri')!, username: state.signsIn });
      return code;
    },
    /** Every token given, none of which may be seen again outside the database. */
    given: [] as string[],
    add: (username: string) => {
      const added = account(username);
      state.accounts.set(username, added);
      return added;
    },
    paths: () => state.calls.map((url) => url.pathname),
    fetch: undefined as unknown as typeof globalThis.fetch,
  };
  const approved = new Map<string, { challenge: string; redirectUri: string; username: string }>();
  // A token names its account, and each is good once renewed no more
  const current = new Map<string, string>();
  let issued = 0;
  const tokens = (username: string) => {
    issued += 1;
    const [access, refresh] = [`access-${issued}-${username}`, `refresh-${issued}-${username}`];
    current.set(username, refresh);
    state.given.push(access, refresh);
    return Response.json({ access_token: access, refresh_token: refresh, expires_in: 604_800, token_type: 'bearer' });
  };

  state.fetch = async (input, init) => {
    const url = new URL(String(input));
    state.calls.push(url);
    if (state.tooMany) {
      state.tooMany -= 1;
      return new Response(null, { status: 429, headers: { 'retry-after': '0' } });
    }
    const body = init?.body ? (JSON.parse(String(init.body)) as Record<string, string>) : {};
    if (url.pathname === '/oauth/device/code') {
      return Response.json({
        device_code: SECRETS.device,
        user_code: 'ABCD1234',
        verification_url: 'https://auth.trakt.tv/activate',
        expires_in: 600,
        interval: state.interval,
      });
    }
    if (url.pathname === '/oauth/device/token') {
      if (state.device === 'done') return tokens(state.signsIn);
      return new Response(null, { status: { waiting: 400, refused: 418, expired: 410 }[state.device] });
    }
    if (url.pathname === '/oauth/token') {
      state.exchanges.push(body);
      if (body.grant_type === 'authorization_code') {
        const held = approved.get(body.code!);
        approved.delete(body.code!);
        const challenge = createHash('sha256').update(body.code_verifier ?? '').digest('base64url');
        if (held?.challenge !== challenge || held.redirectUri !== body.redirect_uri) {
          return Response.json({ error: 'invalid_grant' }, { status: 400 });
        }
        return tokens(held.username);
      }
      const username = [...current].find(([, refresh]) => refresh === body.refresh_token)?.[0];
      if (!username || state.accounts.get(username)!.refused) return Response.json({ error: 'invalid_grant' }, { status: 400 });
      return tokens(username);
    }
    const bearer = new Headers(init?.headers).get('authorization') ?? '';
    const held = state.accounts.get(bearer.replace(/^Bearer access-\d+-/, ''));
    if (!held) return new Response(null, { status: 401 });
    if (url.pathname === '/users/settings') return Response.json({ user: { username: held.username } });
    if (url.pathname === '/sync/last_activities') {
      return Response.json({
        movies: { watched_at: held.activity, rated_at: null },
        episodes: { watched_at: held.activity },
        shows: { rated_at: held.activity },
      });
    }
    const list = {
      '/users/me/history/movies': held.movies,
      '/users/me/history/episodes': held.episodes,
      '/users/me/ratings/movies': held.movieRatings,
      '/users/me/ratings/shows': held.showRatings,
    }[url.pathname] as { watched_at?: string }[] | undefined;
    if (!list) return new Response(null, { status: 404 });
    const since = url.searchParams.get('start_at');
    const entries = since ? list.filter((entry) => entry.watched_at! >= since) : list;
    const size = Math.min(state.perPage, Number(url.searchParams.get('limit')));
    const page = Number(url.searchParams.get('page'));
    return Response.json(entries.slice((page - 1) * size, page * size), {
      headers: { 'x-pagination-page-count': String(Math.max(Math.ceil(entries.length / size), 1)) },
    });
  };
  return state;
}
