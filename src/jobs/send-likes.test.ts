import { asc, desc, eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { configSchema } from '../config.js';
import { claimRequest, rebuildAfterAnswers } from '../db/job-requests.js';
import { deleteOpinion, writeOpinion } from '../db/opinions.js';
import { stremioSwitches } from '../db/settings.js';
import { jobRequests, jobRuns, stremioAnnouncement, stremioLikes, stremioNotices, stremioMarks, titles, users, viewers } from '../db/schema/index.js';
import { saveConnection } from '../db/stremio-connection.js';
import { releaseLikes, startSending } from '../db/stremio-likes.js';
import { useTestDb } from '../db/test-db.js';
import { ensureViewers } from '../db/viewers.js';
import { params } from '../engine/params.js';
import { markWatched, parseMarkArgs, type Switches } from './mark-watched.js';
import { decide } from './send-likes.js';

const db = useTestDb();

const KEY = 'key-of-the-household';
const AT = new Date('2099-01-02T10:00:00.000Z');
const HOUR = 3_600_000;
const later = (hours: number) => new Date(AT.getTime() + hours * HOUR);

type Status = 'watched' | 'liked' | 'loved' | null;

/** Stands in for Stremio's likes and its datastore, behind `fetch`. */
function stremio(initial: Record<string, Status> = {}) {
  const statuses = new Map<string, Status>(Object.entries(initial));
  const sent: [string, string, Status][] = [];
  const read: string[] = [];
  const library = new Map<string, unknown>();
  const faults: { send?: 'refused' | 'lost'; down?: boolean; onSend?: () => Promise<void> } = {};
  const reply = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
  vi.stubGlobal('fetch', async (address: string, init?: { body?: string; redirect?: string }) => {
    const url = new URL(address);
    expect(init?.redirect).toBe('error');
    if (url.hostname === 'api.strem.io') {
      const body = JSON.parse(init!.body!);
      if (url.pathname.endsWith('datastorePut')) {
        for (const item of body.changes) library.set(item._id, item);
        return reply({ result: { success: true } });
      }
      return reply({ result: [...library.values()].filter((item) => !body.ids || body.ids.includes((item as { _id: string })._id)) });
    }
    expect(url.hostname).toBe('likes.stremio.com');
    // As `fetch` itself fails: with the address, and so the key, in what it throws
    if (faults.down) throw new TypeError(`fetch failed: ${address}`);
    if (url.pathname === '/api/get_status') {
      expect(url.searchParams.get('authToken')).toBe(KEY);
      const id = url.searchParams.get('mediaId')!;
      read.push(id);
      return reply({ status: statuses.get(id) ?? null });
    }
    const { authToken, mediaId, mediaType, status } = JSON.parse(init!.body!);
    expect(authToken).toBe(KEY);
    if (faults.send === 'refused') return reply({ error: `no ${KEY}` }, 500);
    statuses.set(mediaId, status);
    sent.push([mediaId, mediaType, status]);
    await faults.onSend?.();
    if (faults.send === 'lost') throw new TypeError('terminated');
    return reply({ message: 'ok' });
  });
  return { statuses, sent, read, faults };
}

async function title(id: string, type: 'movie' | 'series' = 'movie') {
  await db.insert(titles).values({ imdbId: id, name: `Title ${id}`, type }).onConflictDoNothing();
}

let alex: number;
let sam: number;
let logged: string[];

type Opinion = Parameters<typeof writeOpinion>[1]['opinion'];
async function answer(id: string, opinion: Opinion = 'liked', viewerId = alex, at = AT, type: 'movie' | 'series' = 'movie') {
  await title(id, type);
  await writeOpinion(db, { titleId: id, viewerId, opinion, updatedAt: at });
}
const undo = (id: string, viewerId = alex) => deleteOpinion(db, { titleId: id, viewerId }, later(1000));

const said = (likes: boolean, marks = false, by: 'app' | 'file' | 'default' = 'file'): Switches => async () => ({
  marks: { on: marks, by },
  likes: { on: likes, by: 'app' },
});
const run = (at = AT, switches = said(true), options: Parameters<typeof markWatched>[2] = {}) =>
  markWatched(db, switches, options, undefined, () => at);

const likes = () => db.select().from(stremioLikes).orderBy(asc(stremioLikes.id));
const requests = () => db.select().from(jobRequests).orderBy(asc(jobRequests.id));
const lastRun = async () => (await db.select().from(jobRuns).orderBy(desc(jobRuns.id)).limit(1))[0];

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

describe('an opinion arrives once (AC1)', () => {
  it('sends loved and favourite as loved, liked as liked, and nothing else, once', async () => {
    const account = stremio();
    const opinions = ['favourite', 'loved', 'liked', 'fine', 'disliked', 'interested', 'not_interested', 'skip'] as const;
    for (const [index, opinion] of opinions.entries()) await answer(`tt990001${index}`, opinion);
    await answer('tt9900099', 'liked', alex, AT, 'series');
    await run();

    expect(account.sent).toEqual([
      ['tt9900010', 'movie', 'loved'],
      ['tt9900011', 'movie', 'loved'],
      ['tt9900012', 'movie', 'liked'],
      ['tt9900099', 'series', 'liked'],
    ]);
    expect(await lastRun()).toMatchObject({ outcome: 'succeeded', rowsWritten: 4 });

    account.read.length = 0;
    await run();
    expect(account.sent).toHaveLength(4);
    expect(account.read).toEqual([]);
  });

  it.each([
    ['liked', 'loved', 'loved'],
    ['favourite', 'liked', 'loved'],
    ['liked', 'disliked', 'liked'],
  ] as const)('gives one status for %s and %s of two viewers', async (first, second, status) => {
    const account = stremio();
    await answer('tt9900001', first, alex);
    await answer('tt9900001', second, sam);
    await run();
    expect(account.sent).toEqual([['tt9900001', 'movie', status]]);
  });

  it('follows a changed and an undone answer, the warmest one counting', async () => {
    const account = stremio();
    await answer('tt9900001', 'liked', alex);
    await answer('tt9900001', 'loved', sam);
    await run();
    await undo('tt9900001', sam);
    await run();
    await answer('tt9900001', 'fine', alex, later(2));
    await run(later(2));
    expect(account.sent.map(([, , status]) => status)).toEqual(['loved', 'liked', null]);
    expect(await likes()).toMatchObject([{ takenBackAt: later(2) }]);
  });

  it('sends again what was refused, and not again what arrived with its reply lost', async () => {
    const account = stremio();
    await answer('tt9900001');
    account.faults.send = 'refused';
    await expect(run()).rejects.toThrow('1 of the titles');
    delete account.faults.send;
    await run();
    expect(account.sent).toHaveLength(1);

    await answer('tt9900002');
    account.faults.send = 'lost';
    await expect(run()).rejects.toThrow('1 of the titles');
    delete account.faults.send;
    await run();
    expect(account.sent).toHaveLength(2);
    expect((await likes()).map(({ sentStatus }) => sentStatus)).toEqual(['liked', 'liked']);
  });
});

describe('a write whose reply was lost, or that was refused', () => {
  it('is looked at again when the answer is given again after it was taken back', async () => {
    const account = stremio();
    await answer('tt9900001');
    await run();
    await undo('tt9900001');
    account.faults.send = 'lost';
    await expect(run()).rejects.toThrow('1 of the titles');
    expect(account.statuses.get('tt9900001')).toBeNull();
    delete account.faults.send;
    await answer('tt9900001');
    await run();
    expect(account.statuses.get('tt9900001')).toBe('liked');
  });

  it('is sent again when a change back was refused', async () => {
    const account = stremio();
    await answer('tt9900001', 'liked');
    await run();
    await answer('tt9900001', 'loved', alex, later(1));
    account.faults.send = 'lost';
    await expect(run()).rejects.toThrow('1 of the titles');
    await answer('tt9900001', 'liked', alex, later(2));
    account.faults.send = 'refused';
    await expect(run()).rejects.toThrow('1 of the titles');
    expect(account.statuses.get('tt9900001')).toBe('loved');
    delete account.faults.send;
    await run();
    expect(account.statuses.get('tt9900001')).toBe('liked');
  });

  it('does not hold up the others for ever where some titles are always refused', async () => {
    const account = stremio();
    const known = globalThis.fetch;
    const refused = ['tt9900001', 'tt9900002', 'tt9900003'];
    vi.stubGlobal('fetch', async (address: string, init?: { body?: string }) =>
      address.endsWith('/send') && refused.includes(JSON.parse(init!.body!).mediaId) ? new Response('{}', { status: 400 }) : known(address, init),
    );
    for (const id of [...refused, 'tt9900004']) await answer(id);
    await expect(run()).rejects.toThrow('3 of the titles');
    await expect(run()).rejects.toThrow('3 of the titles');
    expect(account.sent.map(([id]) => id)).toEqual(['tt9900004']);
  });
});

describe('what was set in Stremio stays (AC3)', () => {
  it.each(['liked', 'loved'] as const)('leaves a %s that is there already, through a change and an undo', async (there) => {
    const account = stremio({ tt9900001: there });
    await answer('tt9900001', 'liked');
    await run();
    await answer('tt9900001', 'loved', alex, later(1));
    await run();
    await undo('tt9900001');
    await run();
    expect(account.sent).toEqual([]);
    expect(account.statuses.get('tt9900001')).toBe(there);
  });

  it('leaves what somebody changed ours to, also when a later answer agrees with it', async () => {
    const account = stremio();
    await answer('tt9900001', 'liked');
    await run();
    account.statuses.set('tt9900001', 'loved');
    await answer('tt9900001', 'loved', alex, later(1));
    await run();
    await undo('tt9900001');
    await run();
    expect(account.sent).toEqual([['tt9900001', 'movie', 'liked']]);
    expect(account.statuses.get('tt9900001')).toBe('loved');
  });

  it('does not fight a like removed in Stremio', async () => {
    const account = stremio();
    await answer('tt9900001');
    await run();
    account.statuses.set('tt9900001', null);
    await run();
    await run(later(30));
    expect(account.sent).toHaveLength(1);
    await undo('tt9900001');
    await run();
    expect(account.sent).toHaveLength(1);
  });

  it('takes the place of watched, and puts it back', async () => {
    const account = stremio({ tt9900001: 'watched' });
    await answer('tt9900001', 'loved');
    await run();
    expect(account.statuses.get('tt9900001')).toBe('loved');
    await answer('tt9900001', 'liked', alex, later(1));
    await run();
    await undo('tt9900001');
    await run();
    expect(account.sent.map(([, , status]) => status)).toEqual(['loved', 'liked', 'watched']);
  });

  it('writes nothing over watched when a title played again is taken back', async () => {
    const account = stremio();
    await answer('tt9900001');
    await run();
    // The player sends it by itself
    account.statuses.set('tt9900001', 'watched');
    await undo('tt9900001');
    await run();
    expect(account.sent).toHaveLength(1);
    expect(account.statuses.get('tt9900001')).toBe('watched');
  });

  it('takes nothing back from another account', async () => {
    const account = stremio();
    await answer('tt9900001');
    await run();
    await releaseLikes(db, later(1));
    account.statuses.set('tt9900001', 'liked');
    await undo('tt9900001');
    await run();
    expect(account.sent).toHaveLength(1);
  });

  it.each([
    ['liked', null, null, { do: 'send', status: 'liked', previousWatched: false }],
    ['liked', null, 'watched', { do: 'send', status: 'liked', previousWatched: true }],
    ['liked', null, 'loved', { do: 'leave' }],
    [null, null, 'loved', { do: 'forget' }],
    ['liked', 'liked', 'liked', { do: 'note' }],
    [null, 'liked', 'liked', { do: 'takeBack', status: null }],
    [null, 'liked', 'watched', { do: 'forget' }],
    [null, 'liked', null, { do: 'forget' }],
    ['loved', 'liked', 'liked', { do: 'send', status: 'loved', previousWatched: false }],
  ] as const)('with %s wanted, %s sent and %s there, decides', (wanted, sent, current, decision) => {
    const row = sent
      ? { id: 1, titleId: 'tt9900001', status: sent, sentStatus: sent, previousWatched: false, leftAt: null, takenBackAt: null, householdId: 1 }
      : undefined;
    expect(decide({ wanted, row }, current)).toEqual(decision);
  });
});

describe('off, and the key (AC4)', () => {
  it('sends nothing and records nothing while off', async () => {
    const account = stremio();
    await answer('tt9900001');
    await run(AT, said(false));
    await run(AT, said(false), { earlier: true });
    expect([account.sent, account.read]).toEqual([[], []]);
    expect(await likes()).toEqual([]);
    expect(await db.select().from(jobRuns)).toEqual([]);
  });

  it('stops a run that is under way when switched off', async () => {
    const account = stremio();
    for (const id of ['tt9900001', 'tt9900002', 'tt9900003']) await answer(id);
    let on = true;
    account.faults.onSend = async () => void (on = false);
    await run(AT, async () => said(on)());
    expect(account.sent).toHaveLength(1);
  });

  it('keeps the key and the address out of every log, run and request', async () => {
    const account = stremio();
    await answer('tt9900001');
    for (const fault of ['down', 'send'] as const) {
      Object.assign(account.faults, fault === 'down' ? { down: true } : { down: false, send: 'refused' });
      await expect(run()).rejects.toThrow('could not be written');
    }
    const kept = JSON.stringify([logged, await db.select().from(jobRuns), await requests(), await likes()]);
    expect(kept).not.toContain(KEY);
    expect(kept).not.toContain('likes.stremio.com');
    expect(logged.join()).toContain('Stremio’s likes did not answer');
  });

  it('writes nothing over a title whose reply holds no status', async () => {
    const account = stremio();
    const known = globalThis.fetch;
    vi.stubGlobal('fetch', async (address: string, init?: RequestInit) =>
      address.includes('get_status') ? new Response('{"error":"busy"}') : known(address, init),
    );
    await answer('tt9900001');
    await expect(run()).rejects.toThrow('could not be written');
    expect(account.sent).toEqual([]);
  });

  it('writes nothing once the key was replaced', async () => {
    const account = stremio();
    for (const id of ['tt9900001', 'tt9900002']) await answer(id);
    account.faults.onSend = () => saveConnection(db, 'key-of-somebody-else');
    await expect(run()).rejects.toThrow('could not be written');
    expect(account.sent).toHaveLength(1);
  });

  it('prints what a dry run would set, and writes nothing', async () => {
    const account = stremio();
    await answer('tt9900001', 'loved');
    await run(AT, said(true), { dryRun: true });
    expect(logged).toContain('mark-watched: would set loved for tt9900001 Title tt9900001');
    expect([account.sent, await likes(), await db.select().from(jobRuns)]).toEqual([[], [], []]);
  });
});

/** Runs what waits, as the scheduler would by the given moment. */
async function drain(at: Date, switches = said(true)) {
  let runs = 0;
  for (let request = await claimRequest(at, 'none'); request; request = await claimRequest(at, 'none')) {
    if (request.jobName !== 'mark-watched') continue;
    runs += 1;
    await run(at, switches, parseMarkArgs(request.argument ? [request.argument] : [])).catch(() => {});
  }
  return runs;
}

describe('at once, and catching up (AC2)', () => {
  const seconds = (count: number) => new Date(AT.getTime() + count * 1000);

  it('asks for one run soon after ten answers in a row, with no rebuild', async () => {
    const account = stremio();
    for (let n = 0; n < 10; n += 1) {
      await answer(`tt99000${10 + n}`);
      await rebuildAfterAnswers(db, seconds(n));
    }
    const asked = (await requests()).filter(({ jobName }) => jobName === 'mark-watched');
    expect(asked).toEqual([expect.objectContaining({ argument: '', notBefore: seconds(9 + params.stremio_answer_wait_seconds) })]);
    // The scheduler looks every 15 seconds
    expect(params.stremio_answer_wait_seconds + 15).toBeLessThanOrEqual(60);
    expect(await drain(seconds(9 + params.stremio_answer_wait_seconds - 1))).toBe(0);
    expect(await drain(seconds(9 + params.stremio_answer_wait_seconds))).toBe(1);
    expect(account.sent).toHaveLength(10);
  });

  it('sends nothing for an answer undone in that time', async () => {
    const account = stremio();
    await answer('tt9900001');
    await rebuildAfterAnswers(db, AT);
    await undo('tt9900001');
    await rebuildAfterAnswers(db, seconds(20));
    await drain(seconds(120));
    expect([account.sent, account.read, await likes()]).toEqual([[], [], []]);
  });

  it('leaves an answer that may still be undone to its own run, while the earlier ones are sent', async () => {
    const account = stremio();
    await answer('tt9900001', 'liked', alex, seconds(-600));
    await answer('tt9900002', 'liked', alex, seconds(-5));
    await run(AT, said(true), parseMarkArgs(['--later']));
    expect(account.sent.map(([id]) => id)).toEqual(['tt9900001']);
    await run(AT, said(true), parseMarkArgs([]));
    expect(account.sent.map(([id]) => id)).toEqual(['tt9900001', 'tt9900002']);
  });

  it('sends 361 earlier answers in runs that follow one another, past a failure and a restart', async () => {
    const account = stremio();
    const ids = Array.from({ length: 361 }, (_, n) => `tt${9_910_000 + n}`);
    for (const id of ids) await answer(id);
    await run();
    expect(account.sent).toHaveLength(params.stremio_marks_per_run);

    // The outage stops the next run after its failures, and it is tried again later
    account.faults.down = true;
    await drain(seconds(params.stremio_next_run_seconds));
    account.faults.down = false;
    expect(account.sent).toHaveLength(100);
    expect((await requests()).filter(({ startedAt }) => !startedAt)).toEqual([
      expect.objectContaining({ argument: '--later', notBefore: seconds(60 + params.stremio_retry_minutes * 60) }),
    ]);
    // What waits is in the database: a scheduler that started again finds it
    for (let hour = 1; hour <= 4; hour += 1) await drain(later(hour));
    expect(account.sent.map(([id]) => id).sort()).toEqual(ids);
    expect((await requests()).filter(({ startedAt }) => !startedAt)).toEqual([]);
  }, 120_000);

  it('is not moved by an answer given meanwhile', async () => {
    stremio();
    for (let n = 0; n < 101; n += 1) await answer(`tt${9_920_000 + n}`);
    await run();
    await rebuildAfterAnswers(db, AT);
    expect((await requests()).filter(({ jobName }) => jobName === 'mark-watched').map(({ argument }) => argument)).toEqual(['--later', '']);
  }, 60_000);
});

describe('nobody is surprised (AC6)', () => {
  const byDefault = () =>
    stremioSwitches(db, configSchema.parse({ viewers: [{ slug: 'alex', name: 'Alex' }], region: 'GB' }));
  const announced = () => db.select().from(stremioAnnouncement);
  const marks = () => db.select().from(stremioMarks);

  it('announces once, sends nothing for a day, then everything', async () => {
    stremio();
    await answer('tt9900001', 'liked', alex, later(-500));
    await run(AT, byDefault);
    await run(later(params.stremio_start_wait_hours - 1), byDefault);
    expect(await announced()).toEqual([{ id: 1, announcedAt: AT, startedAt: null, householdId: 1 }]);
    expect(await marks()).toEqual([]);
    expect(await likes()).toEqual([]);
    // The day's run is asked for, so nothing but the scheduler is needed
    expect(await requests()).toMatchObject([{ argument: '--later', notBefore: later(params.stremio_start_wait_hours) }]);

    await run(later(params.stremio_start_wait_hours), byDefault);
    expect(await marks()).toHaveLength(1);
    // Likes stay off
    expect(await likes()).toEqual([]);
    expect(await announced()).toHaveLength(1);
  });

  it('sends nothing at all where it is switched off within the day', async () => {
    stremio();
    await answer('tt9900001');
    await run(AT, byDefault);
    await run(later(48), said(false, false, 'app'));
    expect(await marks()).toEqual([]);
  });

  it('keeps the day when the switch is tapped off and on again in it', async () => {
    stremio();
    await answer('tt9900001', 'liked', alex, later(-500));
    await run(AT, byDefault);
    await run(later(1), said(false, false, 'app'));
    await run(later(2), said(false, true, 'app'));
    expect(await marks()).toEqual([]);
    expect(await requests()).toMatchObject([{ argument: '--later', notBefore: later(params.stremio_start_wait_hours) }]);
    await run(later(params.stremio_start_wait_hours), said(false, true, 'app'));
    expect(await marks()).toHaveLength(1);
  });

  it('gives no day away to the command where nothing is connected, or the marks are off', async () => {
    stremio();
    await answer('tt9900001', 'liked', alex, later(-500));
    vi.stubEnv('STREMIO_AUTH_KEY', '');
    await run(AT, byDefault, { earlier: true }).catch(() => {});
    vi.stubEnv('STREMIO_AUTH_KEY', KEY);
    await run(AT, said(true, false), { earlier: true });
    expect(await announced()).toEqual([]);
    await run(later(1), byDefault);
    expect(await marks()).toEqual([]);
  });

  it('starts at once on Start now', async () => {
    stremio();
    await answer('tt9900001', 'liked', alex, later(-500));
    await run(AT, byDefault);
    await startSending(db, later(1));
    await run(later(1), byDefault);
    expect(await marks()).toHaveLength(1);
    expect(await announced()).toEqual([{ id: 1, announcedAt: AT, startedAt: later(1), householdId: 1 }]);
  });

  it('obeys a config.json that says true, holding only what is new to it: the earlier answers', async () => {
    stremio();
    await answer('tt9900001', 'liked', alex, later(-500));
    await run(AT, said(false, true, 'file'));
    await answer('tt9900002', 'liked', alex, later(1));
    await run(later(2), said(false, true, 'file'));
    expect((await marks()).map(({ titleId }) => titleId)).toEqual(['tt9900002']);
    await run(later(30), said(false, true, 'file'));
    expect((await marks()).map(({ titleId }) => titleId).sort()).toEqual(['tt9900001', 'tt9900002']);
  });

  it('says nothing and sends nothing where a config.json says false', async () => {
    stremio();
    await answer('tt9900001');
    await run(AT, said(false, false, 'file'), {});
    expect([await announced(), await marks()]).toEqual([[], []]);
  });

  it('is not announced where the switch was turned on in the app', async () => {
    stremio();
    await answer('tt9900001');
    await run(AT, said(false, true, 'app'));
    expect(await announced()).toEqual([]);
    expect(await marks()).toHaveLength(1);
  });

  it('announces and sends nothing with no key, or with one that was refused', async () => {
    stremio();
    await answer('tt9900001');
    vi.stubEnv('STREMIO_AUTH_KEY', '');
    await run(AT, byDefault).catch(() => {});
    vi.stubEnv('STREMIO_AUTH_KEY', KEY);
    await db.insert(jobRuns).values({ jobName: 'sync', startedAt: AT, finishedAt: AT, outcome: 'failed', error: 'Stremio refused the key: Session does not exist' });
    await run(AT, byDefault);
    expect([await announced(), await marks(), await requests()]).toEqual([[], [], []]);
  });

  it('keeps one announcement, and one notice for an account', async () => {
    await db.insert(stremioAnnouncement).values({ announcedAt: AT });
    await expect(db.insert(stremioAnnouncement).values({ id: 2, announcedAt: AT })).rejects.toThrow();
    await expect(db.update(stremioAnnouncement).set({ startedAt: later(-1) }).where(eq(stremioAnnouncement.id, 1))).rejects.toThrow();
    await db.insert(users).values({ id: 'u1', name: 'Alex', email: 'alex@example.invalid', username: 'alex', role: 'admin' });
    await db.insert(stremioNotices).values({ userId: 'u1' });
    await expect(db.insert(stremioNotices).values({ userId: 'u1' })).rejects.toThrow();
    await expect(db.update(stremioNotices).set({ clearedAt: new Date(0) })).rejects.toThrow();
  });

  it('keeps one standing row of a title, and none that was left with a status of ours', async () => {
    await title('tt9900001');
    const row = { titleId: 'tt9900001', status: 'liked' } as const;
    await db.insert(stremioLikes).values(row);
    await expect(db.insert(stremioLikes).values(row)).rejects.toThrow();
    await db.insert(stremioLikes).values({ ...row, takenBackAt: AT });
    await expect(db.insert(stremioLikes).values({ ...row, sentStatus: 'liked', leftAt: AT, takenBackAt: AT })).rejects.toThrow();
    await expect(db.insert(stremioLikes).values({ ...row, titleId: 'tt9900404' })).rejects.toThrow();
  });
});
