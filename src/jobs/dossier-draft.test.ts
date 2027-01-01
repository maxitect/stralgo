import { beforeEach, describe, expect, it, vi } from 'vitest';
import { writeManualAudience } from '../db/audiences.js';
import { addDossierVersion, readDossiers, type readTitleFacts } from '../db/dossiers.js';
import {
  curatorRuns,
  genres,
  librarySnapshots,
  tasteDossiers,
  titleCountries,
  titleGenres,
  titleOpinions,
  titles,
  viewers,
} from '../db/schema/index.js';
import { useTestDb } from '../db/test-db.js';
import { ensureViewers } from '../db/viewers.js';
import { params } from '../engine/params.js';
import type { ProfileInputs } from '../engine/profile.js';
import { dossierDraft } from './dossier-draft.js';
import { draftDossiers } from './dossier-text.js';

type Title = ProfileInputs['titles'][number];
type Item = NonNullable<Title['item']>;

const db = useTestDb();

const today = new Date('2026-12-01T00:00:00Z');
const daysAgo = (days: number) => new Date(today.getTime() - days * 86_400_000);
const id = (n: number) => `tt99${String(n).padStart(5, '0')}`;

const alex = { id: 1, slug: 'alex', name: 'Alex' };
const sam = { id: 2, slug: 'sam', name: 'Sam' };
const kim = { id: 3, slug: 'kim', name: 'Kim' };

const watched = { flaggedWatched: 1, timesWatched: 1, timeWatched: 1000 };
const rewatched = { flaggedWatched: 1, timesWatched: 3, timeWatched: 3000 };
const abandoned = { timeOffset: 200, timeWatched: 200 };

const item = (titleId: string, changes: Partial<Item> = {}): Item => ({
  titleId,
  stremioType: 'movie',
  removed: false,
  ctime: daysAgo(400),
  mtime: daysAgo(100),
  lastWatched: daysAgo(100),
  timeWatched: 0,
  timeOffset: 0,
  duration: 1000,
  overallTimeWatched: 0,
  timesWatched: 0,
  flaggedWatched: 0,
  videoId: null,
  watched: null,
  ...changes,
});

const title = (n: number, viewerIds: number[], changes: Partial<Item> = watched, rest: Partial<Title> = {}): Title => ({
  titleId: id(n),
  item: item(id(n), changes),
  snapshots: [],
  episodes: [],
  audience: { viewerIds, source: 'manual' },
  seen: [],
  vector: [1, 0],
  ...rest,
});

/** Stale, at the first episode of a ten-episode series. */
const droppedEarly = (n: number, viewerIds: number[]) =>
  title(
    n,
    viewerIds,
    { stremioType: 'series', videoId: `${id(n)}:1:1`, timeWatched: 100, timeOffset: 100 },
    {
      episodes: Array.from({ length: 10 }, (_, episode) => ({
        titleId: id(n),
        seasonNumber: 1,
        episodeNumber: episode + 1,
        airDate: '2020-01-01',
      })),
    },
  );

/** "Title 7" for `id(7)`, all sharing a genre and a country. */
const facts = (
  inputs: ProfileInputs,
  name = (n: number) => `Title ${n}`,
): Awaited<ReturnType<typeof readTitleFacts>> =>
  new Map(
    inputs.titles.map(({ titleId }) => [
      titleId,
      {
        name: name(Number(titleId.slice(4))),
        year: '2020',
        genres: ['Drama'],
        keywords: ['raw keyword'],
        people: [],
        countries: ['GB'],
      },
    ]),
  );

const household = (all: number[]): Title[] => [
  title(1, [alex.id], rewatched),
  title(2, all),
  title(3, [sam.id]),
  droppedEarly(4, [alex.id]),
  title(5, all, abandoned),
  // Nobody has confirmed this one
  title(6, all, watched, { audience: { viewerIds: all, source: 'guess' } }),
  title(7, all, {}, {}),
];

const bodies = (inputs: ProfileInputs, known = facts(inputs)) => draftDossiers(inputs, known, today);
const namesIn = (body: string) => [...new Set([...body.matchAll(/Title (\d+)/g)].map(([, n]) => Number(n)))].sort();

describe('draftDossiers', () => {
  const inputs: ProfileInputs = { viewers: [alex, sam], titles: household([alex.id, sam.id]) };

  it("names the viewer's heaviest exemplar, what is theirs alone and an early drop", () => {
    const [mine] = bodies(inputs);

    expect(mine!.viewerId).toBe(alex.id);
    expect(mine!.body).toContain('Liked, and watched without the others: Title 1 (2020).');
    expect(mine!.body).toContain('Liked most: Title 1 (2020), ');
    expect(mine!.body).toContain('Started and dropped early: Title 4 (2020).');
    expect(mine!.body).toContain('Did not take to: Title 5 (2020).');
    expect(mine!.body).toContain('which share the genre Drama; the country United Kingdom.');
    expect(mine!.body).not.toContain('raw keyword');
    expect(mine!.body).toContain('It rests on 6 titles watched, 0 ratings and 0 answers about people and kinds of title. That is little');
    // Sam's alone, and the one only saved to the library
    expect(namesIn(mine!.body)).not.toContain(3);
    expect(namesIn(mine!.body)).not.toContain(7);
  });

  it('names in the shared draft only titles confirmed to be every viewer’s', () => {
    const shared = bodies(inputs).at(-1)!;

    expect(shared.viewerId).toBeNull();
    expect(shared.body).toMatch(/^What Alex and Sam like together/);
    expect(namesIn(shared.body)).toEqual([2, 5]);
  });

  it('gives three viewers four subjects, and leaves a pair’s title out of the shared one', () => {
    const three = [alex.id, sam.id, kim.id];
    const found = bodies({
      viewers: [alex, sam, kim],
      titles: [...household(three), title(8, [alex.id, sam.id])],
    });

    expect(found.map(({ viewerId }) => viewerId)).toEqual([alex.id, sam.id, kim.id, null]);
    expect(namesIn(found.at(-1)!.body)).toEqual([2, 5]);
  });

  it('gives one viewer no shared subject and nothing marked as theirs alone', () => {
    const found = bodies({ viewers: [alex], titles: [title(1, [alex.id])] });

    expect(found).toHaveLength(1);
    expect(found[0]!.body).not.toContain('without the others');
  });

  it('says so when there is nothing to draw on', () => {
    expect(bodies({ viewers: [alex], titles: [] })[0]!.body).toBe(
      'Nothing in the history yet says what Alex likes.',
    );
  });

  it('calls groups overlapping rather than distinct', () => {
    const many = Array.from({ length: 12 }, (_, n) =>
      title(n + 1, [alex.id], watched, { vector: n % 2 ? [1, n / 100] : [n / 100, 1] }),
    );
    const [mine] = bodies({ viewers: [alex], titles: many });

    expect(mine!.body).toContain('They overlap, so read them together as one taste.');
  });

  it('describes no group of one title', () => {
    const apart = [[1, 0], [0, 1], [-1, 0], [0, -1]].map((vector, n) => title(n + 1, [alex.id], watched, { vector }));
    const [mine] = bodies({ viewers: [alex], titles: apart });

    // Four titles in three clusters: one pair, and two of one title
    const groups = mine!.body.split('\n\n').filter((paragraph) => paragraph.startsWith('Around'));
    expect(groups.map((group) => namesIn(group).length)).toEqual([2]);
  });

  describe('with answers', () => {
    const at = daysAgo(1);
    const said = (viewerId: number, opinion: 'favourite' | 'liked' | 'disliked' | 'not_interested' | 'interested') => ({
      viewerId,
      opinion,
      updatedAt: at,
    });
    const answered: ProfileInputs = {
      viewers: [alex, sam],
      titles: [
        ...household([alex.id, sam.id]),
        title(8, [alex.id], watched, { opinions: [said(alex.id, 'disliked'), said(sam.id, 'liked')] }),
        title(9, [alex.id], watched, { opinions: [said(alex.id, 'favourite'), said(sam.id, 'liked')] }),
        { titleId: id(10), snapshots: [], episodes: [], seen: [], vector: [1, 0], opinions: [said(alex.id, 'not_interested')] },
      ],
    };
    const tastes = {
      people: [{ viewerId: alex.id, personId: 5, name: 'Robin Vale', answer: 'love' as const, answeredAt: at }],
      concepts: [
        { viewerId: alex.id, concept: 'horror', name: 'Horror', answer: 'never' as const, answeredAt: at },
        { viewerId: alex.id, concept: 'romance', name: 'Romance', answer: 'less' as const, answeredAt: at },
        { viewerId: sam.id, concept: 'romance', name: 'Romance', answer: 'love' as const, answeredAt: at },
      ],
    };
    const [mine, sams, shared] = draftDossiers(answered, facts(answered), today, tastes).map(({ body }) => body);

    it('names a loved, a less and a never answer and a disliked title, and no raw keyword', () => {
      expect(mine).toContain('Never: horror.');
      expect(mine).toContain('Only rarely: romance.');
      expect(mine).toContain('Loves: Robin Vale.');
      expect(mine).toContain('All-time favourites: Title 9 (2020).');
      expect(mine).toContain('Said they did not like: Title 8 (2020).');
      expect(mine).toContain('Does not want to watch: Title 10 (2020).');
      expect(mine).toContain('3 ratings and 3 answers about people and kinds of title');
      expect(mine).not.toContain('raw keyword');
      expect(mine).not.toContain('Liked most: Title 8');
      expect(sams).not.toContain('Never: horror');
    });

    it('keeps one viewer’s answer apart from what the household likes', () => {
      expect(shared).toContain('Never, for at least one of them: horror.');
      expect(shared).toContain('Each of them said they liked: Title 9 (2020).');
      expect(shared).toContain('At least one of them did not like: Title 8 (2020).');
      expect(shared).not.toContain('All of them love');
      expect(shared).not.toContain('Robin Vale');
    });
  });

  it('keeps every draft within the length cap', () => {
    const many = Array.from({ length: 60 }, (_, n) => title(n + 1, [alex.id, sam.id]));
    const long = { viewers: [alex, sam], titles: many };
    const found = bodies(long, facts(long, (n) => `Title ${n} ${'x'.repeat(400)}`));

    for (const { body } of found) {
      expect(body.length).toBeLessThanOrEqual(params.dossier_max_chars);
      expect(body).toContain('Liked most: ');
    }
  });
});

describe('dossierDraft', () => {
  const names = ['tt9900001', 'tt9900002'];
  const rows = () => db.select().from(tasteDossiers).orderBy(tasteDossiers.id);

  beforeEach(async () => {
    vi.spyOn(console, 'log').mockImplementation(() => {});
    await db.insert(titles).values(names.map((imdbId) => ({ imdbId, name: `Name ${imdbId}`, type: 'movie' as const })));
    await db.insert(genres).values({ id: 18, name: 'Drama' });
    await db.insert(titleGenres).values(names.map((titleId) => ({ titleId, genreId: 18 })));
    await db.insert(titleCountries).values(names.map((titleId) => ({ titleId, countryCode: 'GB' })));
    await db.insert(librarySnapshots).values(
      names.map((titleId) => ({
        titleId,
        name: titleId,
        stremioType: 'movie',
        removed: false,
        temp: false,
        mtime: daysAgo(10),
        lastWatched: daysAgo(10),
        timeWatched: 1000,
        timeOffset: 0,
        duration: 1000,
        overallTimeWatched: 1000,
        timesWatched: 1,
        flaggedWatched: 1,
      })),
    );
  });

  it('writes version 1 once for each viewer and the household', async () => {
    await ensureViewers(db, { viewers: [alex, sam] });
    const ids = (await db.select().from(viewers)).map((viewer) => viewer.id);
    await writeManualAudience(db, names[0]!, ids);
    expect(await rows()).toHaveLength(0);

    expect(await dossierDraft(db, today)).toEqual({ rowsRead: 2, rowsWritten: 3, rowsSkipped: 0 });
    const first = await rows();
    expect(first.map(({ version, source }) => [version, source])).toEqual(Array(3).fill([1, 'draft']));
    expect(first.at(-1)!.viewerId).toBeNull();
    expect(first.at(-1)!.body).toContain(`Liked most: Name ${names[0]}.`);

    expect(await dossierDraft(db, today)).toEqual({ rowsRead: 2, rowsWritten: 0, rowsSkipped: 3 });
    expect(await rows()).toEqual(first);
  });

  it('writes one, and no shared one, for one viewer', async () => {
    await ensureViewers(db, { viewers: [alex] });
    await dossierDraft(db, today);
    await dossierDraft(db, today);

    expect(await rows()).toMatchObject([{ version: 1 }]);
    expect((await rows())[0]!.viewerId).not.toBeNull();
  });

  it('drafts the viewer added later, and the household, and leaves the others', async () => {
    await ensureViewers(db, { viewers: [alex] });
    await dossierDraft(db, today);
    const [alexes] = await rows();
    await ensureViewers(db, { viewers: [alex, sam] });
    expect(await dossierDraft(db, today)).toMatchObject({ rowsWritten: 2, rowsSkipped: 1 });

    expect((await readDossiers(db)).filter((row) => row.viewerId === alexes!.viewerId)).toEqual([alexes]);
  });

  describe('asked for again', () => {
    const only = async () => {
      await ensureViewers(db, { viewers: [alex] });
      return (await db.select().from(viewers))[0]!.id;
    };

    it('writes a new draft over a draft once the answers say something else, and none when they do not', async () => {
      const viewerId = await only();
      await dossierDraft(db, today, 'alex');
      expect(await dossierDraft(db, today, 'alex')).toMatchObject({ rowsWritten: 0 });
      await db.insert(titleOpinions).values({ titleId: names[0]!, viewerId, opinion: 'disliked', updatedAt: daysAgo(1) });
      expect(await dossierDraft(db, today, 'alex')).toMatchObject({ rowsWritten: 1 });

      const written = await rows();
      expect(written.map(({ version, source }) => [version, source])).toEqual([[1, 'draft'], [2, 'draft']]);
      expect(written[1]!.body).toContain(`Said they did not like: Name ${names[0]}.`);
    });

    it.each(['manual', 'curator', 'refresh'] as const)('never replaces a %s version', async (source) => {
      const viewerId = await only();
      await dossierDraft(db, today, 'alex');
      const [run] = await db.insert(curatorRuns).values({ status: 'succeeded', raw: '{}', startedAt: today, finishedAt: today }).returning();
      const curatorRunId = source === 'curator' ? run!.id : null;
      await addDossierVersion(db, { viewerId, body: 'Not a draft', note: 'changed', source, curatorRunId });
      await db.insert(titleOpinions).values({ titleId: names[0]!, viewerId, opinion: 'disliked', updatedAt: daysAgo(1) });

      expect(await dossierDraft(db, today, 'alex')).toMatchObject({ rowsWritten: 0 });
      expect((await rows()).map((row) => row.source)).toEqual(['draft', source]);
    });

    it('refuses a subject that is not one', async () => {
      await only();
      await expect(dossierDraft(db, today, 'us')).rejects.toThrow('no such viewer');
    });
  });

  it('does not add a draft to a subject that has a version', async () => {
    await ensureViewers(db, { viewers: [alex] });
    const [viewer] = await db.select().from(viewers);
    const edit = { viewerId: viewer!.id, body: 'By hand', note: '', source: 'manual' as const };
    await addDossierVersion(db, edit);

    expect(await addDossierVersion(db, { ...edit, source: 'draft' })).toBeUndefined();
    expect(await rows()).toHaveLength(1);
  });
});
