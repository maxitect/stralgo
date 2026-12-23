import { beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../addon/app.js';
import { configSchema } from '../config.js';
import { writeProposedAudience } from '../db/audiences.js';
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
import { useTestDb } from '../db/test-db.js';
import { ensureViewers } from '../db/viewers.js';
import { labelEntries } from './label-entries.js';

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
  await ensureViewers(config);
  const hono = createApp({ token, config });
  const path = `/${token}/admin/label`;
  return {
    get: () => hono.request(path),
    index: () => hono.request(`/${token}/admin/`),
    post: (fields: [string, string][], at = path) =>
      hono.request(at, { method: 'POST', body: new URLSearchParams(fields) }),
  };
}

/** Each entry of the page, by title id, split at the labelled list. */
function entries(html: string) {
  const [unlabelled = '', labelled = ''] = html.split('<h2 id="labelled">');
  const parse = (part: string) =>
    new Map([...part.matchAll(/<li id="(?:labelled-)?(tt\d+)">(.*?)<\/li>/gs)].map(([, id, body]) => [id!, body!]));
  return { unlabelled: parse(unlabelled), labelled: parse(labelled) };
}

const page = async (configured = [alex, sam]) => entries(await (await (await app(configured)).get()).text());
const buttons = (body: string) => [...body.matchAll(/<button[^>]*>([^<]+)<\/button>/g)].map(([, text]) => text);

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
  await ensureViewers({ viewers: [alex, sam] });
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
    snapshot(sampled, { removed: true, timeOffset: 20, duration: 100, lastWatched: new Date(Date.UTC(2026, 1, 4)) }),
    snapshot(notImdb, { stremioType: 'series' }),
  ]);
});

describe('label page', () => {
  it('lists every library title with an IMDb id and no manual audience, strongest engagement first', async () => {
    const viewerIds = (await db.select().from(viewers)).map(({ id }) => id);
    await writeProposedAudience(watched, viewerIds, 'auto', 0.9);
    await writeProposedAudience(added, viewerIds, 'guess');
    const response = await (await app([alex, sam])).get();
    expect(response.status).toBe(200);
    expect(response.headers.get('cache-control')).toBe('no-store');
    const html = await response.text();
    // The queue first, then the titles with no audience. An automatic label needs no answer
    expect([...entries(html).unlabelled.keys()]).toEqual([added, sampled]);
    expect([...entries(html).labelled.keys()]).toEqual([watched]);
    expect(html).toContain('<span id="remaining">2</span> to label');
    expect(html).not.toContain(notImdb);
  });

  it('shows the name, type, year, poster, engagement in words and last-watched date', async () => {
    const { unlabelled } = await page();
    expect(unlabelled.get(watched)).toContain('First Film');
    expect(unlabelled.get(watched)).toContain('Film · 2001');
    expect(unlabelled.get(watched)).toContain('<p>Watched</p><p>Last watched Feb 2, 2026</p>');
    expect(unlabelled.get(watched)).toContain(`src="https://images.metahub.space/poster/medium/${watched}/img"`);
    expect(unlabelled.get(watched)).toContain('loading="lazy"');
    expect(unlabelled.get(added)).toContain('<p>Added, never played</p>');
    expect(unlabelled.get(added)).toContain('Series');
    expect(unlabelled.get(added)).not.toContain('Last watched');
  });

  it('never sends the token to another host', async () => {
    const response = await (await app([alex, sam])).get();
    expect(response.headers.get('referrer-policy')).toBe('no-referrer');
    const html = await response.text();
    expect(html).toContain('<meta name="referrer" content="no-referrer"/>');
    for (const [image] of html.matchAll(/<img[^>]*>/g)) expect(image).toContain('referrerpolicy="no-referrer"');
    expect(html).not.toContain(token);
  });

  it('shows a guess taken from the titles already labelled', async () => {
    await embed({ [watched]: [1, 0], [added]: [1, 0.1] });
    const { post } = await app([alex, sam]);
    await post([['title', watched], ['only', 'sam']]);
    const { unlabelled } = await page();
    expect(unlabelled.get(added)).toContain('Guess: Sam');
    expect(unlabelled.get(added)).toContain('<button name="only" value="sam" class="on">');
  });

  it('highlights the guess', async () => {
    const { unlabelled } = await page();
    expect(unlabelled.get(watched)).toContain('<button name="everyone" value="yes" class="on">');
    expect(unlabelled.get(watched)).toContain('Guess: Everyone');
  });

  it('returns after a tap to the entry that takes its place', async () => {
    const { unlabelled } = await page();
    expect(unlabelled.get(watched)).toContain(`name="at" value="${sampled}"`);
    // The last entry returns to the one before it
    expect(unlabelled.get(added)).toContain(`name="at" value="${sampled}"`);
  });

  it('returns to a labelled entry in its own list, never to one still to label', async () => {
    const { post, get } = await app([alex, sam]);
    await post([['title', watched], ['only', 'sam']]);
    const html = await (await get()).text();
    expect(html).toContain(`<li id="labelled-${watched}">`);
    expect(html).not.toContain(`<li id="${watched}">`);
    expect(entries(html).labelled.get(watched)).toContain(`name="at" value="labelled-${watched}"`);
    const response = await post([['title', watched], ['only', 'alex'], ['at', `labelled-${watched}`]]);
    expect(response.headers.get('location')).toBe(`label#labelled-${watched}`);
  });

  it('escapes a title', async () => {
    await db.update(titles).set({ name: '<script>alert("x")</script>' });
    const html = await (await (await app([alex, sam])).get()).text();
    expect(html).not.toContain('<script');
    expect(html).toContain('&lt;script&gt;alert(&quot;x&quot;)&lt;/script&gt;');
  });

  it('words a removed title that was never played', async () => {
    await db.insert(librarySnapshots).values(snapshot(added, { stremioType: 'series', removed: true }));
    const { unlabelled } = await labelEntries(today);
    expect(unlabelled.find((entry) => entry.titleId === added)).toMatchObject({
      engagement: 'Added then removed, never played',
      lastWatched: null,
    });
  });

  it('guesses from the vectors of the labelled titles, and gives a title with none every viewer', async () => {
    const [first, second] = await db.select().from(viewers).orderBy(viewers.position);
    await (await app([alex, sam])).post([['title', watched], ['only', 'sam']]);
    await embed({ [watched]: [1, 0], [added]: [1, 0.1] });
    const { unlabelled } = await labelEntries(today);
    expect(unlabelled.map(({ titleId, audience }) => [titleId, audience])).toEqual([
      [sampled, [first!.id, second!.id]],
      [added, [second!.id]],
    ]);
  });

  it('has a button per viewer and Everyone', async () => {
    const { unlabelled } = await page();
    for (const body of unlabelled.values()) {
      expect(buttons(body)).toEqual(['Alex', 'Sam', 'Everyone']);
      expect(body).not.toContain('<fieldset>');
    }
  });

  it('adds checkboxes and Save for a third viewer', async () => {
    const { unlabelled } = await page([alex, sam, jo]);
    for (const body of unlabelled.values()) {
      expect(buttons(body)).toEqual(['Alex', 'Sam', 'Jo', 'Everyone', 'Save']);
      expect([...body.matchAll(/type="checkbox" name="viewer" value="(\w+)"/g)].map(([, slug]) => slug)).toEqual([
        'alex',
        'sam',
        'jo',
      ]);
    }
  });

  it('is linked from the navigation', async () => {
    expect(await (await (await app([alex, sam])).index()).text()).toContain('<a href="label">Label</a>');
  });

  it('does not exist for one viewer', async () => {
    const single = await app([alex]);
    for (const response of [await single.get(), await single.post([['title', watched], ['viewer', 'alex']])]) {
      expect(response.status).toBe(404);
      expect(await response.text()).toBe('');
    }
    expect(await (await single.index()).text()).not.toContain('Label</a>');
    expect(await stored()).toEqual(nothing);
  });
});

describe('labelling', () => {
  it('stores a manual audience and returns to the same place', async () => {
    const { post } = await app([alex, sam]);
    const response = await post([['title', watched], ['viewer', 'sam'], ['at', sampled]]);
    expect(response.status).toBe(303);
    expect(response.headers.get('location')).toBe(`label#${sampled}`);
    expect(await stored()).toEqual({ audiences: [`${watched} manual`], members: [`${watched} sam`], seen: [] });
    const after = await page();
    expect([...after.unlabelled.keys()]).toEqual([sampled, added]);
    expect(after.labelled.get(watched)).toContain('Labelled: Sam');
    expect(after.labelled.get(watched)).toContain('<p>Watched</p>');
    expect(after.labelled.get(watched)).toContain('<button name="only" value="sam" class="on">');
  });

  it.each([
    ['two viewers', [['viewer', 'alex'], ['viewer', 'sam']]],
    ['Everyone', [['everyone', 'yes']]],
  ] satisfies [string, [string, string][]][])('stores both for %s', async (_, fields) => {
    const { post } = await app([alex, sam]);
    expect((await post([['title', watched], ...fields])).status).toBe(303);
    expect((await stored()).members).toEqual([`${watched} alex`, `${watched} sam`]);
  });

  it("lets a viewer's button override the ticked boxes", async () => {
    const { post } = await app([alex, sam, jo]);
    await post([['title', watched], ['viewer', 'alex'], ['viewer', 'jo'], ['only', 'sam']]);
    expect((await stored()).members).toEqual([`${watched} sam`]);
  });

  it('records Seen before for the audience, and replaces it on each answer', async () => {
    const { post } = await app([alex, sam]);
    const answer: [string, string][] = [['title', watched], ['viewer', 'alex'], ['viewer', 'sam']];
    await post([...answer, ['seen', 'on']]);
    expect((await stored()).seen).toEqual([`${watched} alex`, `${watched} sam`]);
    expect((await page()).labelled.get(watched)).toContain('name="seen" checked=""');

    await post([['title', watched], ['only', 'alex'], ['seen', 'on']]);
    expect((await stored()).seen).toEqual([`${watched} alex`]);

    await post(answer);
    expect((await stored()).seen).toEqual([]);
  });

  it('saves a change of the box alone on a labelled title, with the audience it has now', async () => {
    const { post } = await app([alex, sam]);
    const keep: [string, string][] = [['title', watched], ['keep', 'yes']];
    await post([['title', watched], ['only', 'sam'], ['seen', 'on']]);
    const { unlabelled, labelled } = await page();
    expect(labelled.get(watched)).toContain('onchange=');
    expect(labelled.get(watched)).toContain('<button name="keep" value="yes" hidden="">');
    for (const body of unlabelled.values()) expect(body).not.toMatch(/onchange|name="keep"/);

    expect((await post(keep)).status).toBe(303);
    expect(await stored()).toEqual({ audiences: [`${watched} manual`], members: [`${watched} sam`], seen: [] });
    await post([...keep, ['seen', 'on']]);
    expect(await stored()).toEqual({ audiences: [`${watched} manual`], members: [`${watched} sam`], seen: [`${watched} sam`] });
  });

  it.each([
    ['the box alone on a title with no label', [['title', watched], ['keep', 'yes'], ['seen', 'on']]],
    ['an unknown slug', [['title', watched], ['viewer', 'nobody']]],
    ['an unknown slug beside a known one', [['title', watched], ['viewer', 'sam'], ['viewer', 'nobody']]],
    ['an empty list', [['title', watched]]],
    ['a title outside the library', [['title', 'tt9999999'], ['viewer', 'sam']]],
    ['a non-IMDb id', [['title', notImdb], ['viewer', 'sam']]],
    ['no title', [['viewer', 'sam']]],
  ] satisfies [string, [string, string][]][])('rejects %s and stores nothing', async (_, fields) => {
    const { post } = await app([alex, sam]);
    expect((await post(fields)).status).toBe(400);
    expect(await stored()).toEqual(nothing);
  });

  it('answers 404 under a wrong token', async () => {
    const { post } = await app([alex, sam]);
    const response = await post([['title', watched], ['viewer', 'sam']], `/${'d'.repeat(64)}/admin/label`);
    expect(response.status).toBe(404);
    expect(await stored()).toEqual(nothing);
  });
});

describe('the queue', () => {
  const ids = async () => (await db.select().from(viewers).orderBy(viewers.position)).map(({ id }) => id);

  it("lists a guess with its stored audience until one tap makes it manual", async () => {
    const [, samId] = await ids();
    await writeProposedAudience(added, [samId!], 'guess', 0.4);
    const { post, get } = await app([alex, sam]);
    const before = await (await get()).text();
    expect(before).toContain('<h2 id="queue">Queue (1)</h2>');
    expect(entries(before).unlabelled.get(added)).toContain('Guess: Sam');
    expect(entries(before).unlabelled.get(added)).toContain('<button name="only" value="sam" class="on">');

    expect((await post([['title', added], ['only', 'alex']])).status).toBe(303);
    expect((await stored()).audiences).toEqual([`${added} manual`]);
    const after = await (await get()).text();
    expect(after).not.toContain('<h2 id="queue">');
    expect(entries(after).unlabelled.has(added)).toBe(false);
    expect(entries(after).labelled.get(added)).toContain('Labelled: Alex');
  });

  it('returns after a tap to the next queued title', async () => {
    const viewerIds = await ids();
    await writeProposedAudience(watched, viewerIds, 'guess');
    await writeProposedAudience(added, viewerIds, 'guess');
    const { unlabelled } = await page();
    expect(unlabelled.get(watched)).toContain(`name="at" value="${added}"`);
    expect(unlabelled.get(added)).toContain(`name="at" value="${watched}"`);
  });

  it('refuses the box alone on a queued title', async () => {
    await writeProposedAudience(watched, await ids(), 'guess');
    const { post } = await app([alex, sam]);
    expect((await post([['title', watched], ['keep', 'yes'], ['seen', 'on']])).status).toBe(400);
    expect((await stored()).audiences).toEqual([`${watched} guess`]);
  });

  it('lists an automatic label as labelled, where the box confirms it', async () => {
    const [alexId] = await ids();
    await writeProposedAudience(watched, [alexId!], 'auto', 0.9);
    const { post } = await app([alex, sam]);
    expect((await page()).labelled.get(watched)).toContain('Automatic: Alex');
    expect((await post([['title', watched], ['keep', 'yes'], ['seen', 'on']])).status).toBe(303);
    expect(await stored()).toEqual({ audiences: [`${watched} manual`], members: [`${watched} alex`], seen: [`${watched} alex`] });
  });
});
