import { asc, desc, eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { configSchema } from '../config.js';
import { deleteOpinion, writeOpinion } from '../db/opinions.js';
import { jobRuns, libraryItems, librarySnapshots, stremioMarking, stremioMarks, titleOpinions, titles, viewers } from '../db/schema/index.js';
import { stremioSwitches } from '../db/settings.js';
import { saveConnection } from '../db/stremio-connection.js';
import { useTestDb } from '../db/test-db.js';
import { ensureViewers } from '../db/viewers.js';
import { isLook } from '../engine/engagement.js';
import { params } from '../engine/params.js';
import { fetchLibrary } from '../sources/stremio.js';
import { compareWithStored } from './compare-library.js';
import { markWatched, parseMarkArgs, type Switches } from './mark-watched.js';
import { planLikes } from './send-likes.js';
import { sync } from './sync.js';

const db = useTestDb();

const KEY = 'key-of-the-household';
const AT = new Date('2099-01-02T10:00:00.000Z');
const LATER = new Date('2099-01-05T20:00:00.000Z');

type Item = Record<string, unknown> & { _id: string; state: Record<string, unknown> };

const state = (over: Record<string, unknown> = {}) => ({
  lastWatched: '2026-06-01T12:00:00.000Z',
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

const libraryFilm = (id: string, over: Record<string, unknown> = {}, stateOver: Record<string, unknown> = {}): Item => ({
  _id: id,
  name: `Film ${id}`,
  type: 'movie',
  removed: false,
  temp: false,
  _ctime: '2026-05-01T12:00:00.000Z',
  _mtime: '2026-06-01T12:00:00.000Z',
  state: state(stateOver),
  ...over,
});

/** Stands in for Stremio's datastore, behind `fetch`: what is put is what is read. */
function stremio(...initial: Item[]) {
  const items = new Map(initial.map((item) => [item._id, structuredClone(item)]));
  const puts: Item[] = [];
  const calls: string[] = [];
  const faults: { put?: 'refused' | 'lost'; onPut?: () => Promise<void>; onRead?: () => void } = {};
  vi.stubGlobal('fetch', async (url: string, init: { body: string }) => {
    const body = JSON.parse(init.body) as { authKey: string; all?: boolean; ids?: string[]; changes?: Item[] };
    const method = url.split('/').at(-1)!;
    calls.push(`${method}${body.ids ? ' one' : ''}`);
    if (method === 'datastoreGet') {
      if (body.ids) faults.onRead?.();
      const found = [...items.values()].filter((item) => body.all || body.ids!.includes(item._id));
      return Response.json({ result: structuredClone(found) });
    }
    if (faults.put === 'refused') return Response.json({ error: { message: `refused for ${body.authKey}` } });
    for (const item of body.changes!) {
      puts.push(item);
      items.set(item._id, item);
    }
    await faults.onPut?.();
    if (faults.put === 'lost') throw new Error('socket closed');
    return Response.json({ result: { success: true } });
  });
  const change = (id: string, over: Record<string, unknown>, stateOver: Record<string, unknown> = {}) => {
    const item = items.get(id)!;
    items.set(id, { ...item, ...over, state: { ...item.state, ...stateOver } });
  };
  return { items, puts, calls, faults, change };
}

const film = (id: string) => db.insert(titles).values({ imdbId: id, name: `Film ${id}`, type: 'movie' }).onConflictDoNothing();

let alex: number;
let sam: number;

async function answer(id: string, opinion: typeof titleOpinions.$inferInsert.opinion = 'liked', viewerId = alex, at = AT) {
  await film(id);
  await writeOpinion(db, { titleId: id, viewerId, opinion, updatedAt: at });
}

// As `config.json` says `stremioMarks.enabled`, with likes off
const marksSaid = (enabled: boolean): Switches => async () => ({
  marks: { on: enabled, by: 'file' },
  likes: { on: false, by: 'default' },
});
const run = (options: Parameters<typeof markWatched>[2] = { earlier: true }, at = AT, enabled = true) =>
  markWatched(db, marksSaid(enabled), options, undefined, () => at);

const marks = () => db.select().from(stremioMarks).orderBy(asc(stremioMarks.id));
const stored = () => db.select().from(libraryItems).orderBy(asc(libraryItems.titleId));
const snapshots = () => db.select().from(librarySnapshots).orderBy(asc(librarySnapshots.id));
const lastRun = async () => (await db.select().from(jobRuns).where(eq(jobRuns.jobName, 'mark-watched')).orderBy(desc(jobRuns.id)).limit(1))[0];

let logged: string[];

beforeEach(async () => {
  vi.stubEnv('STREMIO_AUTH_KEY', KEY);
  vi.stubEnv('AUTH_SECRET', 'a-secret-of-thirty-two-characters-or-more');
  logged = [];
  for (const level of ['log', 'warn', 'error'] as const) {
    vi.spyOn(console, level).mockImplementation((...args) => void logged.push(args.join(' ')));
  }
  await ensureViewers(db, configSchema.parse({ viewers: [{ slug: 'alex', name: 'Alex' }, { slug: 'sam', name: 'Sam' }], region: 'GB' }));
  [alex, sam] = (await db.select().from(viewers).orderBy(asc(viewers.id))).map(({ id }) => id) as [number, number];
});
afterEach(() => {
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
});

describe('sending', () => {
  it('sends a seen answer once, and a second run sends nothing', async () => {
    const account = stremio();
    await answer('tt9900001');
    await run();

    expect(account.puts).toHaveLength(1);
    expect(account.items.get('tt9900001')).toMatchObject({
      type: 'movie',
      removed: true,
      temp: true,
      _ctime: AT.toISOString(),
      state: { timesWatched: 1, timeOffset: 0, lastWatched: AT.toISOString() },
    });
    expect((await marks())[0]).toMatchObject({ titleId: 'tt9900001', created: true, sentAt: AT });
    expect(await lastRun()).toMatchObject({ outcome: 'succeeded', rowsWritten: 1 });

    account.calls.length = 0;
    await run();
    expect(account.puts).toHaveLength(1);
    expect(account.calls).not.toContain('datastorePut');
  });

  it('counts every answer that says the title was seen, and no other', async () => {
    const account = stremio();
    const opinions = ['favourite', 'loved', 'liked', 'fine', 'disliked', 'interested', 'not_interested', 'skip'] as const;
    for (const [index, opinion] of opinions.entries()) await answer(`tt990001${index}`, opinion);
    await db.insert(titles).values({ imdbId: 'tt9900099', name: 'A series', type: 'series' });
    await writeOpinion(db, { titleId: 'tt9900099', viewerId: alex, opinion: 'loved', updatedAt: AT });
    await run();

    expect(account.puts.map((item) => item._id)).toEqual(['tt9900010', 'tt9900011', 'tt9900012', 'tt9900013', 'tt9900014']);
  });

  it('sends one mark for a title two viewers answered', async () => {
    const account = stremio();
    await answer('tt9900001', 'liked', alex);
    await answer('tt9900001', 'disliked', sam);
    await run();
    expect(account.puts).toHaveLength(1);
  });

  it('marks an unwatched library item, changes only the watched fields and keeps the unknown ones', async () => {
    const before = libraryFilm(
      'tt9900001',
      { behaviorHints: { later: ['kept'] }, somethingNew: { a: 1 } },
      { noNotif: true, another: 'kept' },
    );
    const account = stremio(before);
    await answer('tt9900001');
    await run();

    expect(account.items.get('tt9900001')).toEqual({
      ...before,
      _mtime: AT.toISOString(),
      state: { ...before.state, timesWatched: 1, lastWatched: AT.toISOString() },
    });
    expect((await marks())[0]).toMatchObject({
      created: false,
      previousWatched: new Date(String(before.state.lastWatched)),
    });
  });

  it('leaves a film alone that was only looked at, though it is no watch, and still sends its like', async () => {
    const look = { duration: 6_000_000, timeWatched: 60_000, overallTimeWatched: 60_000, timeOffset: 60_000 };
    const account = stremio(libraryFilm('tt9900001', { removed: true }, look));
    await film('tt9900001');
    await sync(db);
    expect(isLook((await stored())[0]!)).toBe(true);
    await answer('tt9900001', 'loved');
    await run();
    // The mark would take the position of the play (SPEC §4.4)
    expect([account.puts, await marks()]).toEqual([[], []]);
    expect(await planLikes(db)).toMatchObject([{ titleId: 'tt9900001', wanted: 'loved' }]);
  });

  it.each([
    ['a position', { timeOffset: 1000 }],
    ['play time', { timeWatched: 1000 }],
    ['earlier play time', { overallTimeWatched: 1000 }],
    ['a play flag', { flaggedWatched: 1 }],
    ['a mark already', { timesWatched: 1 }],
  ])('writes no item with %s', async (_, stateOver) => {
    const account = stremio(libraryFilm('tt9900001', {}, stateOver));
    await answer('tt9900001');
    await run();
    expect(account.puts).toEqual([]);
    expect(await marks()).toEqual([]);
  });

  it('writes each item once when two runs meet', async () => {
    const account = stremio();
    const ids = ['tt9900001', 'tt9900002', 'tt9900003'];
    for (const id of ids) await answer(id);
    await Promise.allSettled([run(), run({ earlier: true }, LATER)]);
    await Promise.allSettled([run(), run()]);
    expect(account.puts.map((item) => item._id).sort()).toEqual(ids);
    expect(await marks()).toHaveLength(ids.length);
    await sync(db);
    expect(await snapshots()).toEqual([]);
  });

  it('reads the item again just before it writes', async () => {
    const account = stremio(libraryFilm('tt9900001'));
    await answer('tt9900001');
    account.faults.onRead = () => account.change('tt9900001', {}, { timeOffset: 5000 });
    await run();
    expect(account.puts).toEqual([]);
  });

  it('leaves a failed write waiting for the next run, and never prints the key', async () => {
    const account = stremio();
    await answer('tt9900001');
    account.faults.put = 'refused';
    await expect(run()).rejects.toThrow('could not be written');
    expect((await marks())[0]).toMatchObject({ sentAt: null, takenBackAt: null });
    expect(await lastRun()).toMatchObject({ outcome: 'failed' });

    delete account.faults.put;
    // Its answer is older than the switch, and it is still seen through
    await run({}, LATER);
    expect(account.items.get('tt9900001')!.state).toMatchObject({ timesWatched: 1, lastWatched: AT.toISOString() });
    expect(await marks()).toHaveLength(1);
    expect(logged.join()).not.toContain(KEY);
    expect(JSON.stringify(await db.select().from(jobRuns))).not.toContain(KEY);
  });

  it('is no longer said to have failed once nothing is left to do', async () => {
    const account = stremio();
    await answer('tt9900001');
    account.faults.put = 'refused';
    await expect(run()).rejects.toThrow();
    // Watched by the household meanwhile
    account.items.set('tt9900001', libraryFilm('tt9900001', {}, { timesWatched: 1, flaggedWatched: 1 }));
    await sync(db);
    await run({}, LATER);
    expect(await lastRun()).toMatchObject({ outcome: 'succeeded', rowsRead: 0 });
    await run({}, LATER);
    expect(await db.select().from(jobRuns).where(eq(jobRuns.jobName, 'mark-watched'))).toHaveLength(2);
  });

  it('gives up after a few failures, and writes no more than the limit in a run', async () => {
    const account = stremio();
    const limit = params.stremio_marks_per_run;
    for (let i = 0; i < limit + 2; i += 1) await answer(`tt${String(1_000_000 + i)}`);

    account.faults.put = 'refused';
    await expect(run()).rejects.toThrow(`${params.stremio_marks_max_failures} of the titles`);
    expect(account.calls.filter((call) => call === 'datastorePut')).toHaveLength(params.stremio_marks_max_failures);

    delete account.faults.put;
    await run();
    expect(account.puts).toHaveLength(limit);
    await run();
    expect(account.puts).toHaveLength(limit + 2);
  });
});

describe('the account', () => {
  it('writes nothing to a library that is not the stored one', async () => {
    const account = stremio(libraryFilm('tt9900005', { _ctime: '2025-01-01T00:00:00.000Z' }));
    await film('tt9900005');
    await db.insert(librarySnapshots).values({
      titleId: 'tt9900005',
      name: 'Film',
      stremioType: 'movie',
      removed: false,
      temp: false,
      ctime: new Date('2024-01-01'),
      mtime: new Date('2024-01-01'),
      timeWatched: 0,
      timeOffset: 0,
      duration: 0,
      overallTimeWatched: 0,
      timesWatched: 0,
      flaggedWatched: 0,
    });
    await answer('tt9900001');
    await expect(run()).rejects.toThrow('another account');
    expect(account.puts).toEqual([]);
  });

  it('writes nothing once the key is replaced during a run', async () => {
    const account = stremio();
    await answer('tt9900001');
    await answer('tt9900002');
    account.faults.onPut = () => saveConnection(db, 'key-of-somebody-else');
    await expect(run()).rejects.toThrow();
    expect(account.puts).toHaveLength(1);
  });

  it('does not count the items made for a mark, which could hide a library cut short', async () => {
    const account = stremio(libraryFilm('tt9900005'));
    await answer('tt9900001');
    await answer('tt9900002');
    await run();
    expect(account.items.size).toBe(3);
    expect(await compareWithStored(db, await fetchLibrary(KEY))).toMatchObject({ items: 1 });
  });
});

describe('what the database refuses', () => {
  const mark = (over: Partial<typeof stremioMarks.$inferInsert> = {}) => ({
    titleId: 'tt9900001',
    itemCtime: AT,
    created: true,
    markedAt: AT,
    ...over,
  });

  it('keeps one standing mark a title, beside those taken back', async () => {
    await film('tt9900001');
    await db.insert(stremioMarks).values([mark({ takenBackAt: LATER }), mark({ takenBackAt: LATER }), mark()]);
    await expect(db.insert(stremioMarks).values(mark())).rejects.toThrow();
    expect(await marks()).toHaveLength(3);
  });

  it('keeps a mark of a known title only, and one moment of the switch', async () => {
    await expect(db.insert(stremioMarks).values(mark({ titleId: 'tt9900404' }))).rejects.toThrow();
    await db.insert(stremioMarking).values({ since: AT });
    await expect(db.insert(stremioMarking).values({ id: 2, since: AT })).rejects.toThrow();
  });
});

describe('off', () => {
  it('marks unless somebody says no, and likes only where somebody says yes', async () => {
    const config = (said: object = {}) => configSchema.parse({ viewers: [{ slug: 'alex', name: 'Alex' }], region: 'GB', ...said });
    expect(await stremioSwitches(db, config())).toEqual({ marks: { on: true, by: 'default' }, likes: { on: false, by: 'default' } });
    expect(await stremioSwitches(db, config({ stremioMarks: { enabled: false }, stremioLikes: { enabled: true } }))).toEqual({
      marks: { on: false, by: 'file' },
      likes: { on: true, by: 'file' },
    });
  });

  it('asks nothing of Stremio and records no run while off', async () => {
    const account = stremio();
    await answer('tt9900001');
    await run({}, AT, false);
    await run({ earlier: true }, AT, false);
    expect(account.calls).toEqual([]);
    expect(await marks()).toEqual([]);
    expect(await db.select().from(jobRuns)).toEqual([]);
  });

  it('sends answers given from before it was on only by the command', async () => {
    const account = stremio();
    await answer('tt9900001', 'liked', alex, AT);
    await run({}, LATER);
    await answer('tt9900002', 'liked', alex, new Date(LATER.getTime() + 1000));
    await run({}, new Date(LATER.getTime() + 2000));
    expect(account.puts.map((item) => item._id)).toEqual(['tt9900002']);

    await run({ earlier: true }, new Date(LATER.getTime() + 3000));
    expect(account.puts.map((item) => item._id)).toEqual(['tt9900002', 'tt9900001']);
  });

  it('forgets since when it was on once it is off', async () => {
    stremio();
    await run({}, AT);
    await run({}, AT, false);
    expect(await db.select().from(stremioMarking)).toEqual([]);
  });

  it('prints what a dry run would send, and writes nothing', async () => {
    const account = stremio(libraryFilm('tt9900001'));
    await answer('tt9900001');
    await answer('tt9900002');
    await run({ dryRun: true, earlier: true }, AT, false);

    expect(logged).toContain('mark-watched: would mark tt9900001 Film tt9900001');
    expect(logged).toContain('mark-watched: would mark tt9900002 Film tt9900002 (not in the library)');
    expect(logged).toContain(
      `mark-watched: a dry run, nothing written: 2 to write, at most ${params.stremio_marks_per_run} a run, 0 left alone`,
    );
    expect(logged.at(-1)).toContain('switched off');
    expect(account.puts).toEqual([]);
    expect(await marks()).toEqual([]);
    expect(await db.select().from(jobRuns)).toEqual([]);
    expect(await db.select().from(stremioMarking)).toEqual([]);
  });

  it('reads its two options', () => {
    expect(parseMarkArgs(['--dry-run', '--earlier'])).toEqual({ dryRun: true, earlier: true, later: false });
    expect(() => parseMarkArgs(['--all'])).toThrow('Usage');
  });
});

describe('a mark of our own is never read back', () => {
  it('stores no item that exists for the mark alone', async () => {
    stremio();
    await answer('tt9900001');
    await run();
    await sync(db);
    expect(await snapshots()).toEqual([]);
  });

  it('leaves a stored item as it was', async () => {
    stremio(libraryFilm('tt9900001'));
    await sync(db);
    const before = await snapshots();
    await answer('tt9900001');
    await run();
    await sync(db);
    expect(await snapshots()).toEqual(before);
  });

  it('holds when the run ends before the item is written', async () => {
    const account = stremio(libraryFilm('tt9900001'));
    await sync(db);
    const before = await snapshots();
    await answer('tt9900001');
    account.faults.put = 'refused';
    await expect(run()).rejects.toThrow();
    await sync(db);
    expect(await snapshots()).toEqual(before);
  });

  it('holds when the reply to the write is lost, and writes it no second time', async () => {
    const account = stremio();
    await answer('tt9900001');
    account.faults.put = 'lost';
    await expect(run()).rejects.toThrow();
    await sync(db);
    expect(await snapshots()).toEqual([]);

    delete account.faults.put;
    await run({}, LATER);
    expect(account.puts).toHaveLength(1);
    expect((await marks())[0]!.sentAt).toEqual(LATER);
  });

  it('holds for a sync between the write and what is stored about it', async () => {
    const account = stremio(libraryFilm('tt9900002'));
    await sync(db);
    const before = await snapshots();
    await answer('tt9900001');
    await answer('tt9900002');
    account.faults.onPut = () => sync(db).then(() => {});
    await run();
    expect(await snapshots()).toEqual(before);
  });

  it('knows a time that was written back to the second', async () => {
    const account = stremio();
    await answer('tt9900001');
    await run({ earlier: true }, new Date('2099-01-02T10:00:00.500Z'));
    account.change('tt9900001', { _ctime: '2099-01-02T10:00:00Z' }, { lastWatched: '2099-01-02T10:00:00Z' });
    await sync(db);
    expect(await snapshots()).toEqual([]);

    await deleteOpinion(db, { titleId: 'tt9900001', viewerId: alex }, LATER);
    await run({}, LATER);
    expect(account.items.get('tt9900001')!.state).toMatchObject({ timesWatched: 0 });
  });

  const played = { lastWatched: LATER.toISOString(), timeWatched: 60_000, overallTimeWatched: 60_000, duration: 6_000_000 };

  it.each([
    ['part way', { timesWatched: 1, timeOffset: 600_000 }, { timesWatched: 0, timeOffset: 600_000 }],
    ['to the end', { timesWatched: 2, flaggedWatched: 1 }, { timesWatched: 1, flaggedWatched: 1 }],
  ])('stores a play %s as a play of the household’s', async (_, after, expected) => {
    const account = stremio();
    await answer('tt9900001');
    await run();
    account.change('tt9900001', {}, { ...played, ...after });
    await sync(db);
    expect((await stored())[0]).toMatchObject({ ...expected, lastWatched: LATER });
  });

  it('stores an item added to the library as unwatched', async () => {
    const account = stremio();
    await answer('tt9900001');
    await run();
    account.change('tt9900001', { removed: false, temp: false });
    await sync(db);
    expect((await stored())[0]).toMatchObject({ removed: false, timesWatched: 0, lastWatched: null });
  });

  it('stores a mark the household made after removing ours', async () => {
    const account = stremio(libraryFilm('tt9900001'));
    await sync(db);
    await answer('tt9900001');
    await run();
    account.change('tt9900001', {}, { timesWatched: 0 });
    await sync(db);
    account.change('tt9900001', {}, { timesWatched: 1, lastWatched: LATER.toISOString() });
    await sync(db);
    expect((await stored())[0]).toMatchObject({ timesWatched: 1, lastWatched: LATER });
  });

  it('takes its own count out of a title marked once more by hand', async () => {
    const account = stremio();
    await answer('tt9900001');
    await run();
    account.change('tt9900001', {}, { timesWatched: 2, lastWatched: LATER.toISOString() });
    await sync(db);
    expect((await stored())[0]).toMatchObject({ timesWatched: 1, lastWatched: LATER });
  });

  it('stores a play in full on a device that had not taken in the mark', async () => {
    const account = stremio();
    await answer('tt9900001');
    await run();
    account.change('tt9900001', {}, { ...played, timesWatched: 1, flaggedWatched: 1 });
    await sync(db);
    expect((await stored())[0]).toMatchObject({ timesWatched: 1, flaggedWatched: 1, lastWatched: LATER });
  });

  it('does not send again a mark removed in Stremio', async () => {
    const account = stremio();
    await answer('tt9900001');
    await run();
    account.change('tt9900001', {}, { timesWatched: 0 });
    await run({ earlier: true }, LATER);
    expect(account.puts).toHaveLength(1);
  });
});

describe('taking back', () => {
  const undo = (id: string, viewerId = alex) => deleteOpinion(db, { titleId: id, viewerId }, LATER);

  it('removes the mark when the answer is undone, and marks again for a new one', async () => {
    const account = stremio(libraryFilm('tt9900001'));
    await sync(db);
    const before = await snapshots();
    await answer('tt9900001');
    await answer('tt9900002');
    await run();
    await undo('tt9900001');
    await undo('tt9900002');
    await run({ earlier: true }, LATER);

    expect(account.items.get('tt9900001')!.state).toEqual(libraryFilm('tt9900001').state);
    expect(account.items.get('tt9900002')!.state).toMatchObject({ timesWatched: 0, lastWatched: null });
    expect((await marks()).map((mark) => mark.takenBackAt)).toEqual([LATER, LATER]);
    await sync(db);
    expect(await snapshots()).toEqual(before);

    await answer('tt9900002', 'loved', alex, new Date(LATER.getTime() + 1000));
    await run({ earlier: true }, new Date(LATER.getTime() + 2000));
    expect(account.items.get('tt9900002')!.state).toMatchObject({ timesWatched: 1 });
    await sync(db);
    expect(await snapshots()).toEqual(before);
  });

  it('removes it when the answer changes to an unseen one, unless somebody else still has seen it', async () => {
    const account = stremio();
    await answer('tt9900001', 'liked', alex);
    await answer('tt9900001', 'fine', sam);
    await run();
    await answer('tt9900001', 'not_interested', alex, LATER);
    await run({ earlier: true }, LATER);
    expect(account.puts).toHaveLength(1);

    await answer('tt9900001', 'interested', sam, LATER);
    await run({ earlier: true }, LATER);
    expect(account.items.get('tt9900001')!.state).toMatchObject({ timesWatched: 0 });
  });

  it('reads no watch from a device that plays part way with the mark that was taken back', async () => {
    const account = stremio();
    await answer('tt9900001');
    await run();
    await undo('tt9900001');
    await run({}, LATER);
    account.change('tt9900001', {}, { timesWatched: 1, timeWatched: 5000, timeOffset: 5000, overallTimeWatched: 5000, lastWatched: LATER.toISOString() });
    await sync(db);
    expect((await stored())[0]).toMatchObject({ timesWatched: 0, timeOffset: 5000 });
  });

  it('never removes a mark made in Stremio', async () => {
    const account = stremio(libraryFilm('tt9900001', {}, { timesWatched: 1 }));
    await answer('tt9900001');
    await run();
    await undo('tt9900001');
    await run({ earlier: true }, LATER);
    expect(account.puts).toEqual([]);
    expect(account.items.get('tt9900001')!.state).toMatchObject({ timesWatched: 1 });
  });

  it.each([
    ['played since', { timesWatched: 1, timeOffset: 5000, lastWatched: LATER.toISOString() }],
    ['marked anew in Stremio', { timesWatched: 1, lastWatched: LATER.toISOString() }],
  ])('leaves a title %s', async (_, after) => {
    const account = stremio();
    await answer('tt9900001');
    await run();
    account.change('tt9900001', {}, after);
    await undo('tt9900001');
    await run({ earlier: true }, LATER);
    expect(account.puts).toHaveLength(1);
  });

  it('keeps the mark in Stremio when another account holds the title', async () => {
    const account = stremio();
    await answer('tt9900001');
    await run();
    account.change('tt9900001', { _ctime: '2020-01-01T00:00:00.000Z' });
    await undo('tt9900001');
    await run({ earlier: true }, LATER);
    expect(account.puts).toHaveLength(1);
  });
});
