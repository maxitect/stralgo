import { asc, eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { configSchema } from '../config.js';
import { writeManualAudience } from '../db/audiences.js';
import { writeOpinion } from '../db/opinions.js';
import {
  externalWatches,
  librarySnapshots,
  stremioDecisions,
  stremioLikes,
  stremioMarks,
  stremioReplacement,
  stremioRewrites,
  titles,
  viewers,
} from '../db/schema/index.js';
import { askReplacement, confirmReplacement, readReplacement } from '../db/stremio-replacement.js';
import { useTestDb } from '../db/test-db.js';
import { ensureViewers } from '../db/viewers.js';
import { markWatched, parseMarkArgs, type Switches } from './mark-watched.js';
import { sync } from './sync.js';

const db = useTestDb();

const KEY = 'key-of-the-household';
const DAY = 86_400_000;
// Long after the plays of the invented library
const NOW = new Date('2027-01-02T10:00:00.000Z');
const PLAYED = '2026-06-01T12:00:00.000Z';

type Status = 'watched' | 'liked' | 'loved' | null;
type Item = Record<string, unknown> & { _id: string; state: Record<string, unknown> };

const state = (over: Record<string, unknown> = {}) => ({
  lastWatched: PLAYED,
  timeWatched: 0,
  timeOffset: 0,
  overallTimeWatched: 0,
  timesWatched: 0,
  flaggedWatched: 0,
  duration: 0,
  video_id: null,
  watched: null,
  ...over,
});

const item = (id: string, stateOver: Record<string, unknown> = {}, over: Record<string, unknown> = {}): Item => ({
  _id: id,
  name: `Title ${id}`,
  type: 'movie',
  removed: false,
  temp: false,
  _ctime: '2026-05-01T12:00:00.000Z',
  _mtime: PLAYED,
  state: state(stateOver),
  ...over,
});

/** A film left part way: a fifth of it was played. */
const leftPartWay = { duration: 6_000_000, timeWatched: 1_200_000, overallTimeWatched: 1_200_000, timeOffset: 1_200_000 };

/** Stands in for Stremio's datastore and its likes, behind `fetch`. */
function stremio(initial: Item[] = [], initialStatuses: Record<string, Status> = {}) {
  const items = new Map(initial.map((one) => [one._id, structuredClone(one)]));
  const statuses = new Map<string, Status>(Object.entries(initialStatuses));
  const puts: Item[] = [];
  const sent: [string, Status][] = [];
  const faults: { onLibrary?: () => void } = {};
  vi.stubGlobal('fetch', async (address: string, init?: { body?: string }) => {
    const url = new URL(address);
    if (url.hostname === 'likes.stremio.com') {
      if (url.pathname === '/api/get_status') return Response.json({ status: statuses.get(url.searchParams.get('mediaId')!) ?? null });
      const { mediaId, status } = JSON.parse(init!.body!);
      statuses.set(mediaId, status);
      sent.push([mediaId, status]);
      return Response.json({ message: 'ok' });
    }
    expect(url.hostname).toBe('api.strem.io');
    const body = JSON.parse(init!.body!) as { all?: boolean; ids?: string[]; changes?: Item[] };
    if (url.pathname.endsWith('datastoreGet')) {
      const found = structuredClone([...items.values()].filter((one) => body.all || body.ids!.includes(one._id)));
      // A device writes once the whole library has been read
      if (body.all) faults.onLibrary?.();
      return Response.json({ result: found });
    }
    for (const one of body.changes!) {
      puts.push(one);
      items.set(one._id, one);
    }
    return Response.json({ result: { success: true } });
  });
  const change = (id: string, stateOver: Record<string, unknown>, over: Record<string, unknown> = {}) => {
    const one = items.get(id)!;
    items.set(id, { ...one, ...over, state: { ...one.state, ...stateOver } });
  };
  return { items, statuses, puts, sent, faults, change, state: (id: string) => items.get(id)!.state };
}

let alex: number;
let sam: number;
let clock = 0;

type Opinion = Parameters<typeof writeOpinion>[0]['opinion'];

/** Each answer is later than the one before. */
async function answer(id: string, opinion: Opinion, viewerId = alex, at?: Date) {
  await db.insert(titles).values({ imdbId: id, name: `Title ${id}`, type: id.startsWith('tt88') ? 'series' : 'movie' }).onConflictDoNothing();
  clock += 1000;
  await writeOpinion({ titleId: id, viewerId, opinion, updatedAt: at ?? new Date(NOW.getTime() - DAY + clock) });
}

const both: Switches = async () => ({ marks: { on: true, by: 'app' }, likes: { on: true, by: 'app' } });
const run = (at = NOW, switches = both, options: Parameters<typeof markWatched>[1] = {}) =>
  markWatched(switches, options, undefined, () => at);
/** Twice, as a mark that is taken back leaves the rest to the next run. */
const settle = async (at = NOW) => {
  await run(at);
  await run(at);
};

async function switchOn(at = NOW) {
  await askReplacement(at);
  await run(at, both, { count: true });
  expect(await confirmReplacement(at, new Date(at.getTime() - 60_000))).toBe(true);
}

const rewrites = () => db.select().from(stremioRewrites).orderBy(asc(stremioRewrites.id));
const snapshots = () => db.select().from(librarySnapshots).orderBy(asc(librarySnapshots.id));

async function household(...slugs: string[]) {
  await ensureViewers(configSchema.parse({ viewers: slugs.map((slug) => ({ slug, name: slug })), region: 'GB' }));
  [alex, sam] = (await db.select().from(viewers).orderBy(asc(viewers.id))).map(({ id }) => id) as [number, number];
}

beforeEach(async () => {
  vi.stubEnv('STREMIO_AUTH_KEY', KEY);
  vi.stubEnv('AUTH_SECRET', 'a-secret-of-thirty-two-characters-or-more');
  clock = 0;
  for (const level of ['log', 'warn', 'error'] as const) vi.spyOn(console, level).mockImplementation(() => {});
  await household('alex', 'sam');
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

const ANSWERS = ['favourite', 'loved', 'liked', 'fine', 'disliked', 'interested', 'not_interested'] as const;
const likeFor = (opinion: (typeof ANSWERS)[number]) =>
  opinion === 'favourite' || opinion === 'loved' ? 'loved' : opinion === 'liked' ? 'liked' : null;
const seen = (opinion: (typeof ANSWERS)[number]) => opinion !== 'interested' && opinion !== 'not_interested';

describe('the answer here wins (AC1)', () => {
  it.each(ANSWERS.flatMap((from) => ANSWERS.filter((to) => to !== from).map((to) => [from, to] as const)))(
    'carries %s changed to %s over what was set in Stremio',
    async (from, to) => {
      const id = 'tt9900001';
      // Marked and loved by hand
      const account = stremio([item(id, { timesWatched: 1 })], { [id]: 'loved' });
      await sync();
      await switchOn();
      await answer(id, from);
      await settle();
      expect(account.statuses.get(id) ?? null).toBe(likeFor(from));
      expect(account.state(id).timesWatched).toBe(seen(from) ? 1 : 0);

      // Set otherwise in Stremio, which the changed answer goes over
      account.statuses.set(id, likeFor(to) === 'liked' ? 'loved' : 'liked');
      account.change(id, { timesWatched: seen(to) ? 0 : 1 });
      await answer(id, to);
      await settle();
      expect(account.statuses.get(id) ?? null).toBe(likeFor(to));
      expect(account.state(id).timesWatched).toBe(seen(to) ? 1 : 0);
    },
  );

  it('leaves everything as it was while the switch is off', async () => {
    const account = stremio([item('tt9900001', { timesWatched: 1 }), item('tt9900002', leftPartWay)], {
      tt9900001: 'loved',
      tt9900002: 'liked',
    });
    await sync();
    await answer('tt9900001', 'not_interested');
    await answer('tt9900002', 'disliked');
    await settle();
    expect([account.puts, account.sent]).toEqual([[], []]);
    expect(await rewrites()).toEqual([]);
  });

  it('never touches a title without an answer, or one that is only not sure', async () => {
    const account = stremio([item('tt9900001', { timesWatched: 1 }), item('tt9900002', leftPartWay)], {
      tt9900001: 'loved',
      tt9900002: 'liked',
    });
    await sync();
    await answer('tt9900002', 'skip');
    await switchOn();
    await settle();
    expect([account.puts, account.sent]).toEqual([[], []]);
  });
});

describe('nothing that was played is lost (AC2)', () => {
  const unknown = (one: Item): Item => ({ ...one, somethingNew: { a: [1, 2] }, state: { ...one.state, later: 'kept' } });

  it('marks a film left part way, and changes its count and position alone', async () => {
    const film = unknown(item('tt9900001', leftPartWay));
    const account = stremio([film]);
    await sync();
    const stored = await snapshots();
    await answer('tt9900001', 'disliked');
    await switchOn();
    await run();

    expect(account.items.get('tt9900001')).toEqual({
      ...film,
      _mtime: NOW.toISOString(),
      state: { ...film.state, timesWatched: 1, timeOffset: 0 },
    });
    await sync();
    expect(await snapshots()).toEqual(stored);
  });

  it('marks a film that was only looked at', async () => {
    const look = { duration: 6_000_000, timeWatched: 60_000, overallTimeWatched: 60_000, timeOffset: 60_000 };
    const account = stremio([item('tt9900001', look, { removed: true })]);
    await sync();
    await answer('tt9900001', 'loved');
    await run(NOW, both);
    expect(account.puts).toEqual([]);
    await switchOn();
    await run();
    expect(account.state('tt9900001')).toMatchObject({ timesWatched: 1, timeOffset: 0, timeWatched: 60_000, lastWatched: PLAYED });
  });

  it('takes a mark away and keeps the plays, and writes a series’ like alone', async () => {
    const film = unknown(item('tt9900001', { ...leftPartWay, timesWatched: 1, video_id: 'tt9900001' }));
    const series = unknown(
      item('tt8800001', { ...leftPartWay, timesWatched: 1, watched: 'tt8800001:1:2:2:eJxjBgAAA', flaggedWatched: 1 }, { type: 'series' }),
    );
    const account = stremio([film, series], { tt9900001: 'liked', tt8800001: 'loved' });
    await sync();
    const stored = await snapshots();
    await answer('tt9900001', 'not_interested');
    await answer('tt8800001', 'fine');
    await switchOn();
    await run();

    expect(account.items.get('tt9900001')).toEqual({ ...film, _mtime: NOW.toISOString(), state: { ...film.state, timesWatched: 0 } });
    expect(account.items.get('tt8800001')).toEqual(series);
    expect(account.puts.map((one) => one._id)).toEqual(['tt9900001']);
    expect(account.sent).toEqual([
      ['tt8800001', null],
      ['tt9900001', null],
    ]);
    // What the household did is what stays stored
    await sync();
    expect(await snapshots()).toEqual(stored);
  });

  it('never takes a count away that a play stands behind', async () => {
    const finished = { duration: 6_000_000, timeWatched: 5_900_000, overallTimeWatched: 5_900_000, timesWatched: 1 };
    const account = stremio([item('tt9900001', { ...finished, flaggedWatched: 1 }), item('tt9900002', finished)]);
    await sync();
    await answer('tt9900001', 'not_interested');
    await answer('tt9900002', 'interested');
    await switchOn();
    await settle();
    expect(account.puts).toEqual([]);
  });

  it.each([
    ['after the answer', new Date(NOW.getTime() - 3_600_000).toISOString(), new Date(NOW.getTime() - DAY)],
    ['in the last two weeks', new Date(NOW.getTime() - 3 * DAY).toISOString(), new Date(NOW.getTime() - DAY)],
    ['after an old answer', '2026-08-01T12:00:00.000Z', new Date('2026-07-01T12:00:00.000Z')],
  ])('leaves a film alone that was played %s', async (_, lastWatched, answeredAt) => {
    const account = stremio([
      item('tt9900001', { ...leftPartWay, lastWatched }),
      item('tt9900002', { ...leftPartWay, timesWatched: 1, lastWatched }),
    ]);
    await sync();
    await answer('tt9900001', 'liked', alex, answeredAt);
    await answer('tt9900002', 'not_interested', alex, answeredAt);
    await switchOn();
    await settle();
    expect(account.puts).toEqual([]);
  });

  it('keeps what a device changed after the library was read', async () => {
    const account = stremio([item('tt9900001', leftPartWay), item('tt9900002', leftPartWay)]);
    await sync();
    await answer('tt9900001', 'liked');
    await answer('tt9900002', 'liked');
    await switchOn();
    account.faults.onLibrary = () => {
      // Played again a moment ago, and put into the library on a television
      account.change('tt9900001', { lastWatched: NOW.toISOString(), timeOffset: 3_000_000 });
      account.change('tt9900002', { noNotif: true }, { removed: true });
    };
    await run();

    expect(account.puts.map((one) => one._id)).toEqual(['tt9900002']);
    expect(account.items.get('tt9900002')).toMatchObject({ removed: true, state: { noNotif: true, timesWatched: 1 } });
    expect(account.state('tt9900001')).toMatchObject({ timeOffset: 3_000_000, timesWatched: 0 });
  });

  it('reads a play after a replaced mark as the household’s own, without the mark', async () => {
    const account = stremio([item('tt9900001', leftPartWay)]);
    await sync();
    await answer('tt9900001', 'liked');
    await switchOn();
    await run();
    account.change('tt9900001', { lastWatched: '2027-01-03T10:00:00.000Z', timeOffset: 2_000_000, timeWatched: 2_000_000 });
    await sync();
    expect((await snapshots()).at(-1)).toMatchObject({ timesWatched: 0, timeOffset: 2_000_000, timeWatched: 2_000_000 });
  });

  it('reads nothing back after a mark is replaced, unmarked and marked again, even where a write did not arrive', async () => {
    const account = stremio([item('tt9900001', leftPartWay)]);
    await sync();
    const stored = await snapshots();
    await switchOn();
    for (const opinion of ['liked', 'not_interested', 'fine', 'interested'] as const) {
      await answer('tt9900001', opinion);
      await settle();
      await sync();
      expect(await snapshots()).toEqual(stored);
    }
    expect(account.state('tt9900001')).toMatchObject({ timesWatched: 0, timeOffset: 0, timeWatched: 1_200_000 });

    // Stored, and never sent
    const { titleId, itemCtime, lastWatched } = (await rewrites())[0]!;
    await db
      .insert(stremioRewrites)
      .values({ titleId, itemCtime, lastWatched, timesWatched: 1, timeOffset: 0, ownTimesWatched: 0, ownTimeOffset: 1_200_000 });
    await sync();
    expect(await snapshots()).toEqual(stored);
  });

  it('keeps a hand mark that it took away in what `sync` stores', async () => {
    const account = stremio([item('tt9900001', { timesWatched: 1 })]);
    await sync();
    const stored = await snapshots();
    await answer('tt9900001', 'not_interested');
    await switchOn();
    await run();
    expect(account.state('tt9900001').timesWatched).toBe(0);
    await sync();
    expect(await snapshots()).toEqual(stored);
  });

  it('takes back its own mark from a film that was played part way since', async () => {
    const account = stremio([item('tt9900001')]);
    await sync();
    await answer('tt9900001', 'liked');
    await switchOn();
    await run();
    account.change('tt9900001', { ...leftPartWay, lastWatched: '2027-01-03T10:00:00.000Z' });
    await sync();
    const stored = await snapshots();
    await answer('tt9900001', 'not_interested', alex, new Date('2027-01-04T10:00:00.000Z'));
    await settle(new Date('2027-02-01T10:00:00.000Z'));
    expect(account.state('tt9900001')).toMatchObject({ timesWatched: 0, timeOffset: 1_200_000 });
    await sync();
    expect(await snapshots()).toEqual(stored);
  });
});

describe('the other viewer counts (AC3)', () => {
  const marked = () => stremio([item('tt9900001', { timesWatched: 1 })], { tt9900001: 'liked' });

  it('keeps what one has seen when the other says they have not', async () => {
    const account = marked();
    await sync();
    await answer('tt9900001', 'liked', alex);
    await answer('tt9900001', 'interested', sam);
    await switchOn();
    await settle();
    await answer('tt9900001', 'not_interested', sam);
    await settle();
    expect(account.state('tt9900001').timesWatched).toBe(1);
    expect(account.statuses.get('tt9900001')).toBe('liked');
  });

  it.each([
    ['named in the audience', () => writeManualAudience('tt9900001', [alex])],
    ['marked as seen', () => db.insert(externalWatches).values({ titleId: 'tt9900001', viewerId: alex })],
  ])('counts a viewer %s, unless they answer that they have not', async (_, say) => {
    const account = marked();
    await sync();
    await answer('tt9900001', 'interested', sam);
    await say();
    await switchOn();
    await settle();
    expect([account.puts, account.sent]).toEqual([[], []]);

    await answer('tt9900001', 'not_interested', alex);
    await settle();
    expect(account.state('tt9900001').timesWatched).toBe(0);
    expect(account.statuses.get('tt9900001') ?? null).toBeNull();
  });

  it('takes away from a household of one what that one says they have not seen', async () => {
    await db.update(viewers).set({ active: false }).where(eq(viewers.id, sam));
    const account = marked();
    await sync();
    await answer('tt9900001', 'interested');
    await switchOn();
    await settle();
    expect(account.state('tt9900001').timesWatched).toBe(0);
    expect(account.statuses.get('tt9900001') ?? null).toBeNull();
  });
});

describe('it asks first, and does not fight (AC4)', () => {
  const library = () =>
    stremio(
      [item('tt9900001', leftPartWay), item('tt9900002', { timesWatched: 1 }), item('tt9900003', { timesWatched: 1 }), item('tt9900004')],
      { tt9900002: 'loved', tt9900003: 'liked' },
    );
  const answers = async () => {
    await answer('tt9900001', 'loved');
    await answer('tt9900002', 'not_interested');
    await answer('tt9900003', 'loved');
    // What the marks and likes send without the switch is not counted as its doing
    await answer('tt9900004', 'liked');
  };

  it('counts what it would change without writing, and then changes that much', async () => {
    const account = library();
    await sync();
    await answers();
    await askReplacement(NOW);
    await run(NOW, both, { count: true });
    expect([account.puts, account.sent]).toEqual([[], []]);
    expect(await db.select().from(stremioLikes)).toEqual([]);
    expect(await db.select().from(stremioMarks)).toEqual([]);
    expect(await readReplacement()).toMatchObject({ marks: true, likes: true, marksAdded: 1, marksRemoved: 1, likesSet: 1, likesRemoved: 1 });

    // Without the yes, a run writes what it wrote before there was a switch
    await run();
    expect(account.puts.map((one) => one._id)).toEqual(['tt9900004']);
    expect(account.sent).toEqual([
      ['tt9900001', 'loved'],
      ['tt9900004', 'liked'],
    ]);
    account.puts.length = 0;
    account.sent.length = 0;

    expect(await confirmReplacement(NOW, new Date(NOW.getTime() - 60_000))).toBe(true);
    await settle();
    expect(account.puts.map((one) => [one._id, one.state.timesWatched])).toEqual([
      ['tt9900001', 1],
      ['tt9900002', 0],
    ]);
    expect(account.sent).toEqual([
      ['tt9900002', null],
      ['tt9900003', 'loved'],
    ]);
  });

  it('leaves what is changed in Stremio afterwards until the answer changes', async () => {
    const account = library();
    await sync();
    await answers();
    await switchOn();
    await settle();
    account.statuses.set('tt9900002', 'liked');
    account.statuses.set('tt9900003', null);
    account.statuses.set('tt9900001', 'liked');
    account.change('tt9900001', { timesWatched: 0 });
    account.change('tt9900002', { timesWatched: 1 });
    account.puts.length = 0;
    account.sent.length = 0;
    await settle();
    await sync();
    await settle();
    expect([account.puts, account.sent]).toEqual([[], []]);

    await answer('tt9900003', 'favourite');
    await answer('tt9900002', 'interested');
    await settle();
    expect(account.puts.map((one) => one._id)).toEqual(['tt9900002']);
    expect(account.sent).toEqual([
      ['tt9900002', null],
      ['tt9900003', 'loved'],
    ]);
  });

  it('replaces only the kinds that were counted', async () => {
    const account = library();
    await sync();
    await answers();
    const marksOnly: Switches = async () => ({ marks: { on: true, by: 'app' }, likes: { on: false, by: 'app' } });
    await askReplacement(NOW);
    await run(NOW, marksOnly, { count: true });
    await confirmReplacement(NOW, new Date(NOW.getTime() - 60_000));
    // Likes are switched on only now: what stands there stays, as it was never counted
    await settle();
    expect(account.statuses.get('tt9900002')).toBe('loved');
    expect(account.statuses.get('tt9900003')).toBe('liked');
    expect(account.puts.map((one) => one._id)).toContain('tt9900002');
  });

  it('is off again after another account is connected, and forgets what it settled on a second yes', async () => {
    library();
    await sync();
    await answers();
    await switchOn();
    await settle();
    expect(await db.select().from(stremioDecisions)).not.toEqual([]);
    await db.delete(stremioReplacement);
    await askReplacement(NOW);
    await run(NOW, both, { count: true });
    await confirmReplacement(NOW, new Date(NOW.getTime() - 60_000));
    expect(await db.select().from(stremioDecisions)).toEqual([]);
  });

  it('takes the argument of the count', () => {
    expect(parseMarkArgs(['--count'])).toMatchObject({ count: true });
  });
});

describe('the database', () => {
  const at = NOW;
  it('keeps one switch row, confirmed only once counted', async () => {
    await expect(db.insert(stremioReplacement).values({ id: 2, askedAt: at })).rejects.toThrow();
    await expect(db.insert(stremioReplacement).values({ askedAt: at, confirmedAt: at })).rejects.toThrow();
    await db.insert(stremioReplacement).values({ askedAt: at, countedAt: at, confirmedAt: at });
  });

  it('keeps a decision’s kind and what it wants in step', async () => {
    await db.insert(titles).values({ imdbId: 'tt9900001', name: 'A film', type: 'movie' });
    const values = { titleId: 'tt9900001', answeredAt: at };
    await expect(db.insert(stremioDecisions).values({ ...values, kind: 'mark', wanted: 'loved' })).rejects.toThrow();
    await expect(db.insert(stremioDecisions).values({ ...values, kind: 'like', wanted: 'watched' })).rejects.toThrow();
    await db.insert(stremioDecisions).values([{ ...values, kind: 'mark', wanted: 'watched' }, { ...values, kind: 'like', wanted: 'none' }]);
  });
});
