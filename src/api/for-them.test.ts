import { readdir, readFile } from 'node:fs/promises';
import { asc, eq, sql } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../addon/app.js';
import { authSecret, createAccount, sessionCookie } from '../auth/test-session.js';
import { configSchema } from '../config.js';
import { setAccountViewer } from '../db/accounts.js';
import { addDossierVersion } from '../db/dossiers.js';
import { takeRequests, waitingRequests } from '../db/job-requests.js';
import { activeViewers } from '../db/labels.js';
import {
  conceptTastes,
  librarySnapshots,
  recommendationItems,
  recommendationRuns,
  titleOpinions,
  titles,
  users,
  verdicts,
  versionVerdicts,
} from '../db/schema/index.js';
import { readWantedLikes } from '../db/stremio-likes.js';
import { useTestDb } from '../db/test-db.js';
import { readStandingVerdicts } from '../db/verdicts.js';
import { addVersionRun, readVersionAnswers } from '../db/versions.js';
import { ensureViewers } from '../db/viewers.js';
import { rateQuestionsSchema } from './schema/rate.js';
import { sessionSchema } from './schema/session.js';

const db = useTestDb();

const token = 'd'.repeat(64);
const alex = { slug: 'alex', name: 'Alex' };
const sam = { slug: 'sam', name: 'Sam' };
const [film, other] = ['tt9900001', 'tt9900002'] as const;

/** Alex and Sam have accounts, and Sam lets the admin answer for them. */
async function household(viewers = [alex, sam]) {
  const config = configSchema.parse({ viewers, region: 'GB' });
  await ensureViewers(db, config);
  const app = createApp({ token, config, authSecret });
  const ids = new Map((await activeViewers(db)).map(({ slug, id }) => [slug, id]));
  const admin = await createAccount('boss', 'admin');
  await createAccount('alex', 'user', ids.get('alex'));
  await createAccount('sam', 'user', ids.get('sam'));

  const call = async (who: string, path: string, body?: unknown) =>
    app.request(path, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { cookie: await sessionCookie(who), 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' },
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  const allow = async (value: boolean) => expect((await call('sam', '/api/let-admin', { allow: value })).status).toBe(204);
  await allow(true);
  const rate = (who: string, opinion: string | null, at = Date.now(), title: string = film) =>
    call(who, '/api/rate/sam', { title, opinion, at, everyLevel: true });
  const taste = (who: string, answer: string | null, at = Date.now()) =>
    call(who, '/api/tastes/sam', { subject: 'c:drama', answer, at, everyLevel: true });
  return { call, allow, rate, taste, admin, ids };
}

const played = (titleId: string, times = 1) => ({
  titleId,
  name: titleId,
  stremioType: 'movie',
  removed: false,
  temp: false,
  mtime: new Date(Date.UTC(2026, 0, 1)),
  timeWatched: 0,
  timeOffset: 0,
  duration: 0,
  overallTimeWatched: 0,
  timesWatched: times,
  flaggedWatched: times,
});
const stored = async () =>
  (await db.select().from(titleOpinions).orderBy(asc(titleOpinions.titleId))).map(({ opinion, givenBy }) => [opinion, givenBy]);
const tastes = async () => (await db.select().from(conceptTastes)).map(({ answer, givenBy }) => [answer, givenBy]);

beforeEach(async () => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  await db.insert(titles).values([
    { imdbId: film, name: 'First Film', type: 'movie' },
    { imdbId: other, name: 'Second Film', type: 'movie' },
  ]);
});

describe('what another said of a title', () => {
  it.each(['sam', 'boss'])('is told to %s only once the title has an answer for Sam', async (who) => {
    const { call, rate, ids } = await household();
    await db.insert(librarySnapshots).values(played(film));
    await db.insert(titleOpinions).values({ titleId: film, viewerId: ids.get('alex')!, opinion: 'favourite', updatedAt: new Date(0) });
    const asked = await (await call(who, '/api/rate/sam/questions?list=library')).text();
    expect(asked).toContain('"ratedBy":["Alex"]');
    const replies = await Promise.all(
      [`/api/rate/sam/title/${film}`, '/api/rate/sam/answers', '/api/rate/sam/questions?list=again', '/api/in-common?first=sam'].map(
        async (path) => (await call(who, path)).text(),
      ),
    );
    for (const text of [asked, ...replies]) expect(text).not.toMatch(/"favourite"|"others"/);
    expect(JSON.parse(replies.at(-1)!)).toMatchObject({ answered: 0 });
    expect(await (await rate(who, 'skip', 1)).json()).not.toHaveProperty('others');
    expect(await (await rate(who, 'liked')).json()).toMatchObject({ others: [{ name: 'Alex', opinion: 'favourite' }] });
  });

  it('is not told with a refusal', async () => {
    const { rate, ids } = await household();
    await db.insert(titleOpinions).values({ titleId: film, viewerId: ids.get('alex')!, opinion: 'favourite', updatedAt: new Date(0) });
    await rate('sam', 'liked');
    const refused = await rate('boss', 'loved');
    expect(refused.status).toBe(409);
    expect(await refused.text()).not.toContain('favourite');
  });
});

describe('an answer given for somebody', { timeout: 30_000 }, () => {
  it('holds who gave it, and one’s own holds nobody', async () => {
    const { call, rate, taste, admin } = await household();
    expect((await rate('boss', 'liked')).status).toBe(200);
    expect((await rate('sam', 'loved', Date.now(), other)).status).toBe(200);
    expect((await taste('boss', 'love')).status).toBe(200);
    expect(await stored()).toEqual([
      ['liked', admin],
      ['loved', null],
    ]);
    expect(await tastes()).toEqual([['love', admin]]);

    const listed = (await (await call('sam', '/api/rate/sam/answers')).json()) as { id: string; givenBy?: string }[];
    expect(listed.map(({ id, givenBy }) => [id, givenBy]).sort()).toEqual([
      [film, 'boss'],
      [other, undefined],
    ]);
    const said = (await (await call('sam', '/api/tastes/sam/answers')).json()) as { givenBy?: string }[];
    expect(said.map(({ givenBy }) => givenBy)).toEqual(['boss']);
  });

  it('gives way to their own, even one tapped before it and sent after', async () => {
    const { rate, taste, admin } = await household();
    const earlier = Date.now() - 60_000;
    await rate('boss', 'liked');
    await taste('boss', 'love');
    expect(await stored()).toEqual([['liked', admin]]);
    await rate('sam', 'disliked', earlier);
    await taste('sam', 'never', earlier);
    expect(await stored()).toEqual([['disliked', null]]);
    expect(await tastes()).toEqual([['never', null]]);
  });

  it('never replaces or takes back what they said themselves', async () => {
    const { rate, taste } = await household();
    await rate('sam', 'loved', Date.now() - 60_000);
    await taste('sam', 'favourite', Date.now() - 60_000);
    for (const response of [await rate('boss', 'disliked'), await taste('boss', 'never')]) {
      expect(response.status).toBe(409);
      expect(await response.json()).toEqual({ error: 'They have answered this themselves.' });
    }
    // The page took it back, so it has to hear that it stands
    expect((await rate('boss', null)).status).toBe(409);
    expect((await taste('boss', null)).status).toBe(409);
    expect(await stored()).toEqual([['loved', null]]);
    expect(await tastes()).toEqual([['favourite', null]]);
  });

  it('leaves an answer of theirs that arrives after it was undone', async () => {
    const { rate, taste } = await household();
    const earlier = Date.now() - 60_000;
    await rate('boss', 'liked');
    await taste('boss', 'love');
    await rate('boss', null);
    await taste('boss', null);
    // One of the giver's own that was still on its way stays undone
    await rate('boss', 'liked', earlier);
    expect(await stored()).toEqual([]);
    await rate('sam', 'loved', earlier);
    await taste('sam', 'favourite', earlier);
    expect(await stored()).toEqual([['loved', null]]);
    expect(await tastes()).toEqual([['favourite', null]]);
  });

  it('cannot undo their own “I didn’t watch this”', async () => {
    const { call, rate } = await household();
    await db.insert(librarySnapshots).values(played(film));
    await rate('sam', 'loved', Date.now() - 1000);
    const undo = (who: string) => call(who, '/api/rate/sam/not-watched/undo', { title: film });
    expect((await call('sam', '/api/rate/sam/not-watched', { title: film, viewers: ['alex'] })).status).toBe(200);
    expect((await undo('boss')).status).toBe(409);
    expect(await stored()).toEqual([]);
    expect((await undo('sam')).status).toBe(204);
    expect(await stored()).toEqual([['loved', null]]);
  });

  it('cannot take their rating with “I didn’t watch this”', async () => {
    const { call, rate } = await household();
    await db.insert(librarySnapshots).values(played(film));
    await rate('sam', 'loved');
    const response = await call('boss', '/api/rate/sam/not-watched', { title: film, viewers: ['alex'] });
    expect(response.status).toBe(409);
    expect(await stored()).toEqual([['loved', null]]);
  });

  it('is sent to Stremio as any other, and so is its undoing', async () => {
    const { rate, allow } = await household();
    const queued = async () => (await waitingRequests(db, 'mark-watched')).length;
    const wanted = async () => (await readWantedLikes(db)).map(({ titleId, status }) => [titleId, status]);
    await rate('boss', 'loved');
    expect([await queued(), await wanted()]).toEqual([1, [[film, 'loved']]]);
    await takeRequests(db, 'mark-watched');
    await rate('boss', null);
    expect([await queued(), await wanted()]).toEqual([1, []]);
    await takeRequests(db, 'mark-watched');

    // One that is refused asks for nothing
    await rate('sam', 'liked');
    await takeRequests(db, 'mark-watched');
    await rate('boss', 'loved');
    await allow(false);
    await rate('boss', null);
    expect([await queued(), await wanted()]).toEqual([0, [[film, 'liked']]]);
  });

  it('is taken back by the one who gave it', async () => {
    const { rate, taste } = await household();
    await rate('boss', 'liked');
    await taste('boss', 'love');
    await rate('boss', null);
    await taste('boss', null);
    expect(await stored()).toEqual([]);
    expect(await tastes()).toEqual([]);
  });

  it('is refused once the leave is taken back, and what was answered stays', async () => {
    const { allow, rate, taste, admin } = await household();
    await rate('boss', 'liked');
    const queued = Date.now();
    await allow(false);
    expect((await rate('boss', 'loved', queued, other)).status).toBe(403);
    expect((await taste('boss', 'love', queued)).status).toBe(403);
    expect((await rate('boss', null)).status).toBe(403);
    expect(await stored()).toEqual([['liked', admin]]);
    expect(await tastes()).toEqual([]);
  });

  it('does not stop them being asked about a title the other did not know', async () => {
    const { call, rate } = await household();
    await db.insert(librarySnapshots).values(played(film, 0));
    const asked = async (who: string) =>
      rateQuestionsSchema.parse(await (await call(who, '/api/rate/sam/questions?list=library')).json()).questions.map(({ id }) => id);
    await rate('boss', 'skip');
    expect(await asked('boss')).toEqual([]);
    expect(await asked('sam')).toEqual([film]);
  });

  it('does not stop them being asked on Home how a title was', async () => {
    const { call, rate } = await household();
    const now = new Date();
    await db.insert(librarySnapshots).values({ ...played(film), mtime: now, lastWatched: now });
    await call('sam', '/api/who', { title: film, viewers: ['sam'] });
    const asked = async (who: string) =>
      ((await (await call(who, '/api/who/sam')).json()) as { questions: { id: string; ask: string }[] }).questions.map(({ id, ask }) => [id, ask]);
    expect(await asked('boss')).toEqual([[film, 'how']]);
    await rate('boss', 'skip');
    expect(await asked('boss')).toEqual([]);
    expect(await asked('sam')).toEqual([[film, 'how']]);
    await rate('sam', 'skip');
    expect(await asked('sam')).toEqual([]);
  });

  it('holds the giver on a verdict, and their own verdict counts before it', async () => {
    const { call, admin, ids } = await household();
    const [run] = await db.insert(recommendationRuns).values({ engine: 'hybrid', outcome: 'succeeded' }).returning();
    await db.insert(recommendationItems).values({ runId: run!.id, rowId: 'for-sam-movie', rank: 1, titleId: film, reason: 'Reason' });
    await addVersionRun(db, 'chance', [{ viewerId: ids.get('sam')!, titleId: other, side: 'present' }]);
    const version = (await db.execute<{ id: number }>(sql`select id from version_runs`)).rows[0]!.id;
    for (const card of [`${run!.id}:${film}`, `v${version}:${other}`]) {
      expect((await call('boss', '/api/verdicts/sam', { card, verdict: 'yes', at: Date.now() })).status).toBe(200);
    }
    expect((await db.select().from(verdicts)).map(({ givenBy }) => givenBy)).toEqual([admin]);
    expect((await db.select().from(versionVerdicts)).map(({ givenBy }) => givenBy)).toEqual([admin]);

    // Tapped before the other's, and counted all the same
    await call('sam', '/api/verdicts/sam', { card: `${run!.id}:${film}`, verdict: 'no', at: Date.now() - 60_000 });
    const standing = async () => (await readStandingVerdicts(db)).map(({ verdict, givenBy }) => [verdict, givenBy]);
    expect(await standing()).toEqual([['no', null]]);

    // Taken back, theirs says nothing, and one given after it counts
    const version_ = `v${version}:${other}`;
    const answers = async () => (await readVersionAnswers(db, [ids.get('sam')!])).map(({ verdict }) => verdict);
    const now = Date.now();
    await call('sam', '/api/verdicts/sam', { card: version_, verdict: 'no', at: now - 60_000 });
    expect(await answers()).toEqual(['no']);
    for (const [who, verdict, at] of [
      ['sam', null, now + 0],
      ['boss', 'unknown', now + 20],
    ] as const) {
      await new Promise((resolve) => setTimeout(resolve, 25));
      for (const card of [`${run!.id}:${film}`, version_]) await call(who, '/api/verdicts/sam', { card, verdict, at });
      expect([await standing(), await answers()]).toEqual(who === 'sam' ? [[], []] : [[['unknown', admin]], ['unknown']]);
    }
  });

  it('keeps their dossier from the admin, leave or not', async () => {
    const { call, ids } = await household();
    await addDossierVersion(db, { viewerId: ids.get('sam')!, body: 'Likes films.', note: '', source: 'manual' });
    const summary = async (who: string) => ((await (await call(who, '/api/summary/sam')).json()) as { dossier: string | null }).dossier;
    expect(await summary('boss')).toBeNull();
    expect(await summary('sam')).not.toBeNull();
    expect(await (await call('boss', '/api/dossier')).text()).not.toContain('Likes films.');
  });

  it('is not open yet where they do not let the admin, who alone is told their names', async () => {
    const jo = { slug: 'jo', name: 'Jo' };
    const { call, allow, ids } = await household([alex, sam, jo]);
    const session = async (who: string) => sessionSchema.parse(await (await call(who, '/api/session')).json());
    const names = (viewers: { name: string }[]) => viewers.map(({ name }) => name);
    // Sam allows it, Alex does not, and Jo has no account
    const open = await session('boss');
    expect([names(open.viewers), open.closed]).toEqual([['Sam', 'Jo'], ['Alex']]);
    await allow(false);
    expect((await session('boss')).closed).toEqual(['Alex', 'Sam']);
    for (const who of ['alex', 'sam']) {
      const text = await (await call(who, '/api/session')).text();
      expect(JSON.parse(text)).not.toHaveProperty('closed');
      expect(text).not.toContain(who === 'sam' ? 'Alex' : 'Sam');
    }
    // An admin who is a viewer is not told of themselves
    await db.delete(users).where(eq(users.username, 'alex'));
    await setAccountViewer(db, (await db.select().from(users).where(eq(users.username, 'boss')))[0]!.id, ids.get('alex')!);
    expect((await session('boss')).closed).toEqual(['Sam']);
  });

  it('is nobody’s once the account that gave it is that viewer’s, and ends the leave', async () => {
    const { rate, admin, ids } = await household();
    await rate('boss', 'liked');
    const sams = (await db.select().from(users).where(eq(users.username, 'sam')))[0]!.id;
    await db.update(users).set({ viewerId: null }).where(eq(users.id, sams));
    expect(await setAccountViewer(db, admin, ids.get('sam')!)).toBe(true);
    expect(await stored()).toEqual([['liked', null]]);
    await setAccountViewer(db, sams, null);
    expect((await db.select().from(users).where(eq(users.id, sams)))[0]!.adminMayAnswer).toBe(false);
  });
});

describe('answers from before there was a giver', () => {
  const givers = async (rows: Promise<{ viewerId: number; givenBy: string | null }[]>) =>
    new Map((await rows).map(({ viewerId, givenBy }) => [viewerId, givenBy]));

  async function backfill() {
    const [file] = (await readdir('src/db/migrations')).filter((name) => name.endsWith('_given_answers_backfill.sql'));
    const text = await readFile(`src/db/migrations/${file}`, 'utf8');
    for (const statement of text.split('--> statement-breakpoint')) await db.execute(sql.raw(statement));
  }

  it('read as given by the admin where the viewer had no account, and else as their own', async () => {
    const config = configSchema.parse({ viewers: [alex, sam], region: 'GB' });
    await ensureViewers(db, config);
    const ids = new Map((await activeViewers(db)).map(({ slug, id }) => [slug, id]));
    const admin = await createAccount('boss', 'admin');
    await createAccount('alex', 'user', ids.get('alex'));
    for (const viewerId of ids.values()) {
      await db.insert(titleOpinions).values({ titleId: film, viewerId, opinion: 'liked' });
      await db.insert(conceptTastes).values({ viewerId, concept: 'drama', answer: 'love' });
    }

    await backfill();
    const expected = new Map([
      [ids.get('alex')!, null],
      [ids.get('sam')!, admin],
    ]);
    expect(await givers(db.select().from(titleOpinions))).toEqual(expected);
    expect(await givers(db.select().from(conceptTastes))).toEqual(expected);
    await backfill();
    expect(await givers(db.select().from(titleOpinions))).toEqual(expected);
  });

  it('read as the admin’s from between the two accounts, where the viewer got one later', async () => {
    await ensureViewers(db, configSchema.parse({ viewers: [alex, sam], region: 'GB' }));
    const ids = new Map((await activeViewers(db)).map(({ slug, id }) => [slug, id]));
    const day = (n: number) => new Date(Date.UTC(2026, 0, n));
    const admin = await createAccount('boss', 'admin', ids.get('alex'));
    await createAccount('sam', 'user', ids.get('sam'));
    await db.update(users).set({ createdAt: day(10) }).where(eq(users.id, admin));
    await db.update(users).set({ createdAt: day(20) }).where(eq(users.username, 'sam'));
    const concepts = ['drama', 'comedy', 'horror'];
    for (const viewerId of ids.values()) {
      await db.insert(conceptTastes).values(
        [5, 15, 25].map((n, i) => ({ viewerId, concept: concepts[i]!, answer: 'love' as const, answeredAt: day(n), confirmedAt: day(n) })),
      );
    }
    await backfill();
    const given = (await db.select().from(conceptTastes)).filter(({ givenBy }) => givenBy);
    expect(given.map(({ viewerId, concept, givenBy }) => [viewerId, concept, givenBy])).toEqual([[ids.get('sam'), 'comedy', admin]]);
  });
});
