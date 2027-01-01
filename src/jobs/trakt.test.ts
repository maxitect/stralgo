import { readFileSync, writeFileSync } from 'node:fs';
import { mkdtemp } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { asc, eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { authSecret } from '../auth/test-session.js';
import { activeViewers } from '../db/labels.js';
import { listSources } from '../db/outside.js';
import {
  externalWatches,
  outsideItems,
  outsidePlays,
  outsideRatings,
  outsideSources,
  titleOpinions,
  titles,
  traktConnections,
} from '../db/schema/index.js';
import { useTestDb } from '../db/test-db.js';
import { connectTrakt, traktSource } from '../db/trakt.js';
import { ensureViewers } from '../db/viewers.js';
import { params } from '../engine/params.js';
import { SECRETS, standInTrakt, type StandInMedia } from '../sources/test-trakt.js';
import { externalIdsSchema, movieSchema } from '../sources/tmdb.js';
import { pollDevice } from '../sources/trakt.js';
import { outside } from './outside.js';

const db = useTestDb();

const FILM = 'tt9900001';
const SHOW = 'tt9900002';
const keys = { clientId: 'client-id' };
const viewers = [
  { slug: 'alex', name: 'Alex' },
  { slug: 'sam', name: 'Sam' },
];

const media = (title: string, imdb: string): StandInMedia => ({ title, year: 2001, ids: { imdb } });
const at = (n: number) => `2025-01-${String(n).padStart(2, '0')}T20:00:00.000Z`;
const play = (number: number) => ({ watched_at: at(number), episode: { season: 1, number }, show: media('A Series', SHOW) });

let trakt: ReturnType<typeof standInTrakt>;
let alex: number;
let sam: number;
let output: string[];
const tmdb = () => ({
  findByImdbId: vi.fn(),
  fetchExternalIds: vi.fn(),
  fetchMovie: vi.fn(),
  fetchSeries: vi.fn(),
  fetchSeasonList: vi.fn(),
  fetchSeasons: vi.fn(),
  fetchSeriesMeta: vi.fn(),
  searchMovies: vi.fn(),
  searchSeries: vi.fn(),
  searchPersons: vi.fn(),
});

async function connect(username: string, viewerId: number) {
  trakt.signsIn = username;
  trakt.device = 'done';
  const reply = await pollDevice(keys, SECRETS.device);
  if (reply.state !== 'done') throw new Error('not signed in');
  await connectTrakt(db, { viewerId, name: username, addedBy: null }, reply.tokens);
  trakt.calls.length = 0;
}

beforeEach(async () => {
  output = [];
  for (const level of ['log', 'warn', 'error'] as const) {
    vi.spyOn(console, level).mockImplementation((...args: unknown[]) => void output.push(args.join(' ')));
  }
  const config = join(await mkdtemp(join(tmpdir(), 'stralgo-trakt-')), 'config.json');
  writeFileSync(config, JSON.stringify({ viewers, region: 'GB' }));
  vi.stubEnv('CONFIG_PATH', config);
  vi.stubEnv('AUTH_SECRET', authSecret);
  vi.stubEnv('TRAKT_CLIENT_ID', keys.clientId);
  trakt = standInTrakt();
  vi.stubGlobal('fetch', trakt.fetch);
  await ensureViewers(db, { viewers });
  [alex, sam] = (await activeViewers(db)).map(({ id }) => id) as [number, number];
  await db.insert(titles).values([
    { imdbId: FILM, name: 'A Film', type: 'movie' },
    { imdbId: SHOW, name: 'A Series', type: 'series' },
  ]);
  const held = trakt.accounts.get('alex-at-trakt')!;
  held.movies.push({ watched_at: at(5), movie: media('A Film', FILM) });
  held.episodes.push(play(1), play(2), play(3));
  held.movieRatings.push({ rated_at: at(6), rating: 9, movie: media('A Film', FILM) });
  held.showRatings.push({ rated_at: at(7), rating: 3, show: media('A Series', SHOW) });
});

const counts = () =>
  Promise.all(
    [outsideSources, outsideItems, outsidePlays, outsideRatings, externalWatches, titleOpinions].map((table) => db.$count(table)),
  );
const connection = async () => (await db.select().from(traktConnections))[0]!;

describe('the job outside and a Trakt account', () => {
  it('reads history and ratings into items, plays, marks and answers', async () => {
    await connect('alex-at-trakt', alex);
    trakt.perPage = 2;
    await outside(db, tmdb());

    expect(await counts()).toEqual([1, 2, 4, 2, 2, 2]);
    expect((await db.select().from(outsidePlays).orderBy(asc(outsidePlays.watchedAt))).map(({ season, episode }) => [season, episode])).toEqual([
      [1, 1],
      [1, 2],
      [1, 3],
      [null, null],
    ]);
    expect((await db.select().from(titleOpinions).orderBy(asc(titleOpinions.updatedAt))).map(({ titleId, opinion }) => [titleId, opinion])).toEqual([
      [FILM, 'loved'],
      [SHOW, 'disliked'],
    ]);
    expect((await connection()).historyReadTo).toEqual(new Date(at(5)));
    expect(output.join('\n')).not.toContain('alex-at-trakt');
  });

  it('writes nothing the second time, and asks for the last activity alone', async () => {
    await connect('alex-at-trakt', alex);
    await outside(db, tmdb());
    const before = await counts();
    trakt.calls.length = 0;
    await outside(db, tmdb());
    expect(await counts()).toEqual(before);
    expect(trakt.paths()).toEqual(['/sync/last_activities']);
  });

  it('reads only from the latest play on when something is new', async () => {
    await connect('alex-at-trakt', alex);
    await outside(db, tmdb());
    const held = trakt.accounts.get('alex-at-trakt')!;
    held.episodes.push(play(9));
    held.activity = new Date(Date.now() + 1000).toISOString();
    trakt.calls.length = 0;
    await outside(db, tmdb());
    expect(await db.$count(outsidePlays)).toBe(5);
    const history = trakt.calls.filter((url) => url.pathname.startsWith('/users/me/history'));
    expect(history.map((url) => url.searchParams.get('start_at'))).toEqual(['2025-01-05', '2025-01-05']);
  });

  it('reads the history whole again after `outside_trakt_whole_read_days`, for plays of earlier days', async () => {
    await connect('alex-at-trakt', alex);
    await outside(db, tmdb());
    // A service that Trakt has just taken up: an old play, and the activity it names is no later than before
    trakt.accounts.get('alex-at-trakt')!.episodes.push({ ...play(4), watched_at: '2020-05-01T20:00:00.000Z' });
    await outside(db, tmdb());
    expect(await db.$count(outsidePlays)).toBe(4);
    await db.update(traktConnections).set({ wholeReadAt: new Date(Date.now() - params.outside_trakt_whole_read_days * 86_400_000) });
    await outside(db, tmdb());
    expect(await db.$count(outsidePlays)).toBe(5);
    expect((await connection()).historyReadTo).toEqual(new Date(at(5)));

    const before = await counts();
    await db.update(traktConnections).set({ wholeReadAt: new Date(0) });
    await outside(db, tmdb());
    expect(await counts()).toEqual(before);
  });

  it('takes a long history in parts of `outside_titles_a_run` titles', async () => {
    vi.stubEnv('TMDB_API_KEY', 'test-key');
    const films = params.outside_titles_a_run + 100;
    const held = trakt.accounts.get('alex-at-trakt')!;
    Object.assign(held, { movies: [], episodes: [], movieRatings: [], showRatings: [] });
    for (let n = 1; n <= films; n++) held.movies.push({ watched_at: at(1), movie: { title: `Film ${n}`, ids: { tmdb: n } } });
    const client = tmdb();
    client.fetchExternalIds.mockImplementation(async (_type: string, id: number) =>
      externalIdsSchema.parse({ id, imdb_id: `tt${String(id).padStart(7, '0')}` }),
    );
    const film = movieSchema.parse(JSON.parse(readFileSync('fixtures/tmdb/movie-116149.json', 'utf8')));
    client.fetchMovie.mockImplementation(async (id: number) => movieSchema.parse({ ...film, id }));
    const outcomes = async () => {
      const items = await db.select().from(outsideItems);
      return ['matched', 'waiting'].map((outcome) => items.filter((item) => item.outcome === outcome).length);
    };

    await connect('alex-at-trakt', alex);
    await outside(db, client);
    expect(await outcomes()).toEqual([params.outside_titles_a_run, 100]);
    await outside(db, client);
    expect(await outcomes()).toEqual([films, 0]);
  }, 120_000);

  it('applies a rating that changed at Trakt', async () => {
    await connect('alex-at-trakt', alex);
    await outside(db, tmdb());
    const held = trakt.accounts.get('alex-at-trakt')!;
    held.movieRatings[0] = { ...held.movieRatings[0]!, rating: 5, rated_at: new Date().toISOString() };
    held.activity = new Date(Date.now() + 1000).toISOString();
    await outside(db, tmdb());
    expect((await db.select().from(titleOpinions).where(eq(titleOpinions.titleId, FILM)))[0]!.opinion).toBe('fine');
  });

  it('renews a token that ends within a day, and stores what it was given', async () => {
    await connect('alex-at-trakt', alex);
    const before = await connection();
    await db.update(traktConnections).set({ expiresAt: new Date(Date.now() + 3_600_000) });
    await outside(db, tmdb());
    expect(trakt.paths()[0]).toBe('/oauth/token');
    const after = await connection();
    expect(after.refreshCiphertext).not.toEqual(before.refreshCiphertext);
    expect(after.expiresAt.getTime()).toBeGreaterThan(Date.now() + 6 * 86_400_000);
    // The one stored is the one Trakt takes: the old one was used up
    await db.update(traktConnections).set({ expiresAt: new Date() });
    await outside(db, tmdb());
    expect((await traktSource(db, alex))!.signInAgain).toBe(false);
  });

  it('renews once where two runs meet, and loses no account', async () => {
    await connect('alex-at-trakt', alex);
    await db.update(traktConnections).set({ expiresAt: new Date() });
    await Promise.all([outside(db, tmdb()), outside(db, tmdb())]);
    expect(trakt.paths().filter((path) => path === '/oauth/token')).toHaveLength(1);
    expect((await traktSource(db, alex))!.signInAgain).toBe(false);
    expect(await counts()).toEqual([1, 2, 4, 2, 2, 2]);
  });

  it('asks for a new sign-in where the renewed tokens never reached the database', async () => {
    await connect('alex-at-trakt', alex);
    const before = await connection();
    await db.update(traktConnections).set({ expiresAt: new Date() });
    await outside(db, tmdb());
    // As after a crash between the reply and the write: Trakt has used up the token that is stored
    await db.update(traktConnections).set({ ...before, expiresAt: new Date() });
    await outside(db, tmdb());
    expect((await traktSource(db, alex))!.signInAgain).toBe(true);
  });

  it('marks no account for a refusal that is not of its tokens', async () => {
    await connect('alex-at-trakt', alex);
    // Another run renews while this one reads: the token refused is the old one
    vi.stubGlobal('fetch', async () => {
      await db.update(traktConnections).set({ expiresAt: new Date(Date.now() + 6 * 86_400_000) });
      return new Response(null, { status: 401 });
    });
    await outside(db, tmdb());
    expect((await traktSource(db, alex))!.signInAgain).toBe(false);

    // The application is refused, not the account
    await db.update(traktConnections).set({ expiresAt: new Date() });
    vi.stubGlobal('fetch', async () => Response.json({ error: 'invalid_client' }, { status: 401 }));
    await outside(db, tmdb());
    expect((await traktSource(db, alex))!.signInAgain).toBe(false);
  });

  it('stops an account Trakt refuses, and reads the others', async () => {
    await connect('alex-at-trakt', alex);
    const other = trakt.add('sam-at-trakt');
    other.movies.push({ watched_at: at(2), movie: media('A Film', FILM) });
    await connect('sam-at-trakt', sam);
    trakt.accounts.get('alex-at-trakt')!.refused = true;
    await db.update(traktConnections).set({ expiresAt: new Date() });

    await expect(outside(db, tmdb())).resolves.toBeDefined();
    expect((await traktSource(db, alex))!.signInAgain).toBe(true);
    expect((await traktSource(db, sam))!.signInAgain).toBe(false);
    expect((await db.select().from(externalWatches)).map(({ viewerId }) => viewerId)).toEqual([sam]);
    trakt.calls.length = 0;
    await outside(db, tmdb());
    expect(trakt.paths()).toEqual(['/sync/last_activities']);
  });

  it('asks for a new sign-in once the access token is ended at Trakt', async () => {
    await connect('alex-at-trakt', alex);
    trakt.accounts.clear();
    await outside(db, tmdb());
    expect((await traktSource(db, alex))!.signInAgain).toBe(true);
  });

  it('keeps tokens that no other source’s id decrypts', async () => {
    await connect('alex-at-trakt', alex);
    trakt.add('sam-at-trakt');
    await connect('sam-at-trakt', sam);
    const [first, second] = await db.select().from(traktConnections).orderBy(asc(traktConnections.sourceId));
    const { accessNonce, accessCiphertext, accessAuthTag, refreshNonce, refreshCiphertext, refreshAuthTag } = first!;
    await db
      .update(traktConnections)
      .set({ accessNonce, accessCiphertext, accessAuthTag, refreshNonce, refreshCiphertext, refreshAuthTag })
      .where(eq(traktConnections.sourceId, second!.sourceId));
    await outside(db, tmdb());
    expect((await traktSource(db, sam))!.signInAgain).toBe(true);
    expect((await traktSource(db, alex))!.signInAgain).toBe(false);
  });

  it('marks nothing where `AUTH_SECRET` is missing', async () => {
    await connect('alex-at-trakt', alex);
    vi.stubEnv('AUTH_SECRET', undefined);
    await outside(db, tmdb());
    expect(output.join('\n')).toMatch('was not read');
    expect((await connection()).signInAgainSince).toBeNull();
    expect(trakt.calls).toHaveLength(0);
  });

  it('puts no token in its log when a read fails', async () => {
    await connect('alex-at-trakt', alex);
    vi.stubGlobal('fetch', async (input: URL, init?: RequestInit) =>
      new URL(input).pathname === '/sync/last_activities' || new URL(input).pathname.startsWith('/users')
        ? new Response('no', { status: 500 })
        : trakt.fetch(input, init),
    );
    await outside(db, tmdb());
    expect(output.join('\n')).toMatch('was not read');
    for (const secret of trakt.given) expect(output.join('\n')).not.toContain(secret);
  });

  it('asks Trakt nothing without the client id, and does not fail', async () => {
    await connect('alex-at-trakt', alex);
    vi.stubEnv('TRAKT_CLIENT_ID', '');
    await expect(outside(db, tmdb())).resolves.toBeDefined();
    expect(trakt.calls).toHaveLength(0);
    expect((await listSources(db, alex))[0]!.kind).toBe('trakt');
  });
});

describe('the connection', () => {
  it('is one a viewer, and another account is refused', async () => {
    await connect('alex-at-trakt', alex);
    const tokens = { accessToken: 'a', refreshToken: 'r', expiresAt: new Date() };
    expect(await connectTrakt(db, { viewerId: alex, name: 'someone-else', addedBy: null }, tokens)).toBe(false);
    await expect(db.insert(outsideSources).values({ kind: 'trakt', viewerId: alex, name: 'two' })).rejects.toMatchObject({
      cause: { constraint: 'outside_sources_trakt_unique' },
    });
    await db.insert(outsideSources).values({ kind: 'imdb_file', viewerId: alex, name: 'ratings.csv' });
    expect(await connectTrakt(db, { viewerId: alex, name: 'alex-at-trakt', addedBy: null }, tokens)).toBe(true);
    expect(await db.$count(traktConnections)).toBe(1);
  });

  it('holds tokens of the shape encryption gives, and goes with its source', async () => {
    await connect('alex-at-trakt', alex);
    await expect(db.update(traktConnections).set({ accessNonce: Buffer.from('short') })).rejects.toMatchObject({
      cause: { constraint: 'trakt_connections_encrypted' },
    });
    await db.delete(outsideSources);
    expect(await db.$count(traktConnections)).toBe(0);
  });
});
