import { mkdtemp, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { asc } from 'drizzle-orm';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../addon/app.js';
import { configSchema } from '../config.js';
import { writeManualAudience, writeProposedAudience } from '../db/audiences.js';
import { dismissForViewer, undoForViewer } from '../db/dismissals.js';
import { writeLabel } from '../db/labels.js';
import { deleteOpinion, writeOpinion } from '../db/opinions.js';
import {
  dismissals,
  externalWatches,
  imdbRatings,
  librarySnapshots,
  opinionDismissals,
  recommendationItems,
  recommendationRuns,
  titleOpinions,
  titles,
  viewers,
} from '../db/schema/index.js';
import { useTestDb } from '../db/test-db.js';
import { rowHeading } from './dismiss-entries.js';
import { searchTitles } from '../db/title-search.js';
import { ensureViewers } from '../db/viewers.js';
import { importLabels } from '../jobs/labels.js';

const db = useTestDb();

const token = 'd'.repeat(64);
const alex = { slug: 'alex', name: 'Alex' };
const sam = { slug: 'sam', name: 'Sam' };
const jo = { slug: 'jo', name: 'Jo' };
const [film, played] = ['tt9900001', 'tt9900002'] as const;

async function app(configured = [alex, sam]) {
  const config = configSchema.parse({ viewers: configured, region: 'GB' });
  await ensureViewers(config);
  const hono = createApp({ token, config });
  const path = `/${token}/admin/dismiss`;
  return {
    get: async (query = '') => (await hono.request(`${path}${query}`)).text(),
    post: (fields: [string, string][] | Record<string, string>) =>
      hono.request(path, { method: 'POST', body: new URLSearchParams(fields) }),
  };
}

const slugs = async () => new Map((await db.select().from(viewers)).map(({ id, slug }) => [id, slug]));

async function stored() {
  const slug = await slugs();
  const answers = await db.select().from(titleOpinions).orderBy(asc(titleOpinions.titleId), asc(titleOpinions.viewerId));
  const seen = await db.select().from(externalWatches).orderBy(asc(externalWatches.titleId), asc(externalWatches.viewerId));
  return {
    answers: answers.map((row) => `${row.titleId} ${slug.get(row.viewerId)} ${row.opinion}`),
    forUs: (await db.select().from(dismissals)).map((row) => row.titleId),
    seen: seen.map((row) => `${row.titleId} ${slug.get(row.viewerId)}`),
  };
}

const idOf = async (wanted: string) => [...(await slugs())].find(([, slug]) => slug === wanted)![0];

/** The time the undo button of the latest action of a kind sends. */
async function undoAt(page: string, what: string) {
  const entry = page.split('<h2 id="recent">')[1]!.split('<li>').find((part) => part.includes(`${what}: `));
  return /name="at" value="(\d+)"/.exec(entry!)![1]!;
}

beforeEach(async () => {
  vi.spyOn(console, 'log').mockImplementation(() => {});
  await ensureViewers({ viewers: [alex, sam] });
  await db.insert(titles).values([
    { imdbId: film, name: 'First Film', type: 'movie', releaseDate: '2001-02-03' },
    { imdbId: played, name: 'Second Film', type: 'movie' },
  ]);
  const snapshot = { stremioType: 'movie', removed: false, temp: false, mtime: new Date(Date.UTC(2026, 0, 1)), timeWatched: 0, timeOffset: 0, duration: 0, overallTimeWatched: 0 };
  await db
    .insert(librarySnapshots)
    .values({ ...snapshot, titleId: played, name: played, timesWatched: 1, flaggedWatched: 1, lastWatched: new Date(Date.UTC(2026, 1, 1)) });
});

describe('actions', () => {
  it('writes each action and takes it back', async () => {
    const page = await app();
    for (const fields of [{ not: 'alex' }, { us: 'yes' }, { everyone: 'yes' }] as Record<string, string>[]) {
      const response = await page.post({ title: film, ...fields });
      expect(response.status).toBe(303);
      expect(response.headers.get('location')).toBe(`dismiss#t-${film}`);
    }
    expect(await stored()).toEqual({
      answers: [`${film} alex not_interested`],
      forUs: [film],
      seen: [`${film} alex`, `${film} sam`],
    });

    let html = await page.get();
    expect((await page.post({ title: film, us: 'yes', at: await undoAt(html, 'Not for us') })).headers.get('location')).toBe(
      'dismiss#recent',
    );
    expect((await stored()).forUs).toEqual([]);
    await page.post({ title: film, seen: 'yes', at: await undoAt(html, 'Seen elsewhere') });
    await page.post({ title: film, not: 'alex', at: await undoAt(html, 'Not for Alex') });
    expect(await stored()).toEqual({ answers: [], forUs: [], seen: [] });
    html = await page.get();
    expect(html).toContain('None.');
    expect(await db.select().from(opinionDismissals)).toEqual([]);
  });

  it('answers a played library title as not liked, unless it is labelled for others', async () => {
    const page = await app();
    await page.post({ title: played, not: 'sam' });
    expect((await stored()).answers).toEqual([`${played} sam disliked`]);
    await writeManualAudience(played, [await idOf('sam')]);
    await page.post({ title: played, not: 'alex' });
    expect((await stored()).answers).toEqual([`${played} alex not_interested`, `${played} sam disliked`]);
  });

  it('takes a guessed audience for no label', async () => {
    const page = await app();
    await writeProposedAudience(played, [await idOf('sam')], 'guess');
    await page.post({ title: played, not: 'alex' });
    expect((await stored()).answers).toEqual([`${played} alex disliked`]);
  });

  it.each(['favourite', 'liked', 'disliked', 'not_interested'] as const)(
    'keeps an answer of %s, and does not offer to write over it',
    async (opinion) => {
      const page = await app();
      const before = { titleId: film, viewerId: await idOf('alex'), opinion, updatedAt: new Date(Date.UTC(2026, 0, 5)) };
      await writeOpinion(before);
      const html = await page.get('?q=first');
      expect(html).not.toContain('Not for Alex');
      expect(html).toContain('Not for Sam');
      expect((await page.post({ title: film, not: 'alex' })).status).toBe(303);
      expect(await db.select().from(titleOpinions)).toEqual([expect.objectContaining(before)]);
      expect(await db.select().from(opinionDismissals)).toEqual([]);
    },
  );

  it.each(['skip', 'interested'] as const)(
    'puts back an earlier %s of the Rate page, with its date, however often it was tapped',
    async (opinion) => {
      const page = await app();
      const before = { titleId: film, viewerId: await idOf('alex'), opinion, updatedAt: new Date(Date.UTC(2026, 0, 5)) };
      await writeOpinion(before);
      await page.post({ title: film, not: 'alex' });
      await page.post({ title: film, not: 'alex' });
      await page.post({ title: film, not: 'alex', at: await undoAt(await page.get(), 'Not for Alex') });
      expect(await db.select().from(titleOpinions)).toEqual([expect.objectContaining(before)]);
    },
  );

  it('does not put back an answer the Rate page has since taken back', async () => {
    const page = await app();
    const key = { titleId: film, viewerId: await idOf('alex') };
    await writeOpinion({ ...key, opinion: 'interested', updatedAt: new Date(Date.UTC(2026, 0, 5)) });
    await page.post({ title: film, not: 'alex' });
    const at = await undoAt(await page.get(), 'Not for Alex');
    // Tapped on a phone before the dismissal, so the dismissal's answer stays
    await deleteOpinion(key, new Date(Date.UTC(2026, 0, 6)));
    expect((await stored()).answers).toEqual([`${film} alex not_interested`]);
    await page.post({ title: film, not: 'alex', at });
    expect((await stored()).answers).toEqual([]);
  });

  it.each([
    ['Not for Alex', { not: 'alex' }],
    ['Seen elsewhere', { everyone: 'yes' }],
  ] as [string, Record<string, string>][])('takes back only the action its button named: %s', async (what, fields) => {
    const page = await app();
    const undo = 'not' in fields ? fields : { seen: 'yes' };
    await page.post({ title: film, ...fields });
    const old = await undoAt(await page.get(), what);
    await page.post({ title: film, ...undo, at: old });
    await new Promise((resolve) => setTimeout(resolve, 5));
    await page.post({ title: film, ...fields });
    const before = await stored();
    await page.post({ title: film, ...undo, at: old });
    expect(await stored()).toEqual(before);
    // The latest action can still be taken back
    expect(await page.get()).toContain(`${what}: `);
  });

  it.each([
    ['unlabelled, then labelled', false],
    ["labelled, then saved again", true],
  ])('keeps a mark made here when the title is %s on the Label page', async (_, labelled) => {
    const page = await app();
    const [alexId, samId] = [await idOf('alex'), await idOf('sam')];
    if (labelled) await writeLabel(played, [alexId], []);
    await page.post({ title: played, only: 'sam' });
    await writeLabel(played, [alexId], []);
    expect((await stored()).seen).toEqual([`${played} sam`]);
    await writeLabel(played, [alexId, samId], [samId]);
    // The Label page has said it too, so it is that page's mark now
    expect(await page.get()).toContain('None.');
  });

  it('keeps a mark made here through an identical import of the labels', async () => {
    const page = await app();
    await writeLabel(played, [await idOf('alex')], []);
    await page.post({ title: played, only: 'sam' });
    const file = join(await mkdtemp(join(tmpdir(), 'labels-')), 'labels.csv');
    await writeFile(file, `imdb_id,viewer,seen_before\n${played},alex,false\n`);
    await importLabels([file]);
    expect((await stored()).seen).toEqual([`${played} sam`]);
    expect(console.log).toHaveBeenCalledWith(expect.stringContaining('0 written'));
  });

  it('lists and takes back only the marks made here', async () => {
    const page = await app();
    const at = new Date(Date.UTC(2026, 0, 5));
    await db.insert(externalWatches).values({ titleId: film, viewerId: await idOf('alex'), createdAt: at });
    expect(await page.get()).toContain('None.');
    await db.insert(externalWatches).values({ titleId: film, viewerId: await idOf('sam'), createdAt: at, fromDismiss: true });
    await page.post({ title: film, seen: 'yes', at: String(at.getTime()) });
    expect((await stored()).seen).toEqual([`${film} alex`]);
  });

  it('leaves an answer given since on the Rate page', async () => {
    const page = await app();
    await page.post({ title: film, not: 'alex' });
    const at = await undoAt(await page.get(), 'Not for Alex');
    await writeOpinion({ titleId: film, viewerId: await idOf('alex'), opinion: 'favourite', updatedAt: new Date(Date.now() + 1) });
    expect(await page.get()).toContain('None.');
    await page.post({ title: film, not: 'alex', at });
    expect((await stored()).answers).toEqual([`${film} alex favourite`]);
  });

  it('takes back nothing from a page older than the latest action', async () => {
    const page = await app();
    await page.post({ title: film, us: 'yes' });
    const at = await undoAt(await page.get(), 'Not for us');
    await page.post({ title: film, us: 'yes', at });
    await new Promise((resolve) => setTimeout(resolve, 5));
    await page.post({ title: film, us: 'yes' });
    await page.post({ title: film, us: 'yes', at });
    expect((await stored()).forUs).toEqual([film]);
  });

  it('keeps a mark made on the Label page when the same is marked here and undone', async () => {
    const page = await app();
    await db.insert(externalWatches).values({ titleId: film, viewerId: await idOf('alex') });
    await page.post({ title: film, everyone: 'yes' });
    expect((await stored()).seen).toEqual([`${film} alex`, `${film} sam`]);
    await page.post({ title: film, seen: 'yes', at: await undoAt(await page.get(), 'Seen elsewhere') });
    expect((await stored()).seen).toEqual([`${film} alex`]);
  });

  it('refuses what is not configured or not a title, and writes nothing', async () => {
    const page = await app();
    const refused: Record<string, string>[] = [
      { title: film },
      { title: film, not: 'jo' },
      { title: film, only: 'jo' },
      { title: film, seen: 'yes' },
      { title: film, not: 'alex', us: 'yes' },
      { title: 'tt0000000', us: 'yes' },
      { title: film, us: 'yes', at: 'soon' },
      { title: film, us: 'yes', at: '8640000000000001' },
    ];
    for (const fields of refused) expect((await page.post(fields)).status, JSON.stringify(fields)).toBe(400);
    expect(await stored()).toEqual({ answers: [], forUs: [], seen: [] });
  });

  it('takes an audience ticked among three viewers', async () => {
    const page = await app([alex, sam, jo]);
    await page.post([['title', film], ['viewer', 'alex'], ['viewer', 'jo'], ['seen', 'yes']]);
    expect((await stored()).seen).toEqual([`${film} alex`, `${film} jo`]);
  });
});

describe('page', () => {
  it('follows the configured viewers', async () => {
    const two = await (await app()).get('?q=first');
    for (const label of ['Not for Alex', 'Not for Sam', 'Not for us', 'Seen elsewhere:', 'Everyone']) expect(two).toContain(label);
    expect(two).not.toContain(token);
    expect(two).not.toContain('type="checkbox"');

    const lone = await app([alex]);
    const one = await lone.get('?q=first');
    expect(one).toContain('Not for Alex');
    expect(one).toContain('Seen elsewhere');
    for (const label of ['Not for Sam', 'Not for us', 'Everyone', 'type="checkbox"']) expect(one).not.toContain(label);
    for (const fields of [{ us: 'yes' }, { not: 'sam' }, { only: 'sam' }] as Record<string, string>[]) {
      expect((await lone.post({ title: film, ...fields })).status).toBe(400);
    }
    expect(await stored()).toEqual({ answers: [], forUs: [], seen: [] });
    expect((await lone.post({ title: film, everyone: 'yes' })).status).toBe(303);
  });

  it('still takes back a "not for us" once one viewer is left, and names no viewer who is gone', async () => {
    const two = await app();
    await two.post({ title: film, us: 'yes' });
    await two.post({ title: film, not: 'sam' });
    await two.post({ title: played, only: 'sam' });
    const lone = await app([alex]);
    const html = await lone.get();
    expect(html).not.toContain('Sam');
    // Its status says nothing of it either, where the recent action still does
    expect((await lone.get('?q=first')).split('<h2 id="recent">')[0]).not.toContain('Not for us');
    expect((await lone.post({ title: film, us: 'yes', at: await undoAt(html, 'Not for us') })).status).toBe(303);
    expect((await stored()).forUs).toEqual([]);
  });

  it('heads a row of one type by the type, and a mixed row by its name alone', () => {
    const row = { name: 'Because You Watched', type: 'movie' as const, applies: true };
    expect(rowHeading({ ...row, id: 'because' })).toBe('Because You Watched');
    expect(rowHeading({ ...row, id: 'for-us-movie' })).toBe('Because You Watched: films');
    expect(rowHeading({ ...row, id: 'for-us-series', type: 'series' })).toBe('Because You Watched: series');
  });

  it('gives a viewer who is gone no place among the recent actions', async () => {
    const two = await app();
    await two.post({ title: film, us: 'yes' });
    const gone = await idOf('sam');
    await db
      .insert(titles)
      .values(Array.from({ length: 30 }, (_, i) => ({ imdbId: `tt99300${String(i).padStart(2, '0')}`, name: `Quill ${i}`, type: 'movie' as const })));
    await db.insert(externalWatches).values(
      Array.from({ length: 30 }, (_, i) => ({ titleId: `tt99300${String(i).padStart(2, '0')}`, viewerId: gone, fromDismiss: true, createdAt: new Date(Date.now() + i + 1) })),
    );
    expect(await (await app([alex])).get()).toContain('Not for us: ');
  });

  it('answers more taps at once than the pool has connections', async () => {
    const page = await app();
    const taps = Array.from({ length: 30 }, (_, i) => page.post({ title: i % 2 ? film : played, not: i % 4 < 2 ? 'alex' : 'sam' }));
    expect((await Promise.all(taps)).map(({ status }) => status)).toEqual(Array(30).fill(303));
    expect((await stored()).answers).toHaveLength(4);
  });

  it('takes turns between an undo here and a deletion on the Rate page', async () => {
    await app();
    const key = { titleId: film, viewerId: await idOf('alex') };
    for (let i = 0; i < 40; i++) {
      const at = new Date(Date.now() + i * 10);
      // An earlier answer, so that both sides have the record to write
      await writeOpinion({ ...key, opinion: 'interested', updatedAt: new Date(at.getTime() - 1) });
      await dismissForViewer(key, at);
      await Promise.all([undoForViewer(key, at), deleteOpinion(key, new Date(at.getTime() + 1))]);
    }
    expect((await stored()).answers).toEqual([]);
  });

  it('takes a search with a NUL or too long, cut', async () => {
    const page = await app();
    expect(await page.get('?q=fir%00st')).toContain('First Film');
    expect(await page.get(`?q=${'first'.padEnd(101, ' ')}x`)).toContain('First Film');
    expect(await page.get(`?q=${'z'.repeat(200)}`)).toContain(`value="${'z'.repeat(100)}"`);
    const response = await page.post({ title: film, us: 'yes', q: 'fir\0st' });
    expect(response.headers.get('location')).toBe(`dismiss?q=first#t-${film}`);
  });

  it('says nothing of a skip, and says when more titles match than it shows', async () => {
    const page = await app();
    await writeOpinion({ titleId: film, viewerId: await idOf('alex'), opinion: 'skip', updatedAt: new Date() });
    const html = await page.get('?q=first');
    expect(html).not.toContain('skipped');
    expect(html).toContain('Not for Alex');
    expect(html).not.toContain('More titles match');
    await db
      .insert(titles)
      .values(Array.from({ length: 31 }, (_, i) => ({ imdbId: `tt99200${String(i).padStart(2, '0')}`, name: `Quill ${i}`, type: 'movie' as const })));
    expect(await page.get('?q=quill')).toContain('More titles match');
  });

  it('shows the rows of the latest run, and comes back to the search after an action', async () => {
    const page = await app();
    const [run] = await db.insert(recommendationRuns).values({ engine: 'naive', outcome: 'succeeded' }).returning();
    await db.insert(recommendationItems).values({ runId: run!.id, rowId: 'for-us-movie', rank: 1, titleId: film, reason: 'why' });
    const html = await page.get();
    expect(html).toContain('For Us: films');
    expect(html).toContain('First Film');
    expect(html).not.toContain('Second Film');

    const response = await page.post({ title: film, us: 'yes', q: 'first & last' });
    expect(response.headers.get('location')).toBe(`dismiss?q=first+%26+last#t-${film}`);
    expect(await page.get('?q=zzz')).toContain('cannot be added here yet');
  });
});

describe('search', () => {
  const add = (names: string[]) =>
    db.insert(titles).values(names.map((name, index) => ({ imdbId: `tt99100${String(index).padStart(2, '0')}`, name, type: 'movie' as const })));
  const found = async (query: string) => {
    const ids = await searchTitles(query, 10);
    const names = new Map((await db.select().from(titles)).map((title) => [title.imdbId, title.name]));
    return ids.map((id) => names.get(id));
  };

  it('ignores case, accents, apostrophes and punctuation', async () => {
    await add(['Vélimar', 'Quill’s Lantern', 'Moth-Keeper', 'Ørnvik', 'Straße Æbel Œvre']);
    expect(await found('VELIMAR')).toEqual(['Vélimar']);
    expect(await found('véli')).toEqual(['Vélimar']);
    expect(await found('quills')).toEqual(['Quill’s Lantern']);
    expect(await found('quill`s')).toEqual(['Quill’s Lantern']);
    expect(await found('moth keeper')).toEqual(['Moth-Keeper']);
    expect(await found('ornvik')).toEqual(['Ørnvik']);
    expect(await found('strasse aebel oevre')).toEqual(['Straße Æbel Œvre']);
  });

  it('puts a short name first: itself, then the start, then a word, then the most votes', async () => {
    await add(['Azu', 'Zulmar', 'Tall Zu', 'Zu', 'Zulmar']);
    await db.insert(imdbRatings).values([
      { imdbId: 'tt9910000', averageRating: 7, voteCount: 900 },
      { imdbId: 'tt9910004', averageRating: 7, voteCount: 50 },
    ]);
    expect(await searchTitles('zu', 10)).toEqual(['tt9910003', 'tt9910004', 'tt9910001', 'tt9910002', 'tt9910000']);
  });

  it('finds nothing for a query of punctuation alone', async () => {
    expect(await found('!?')).toEqual([]);
    expect(await found('%')).toEqual([]);
  });
});

describe('the database', () => {
  it('keeps the two halves of an earlier answer together', async () => {
    const record = { titleId: film, viewerId: await idOf('alex'), createdAt: new Date() };
    await expect(db.insert(opinionDismissals).values({ ...record, previousOpinion: 'liked' })).rejects.toThrow();
    await db.insert(opinionDismissals).values(record);
  });
});
