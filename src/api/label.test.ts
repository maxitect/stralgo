import { eq } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { signedInApp } from '../auth/test-session.js';
import { configSchema } from '../config.js';
import {
  currentModel,
  embeddingModels,
  externalWatches,
  librarySnapshots,
  titleAudiences,
  titleAudienceViewers,
  titleEmbeddings,
  titles,
  viewers,
} from '../db/schema/index.js';
import { proposeAudience, useTestDb } from '../db/test-db.js';
import { ensureViewers } from '../db/viewers.js';
import { labelEntries } from './label-entries.js';
import { labelPageSchema } from './schema/label.js';

const db = useTestDb();

const token = 'c'.repeat(64);
const alex = { slug: 'alex', name: 'Alex' };
const sam = { slug: 'sam', name: 'Sam' };
const jo = { slug: 'jo', name: 'Jo' };

const watched = 'tt9900001';
const added = 'tt9900002';
const sampled = 'tt9900003';
const notImdb = 'kitsu:1';
const today = new Date(Date.UTC(2026, 5, 1));

const snapshot = (titleId: string, over: Partial<typeof librarySnapshots.$inferInsert>) => ({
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
  timesWatched: 0,
  flaggedWatched: 0,
  ...over,
});

async function app(configured: (typeof alex)[]) {
  const config = configSchema.parse({ viewers: configured, region: 'GB' });
  await ensureViewers(db, config);
  const hono = signedInApp({ token, config });
  return {
    get: () => hono.request('/api/label'),
    shell: () => hono.request('/label'),
    post: (body: unknown) =>
      hono.request('/api/label', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      }),
  };
}

const read = async (response: Response) => labelPageSchema.parse(await response.json());
/** Each entry of the page, by title id, in its list. */
async function page(configured = [alex, sam]) {
  const found = await read(await (await app(configured)).get());
  const byId = (entries: typeof found.labelled) => new Map(entries.map((entry) => [entry.titleId, entry]));
  return { ...found, unlabelled: byId(found.unlabelled), labelled: byId(found.labelled) };
}

async function stored() {
  const rows = await db.select().from(viewers);
  const slug = (id: number) => rows.find((viewer) => viewer.id === id)!.slug;
  return {
    audiences: (await db.select().from(titleAudiences)).map(({ titleId, source }) => `${titleId} ${source}`).sort(),
    members: (await db.select().from(titleAudienceViewers)).map((row) => `${row.titleId} ${slug(row.viewerId)}`).sort(),
    seen: (await db.select().from(externalWatches)).map((row) => `${row.titleId} ${slug(row.viewerId)}`).sort(),
  };
}
const nothing = { audiences: [], members: [], seen: [] };

/** Synthetic vectors, padded to the model's dimension. */
async function embed(vectors: Record<string, number[]>) {
  await db.insert(embeddingModels).values(currentModel).onConflictDoNothing();
  await db.insert(titleEmbeddings).values(
    Object.entries(vectors).map(([titleId, values]) => ({
      titleId,
      modelId: currentModel.id,
      embedding: [...values, ...Array<number>(currentModel.dimension - values.length).fill(0)],
      documentHash: 'synthetic',
    })),
  );
}

beforeEach(async () => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  await ensureViewers(db, { viewers: [alex, sam] });
  await db.insert(titles).values([
    { imdbId: watched, name: 'First Film', type: 'movie', releaseDate: '2001-02-03' },
    { imdbId: added, name: 'Second Series', type: 'series' },
    { imdbId: sampled, name: 'Third Film', type: 'movie' },
    { imdbId: notImdb, name: 'Not Listed', type: 'series' },
  ]);
  await db.insert(librarySnapshots).values([
    snapshot(watched, { flaggedWatched: 1, timesWatched: 1, lastWatched: new Date(Date.UTC(2026, 1, 2)) }),
    // Stremio sets `lastWatched` on items never played
    snapshot(added, { stremioType: 'series', lastWatched: new Date(Date.UTC(2026, 1, 3)) }),
    snapshot(sampled, { removed: true, timeOffset: 20, timeWatched: 20, duration: 100, lastWatched: new Date(Date.UTC(2026, 1, 4)) }),
    snapshot(notImdb, { stremioType: 'series' }),
  ]);
});

describe('label page', () => {
  it('lists every library title with an IMDb id and no manual audience, strongest engagement first', async () => {
    const viewerIds = (await db.select().from(viewers)).map(({ id }) => id);
    await proposeAudience(db, watched, viewerIds, 'auto', 0.9);
    const response = await (await app([alex, sam])).get();
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    const found = await read(response);
    expect(found.unlabelled.map(({ titleId }) => titleId)).toEqual([watched, sampled, added]);
    expect(found.labelled).toEqual([]);
    expect(JSON.stringify(found)).not.toContain(notImdb);
    expect(found.viewers).toEqual([alex, sam]);
  });

  it('shows the name, type, year, poster, engagement in words and last-watched date', async () => {
    const { unlabelled } = await page();
    expect(unlabelled.get(watched)).toMatchObject({
      name: 'First Film',
      type: 'movie',
      year: '2001',
      engagement: 'Watched',
      lastWatched: 'Feb 2, 2026',
      poster: `https://images.metahub.space/poster/medium/${watched}/img`,
    });
    expect(unlabelled.get(added)).toMatchObject({ engagement: 'Added, never played', type: 'series', lastWatched: null });
  });

  it('never sends the token', async () => {
    const hono = await app([alex, sam]);
    const shell = await hono.shell();
    expect(shell.status).toBe(200);
    expect(shell.headers.get('referrer-policy')).toBe('same-origin');
    expect(await shell.text()).not.toContain(token);
    expect(await (await hono.get()).text()).not.toContain(token);
  });

  it('shows a guess taken from the titles already labelled', async () => {
    await embed({ [watched]: [1, 0], [added]: [1, 0.1] });
    const { post } = await app([alex, sam]);
    await post({ title: watched, viewers: ['sam'] });
    expect((await page()).unlabelled.get(added)!.audience).toEqual(['sam']);
  });

  it('guesses every viewer with nothing to go by', async () => {
    expect((await page()).unlabelled.get(watched)!.audience).toEqual(['alex', 'sam']);
  });

  it('words a removed title that was never played', async () => {
    await db.insert(librarySnapshots).values(snapshot(added, { stremioType: 'series', removed: true }));
    const { unlabelled } = await labelEntries(db, today);
    expect(unlabelled.find((entry) => entry.titleId === added)).toMatchObject({
      engagement: 'Added then removed, never played',
      lastWatched: null,
    });
  });

  it('guesses from the vectors of the labelled titles, and gives a title with none every viewer', async () => {
    const [first, second] = await db.select().from(viewers).orderBy(viewers.position);
    await (await app([alex, sam])).post({ title: watched, viewers: ['sam'] });
    await embed({ [watched]: [1, 0], [added]: [1, 0.1] });
    const { unlabelled } = await labelEntries(db, today);
    expect(unlabelled.map(({ titleId, audience }) => [titleId, audience])).toEqual([
      [sampled, [first!.id, second!.id]],
      [added, [second!.id]],
    ]);
  });

  it('does not exist for one viewer', async () => {
    const single = await app([alex]);
    for (const response of [await single.shell(), await single.get(), await single.post({ title: watched, viewers: ['alex'] })]) {
      expect(response.status).toBe(404);
    }
    expect(await stored()).toEqual(nothing);
  });
});

describe('labelling', () => {
  it('stores a manual audience', async () => {
    const { post } = await app([alex, sam]);
    expect((await post({ title: watched, viewers: ['sam'] })).status).toBe(204);
    expect(await stored()).toEqual({ audiences: [`${watched} manual`], members: [`${watched} sam`], seen: [] });
    const after = await page();
    expect([...after.unlabelled.keys()]).toEqual([sampled, added]);
    expect(after.labelled.get(watched)).toMatchObject({ audience: ['sam'], engagement: 'Watched' });
  });

  it('stores both for two viewers, and once when one is named twice', async () => {
    const { post } = await app([alex, sam]);
    expect((await post({ title: watched, viewers: ['alex', 'sam', 'sam'] })).status).toBe(204);
    expect((await stored()).members).toEqual([`${watched} alex`, `${watched} sam`]);
  });

  it('stores two of three viewers', async () => {
    const { post } = await app([alex, sam, jo]);
    await post({ title: watched, viewers: ['alex', 'jo'] });
    expect((await stored()).members).toEqual([`${watched} alex`, `${watched} jo`]);
  });

  it('records Seen before for the audience, and replaces it on each answer', async () => {
    const { post } = await app([alex, sam]);
    const both = { title: watched, viewers: ['alex', 'sam'] };
    await post({ ...both, seen: true });
    expect((await stored()).seen).toEqual([`${watched} alex`, `${watched} sam`]);
    expect((await page()).labelled.get(watched)!.seen).toBe(true);

    await post({ title: watched, viewers: ['alex'], seen: true });
    expect((await stored()).seen).toEqual([`${watched} alex`]);

    await post(both);
    expect((await stored()).seen).toEqual([]);
  });

  it('does not tick the box for a mark of a viewer outside the audience', async () => {
    const { post } = await app([alex, sam]);
    await post({ title: watched, viewers: ['alex'], seen: false });
    const [found] = await db.select().from(viewers).where(eq(viewers.slug, 'sam'));
    await db.insert(externalWatches).values({ titleId: watched, viewerId: found!.id });
    expect((await page()).labelled.get(watched)).toMatchObject({ audience: ['alex'], seen: false });
  });

  it('saves a change of the box alone on a labelled title, with the audience it has now', async () => {
    const { post } = await app([alex, sam]);
    await post({ title: watched, viewers: ['sam'], seen: true });
    expect((await post({ title: watched })).status).toBe(204);
    expect(await stored()).toEqual({ audiences: [`${watched} manual`], members: [`${watched} sam`], seen: [] });
    await post({ title: watched, seen: true });
    expect(await stored()).toEqual({ audiences: [`${watched} manual`], members: [`${watched} sam`], seen: [`${watched} sam`] });
  });

  it.each([
    ['the box alone on a title with no label', { title: watched, seen: true }],
    ['an unknown slug', { title: watched, viewers: ['nobody'] }],
    ['an unknown slug beside a known one', { title: watched, viewers: ['sam', 'nobody'] }],
    ['an empty list', { title: watched, viewers: [] }],
    ['a title outside the library', { title: 'tt9999999', viewers: ['sam'] }],
    ['a non-IMDb id', { title: notImdb, viewers: ['sam'] }],
    ['no title', { viewers: ['sam'] }],
  ])('rejects %s and stores nothing', async (_, body) => {
    const { post } = await app([alex, sam]);
    expect((await post(body)).status).toBe(400);
    expect(await stored()).toEqual(nothing);
  });
});
