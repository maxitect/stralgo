import { eq, isNull, sql } from 'drizzle-orm';
import { sendNotification, WebPushError } from 'web-push';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { z } from 'zod';
import { createApp } from '../addon/app.js';
import { authSecret, createAccount, sessionCookie } from '../auth/test-session.js';
import { configSchema } from '../config.js';
import { writeManualAudience } from '../db/audiences.js';
import { claimRequest, finishRequest, SYNC_FINISHED, syncAfterFinish } from '../db/job-requests.js';
import { writeOpinion } from '../db/opinions.js';
import { jobRuns, pushSubscriptions, sessions, titlePushes, users, viewers } from '../db/schema/index.js';
import { saveSettings } from '../db/settings.js';
import { useTestDb } from '../db/test-db.js';
import { ensureViewers } from '../db/viewers.js';
import { params } from '../engine/params.js';
import { fetchLibrary, type libraryItemSchema } from '../sources/stremio.js';
import { push } from './push.js';
import { jobs } from './registry.js';
import { syncFinished } from './sync-finished.js';
import { instanceDb } from '../db/index.js';

const db = useTestDb();

vi.mock(import('../sources/stremio.js'), async (original) => ({ ...(await original()), fetchLibrary: vi.fn() }));
vi.mock(import('web-push'), async (original) => ({ ...(await original()), sendNotification: vi.fn() }));

const [alex, sam] = [{ slug: 'alex', name: 'Alex' }, { slug: 'sam', name: 'Sam' }];
const keys = { publicKey: 'public', privateKey: 'private' };
const [first, second, third, fourth] = ['tt9900001', 'tt9900002', 'tt9900003', 'tt9900004'] as const;
const DAY = 86_400_000;
const WORDS = ['How was last night’s film?', 'How was the film?', 'Something new is waiting for you.'];

type Item = z.infer<typeof libraryItemSchema>;

/** A title watched to its end at the time given, as Stremio tells of it. */
const watched = (id: string, at = new Date(Date.now() - DAY), type = 'movie'): Item => ({
  _id: id,
  name: `Title ${id}`,
  type,
  removed: false,
  temp: false,
  _ctime: at.toISOString(),
  _mtime: at.toISOString(),
  state: {
    lastWatched: at.toISOString(),
    timeWatched: 950,
    timeOffset: 950,
    overallTimeWatched: 950,
    timesWatched: 1,
    flaggedWatched: 1,
    duration: 1000,
    video_id: null,
    watched: null,
  },
});

/** The title as a mark by hand leaves it, or as undoing the mark does. */
const marked = (id: string, at = new Date(), state: Partial<Item['state']> = {}): Item => {
  const item = watched(id, at);
  return { ...item, state: { ...item.state, timeWatched: 0, timeOffset: 0, overallTimeWatched: 0, flaggedWatched: 0, ...state } };
};

/** The library holds these, and a sync reads it. */
async function library(...items: Item[]) {
  vi.mocked(fetchLibrary).mockResolvedValue(items);
  await jobs.sync!([], db);
}

const sends = () =>
  vi.mocked(sendNotification).mock.calls.map(([subscription, payload]) => ({
    to: subscription.endpoint,
    title: (JSON.parse(String(payload)) as { title: string }).title,
  }));

const address = (name: string) => `https://fcm.googleapis.com/fcm/send/${name}`;
const later = (days: number) => new Date(Date.now() + days * DAY);
const morning = (now = new Date()) => push(db, 'UTC', keys, undefined, now);
const eventRun = (ids: string[], now = new Date()) => push(db, 'UTC', keys, ids, now);

/** One viewer with an account, and a device of theirs. */
async function household(configured = [alex]) {
  const config = configSchema.parse({ viewers: configured, region: 'GB', timezone: 'UTC' });
  await ensureViewers(db, config);
  const ids = new Map((await db.select().from(viewers)).map((one) => [one.slug, one.id]));
  for (const { slug } of configured) {
    await createAccount(slug, slug === 'alex' ? 'admin' : 'user', ids.get(slug));
    await sessionCookie(slug);
  }
  await db.update(users).set({ notificationsFrom: new Date(Date.now() - 60 * DAY) });
  return { ids, config };
}

async function device(username: string, when: 'next_morning' | 'right_after' = 'next_morning', endpoint = address(username)) {
  const [found] = await db
    .select({ sessionId: sessions.id, userId: users.id })
    .from(sessions)
    .innerJoin(users, eq(users.id, sessions.userId))
    .where(eq(users.username, username));
  await db.insert(pushSubscriptions).values({ sessionId: found!.sessionId, endpoint, p256dh: 'p', auth: 'a' });
  await db.update(users).set({ pushWhen: when }).where(eq(users.id, found!.userId));
}

const runs = async () =>
  (await db.select().from(jobRuns).orderBy(jobRuns.id))
    .filter(({ jobName }) => jobName.startsWith('push'))
    .map(({ jobName, outcome, error }) => ({ jobName, outcome, error }));

beforeEach(() => {
  vi.stubEnv('STREMIO_AUTH_KEY', 'dummy-key');
  for (const method of ['log', 'warn', 'error'] as const) vi.spyOn(console, method).mockImplementation(() => {});
  vi.mocked(sendNotification).mockReset().mockResolvedValue({ statusCode: 201, body: '', headers: {} });
});

describe('it does not nag', () => {
  it('tells of three titles once, and not again that day or for them later', async () => {
    await household();
    await device('alex');
    await library(watched(first), watched(second), watched(third));

    await morning();
    expect(sends()).toHaveLength(1);
    expect(await db.$count(titlePushes)).toBe(3);

    await morning();
    await morning(later(1));
    expect(sends()).toHaveLength(1);

    // Something new the same day waits for the next, and is told of then
    await library(watched(first), watched(second), watched(third), watched(fourth));
    await morning();
    expect(sends()).toHaveLength(1);
    await morning(later(1));
    expect(sends()).toHaveLength(2);
  });

  it('sends no second one when a new time zone makes it another day', async () => {
    await household();
    await device('alex');
    await library(watched(first));
    await morning();
    expect(sends()).toHaveLength(1);
    await saveSettings(db, { timezone: 'Pacific/Auckland' }, configSchema.parse({ viewers: [alex], region: 'GB' }), {});
    await library(watched(first), watched(second));
    // Fourteen hours on by the clock of the new zone, and no hour later by any other
    await push(db, 'Pacific/Auckland', keys);
    expect(sends()).toHaveLength(1);
    await push(db, 'Pacific/Auckland', keys, undefined, later(1.5));
    expect(sends()).toHaveLength(2);
  });

  it('sends one when two runs overlap', async () => {
    await household();
    await device('alex', 'right_after');
    await library(watched(first), watched(second));

    await Promise.all([morning(), morning()]);
    expect(sends()).toHaveLength(1);

    await library(watched(first), watched(second), watched(third));
    await Promise.all([eventRun([third]), eventRun([third]), morning()]);
    expect(sends()).toHaveLength(2);
    expect(await db.$count(titlePushes)).toBe(3);
  });

  it('tells of each title in one of the two, when the morning and an event run at once', async () => {
    await household();
    await device('alex', 'right_after');
    await library(watched(first), watched(second));

    await Promise.all([morning(), eventRun([first])]);

    // One if the morning came first and told of both, two if the event did
    const rows = await db.select().from(titlePushes);
    expect(rows.map(({ titleId }) => titleId).sort()).toEqual([first, second]);
    expect(sends()).toHaveLength(new Set(rows.map(({ afterViewing }) => afterViewing)).size);
  });

  it('sends nothing when it cannot be kept that it was sent', async () => {
    await household();
    await device('alex');
    await library(watched(first));
    await instanceDb().execute(sql`alter table title_pushes add constraint refuse check (false) not valid`);
    try {
      await expect(morning()).rejects.toThrow();
      expect(sends()).toEqual([]);
    } finally {
      await instanceDb().execute(sql`alter table title_pushes drop constraint refuse`);
    }
  });

  it('sends nothing for what was answered, or with nothing new', async () => {
    const { ids } = await household();
    await device('alex');
    await morning();
    await library(watched(first), watched(second));
    for (const titleId of [first, second]) {
      await writeOpinion(db, { titleId, viewerId: ids.get('alex')!, opinion: 'liked', updatedAt: new Date() });
    }

    await morning();

    expect(sends()).toEqual([]);
  });

  it('sends one notification to each person, on each of their devices', async () => {
    await household([alex, sam]);
    await device('alex');
    await device('sam');
    await library(watched(first));

    await morning();

    expect(sends().map(({ to }) => to).sort()).toEqual([address('alex'), address('sam')]);
  });
});

describe('it comes when it was asked for', () => {
  /** A player's event for the titles, and the scheduler taking it up once it is due. */
  async function eventFor(titleId: string, ...items: Item[]) {
    const told = new Date();
    await syncAfterFinish(db, titleId, told);
    vi.mocked(fetchLibrary).mockResolvedValue(items);
    const due = new Date(told.getTime() + params.finished_sync_wait_minutes * 60_000);
    const request = await claimRequest(due, 'none', 'queue');
    expect(request?.jobName).toBe(SYNC_FINISHED);
    await syncFinished(db, SYNC_FINISHED, () => jobs.sync!([], db), (found) => eventRun(found));
    await finishRequest(request!.id);
  }

  it('right after: a film with an event at once, one without the next morning, neither twice', async () => {
    await household();
    await device('alex', 'right_after');
    await library();

    await eventFor(first, watched(first, new Date()), watched(second, new Date()));
    expect(sends().map(({ title }) => title)).toEqual(['How was the film?']);
    expect((await db.select().from(titlePushes)).map(({ titleId }) => titleId)).toEqual([first]);

    await morning(later(1));
    expect(sends()).toHaveLength(2);
    expect((await db.select().from(titlePushes)).map(({ titleId }) => titleId).sort()).toEqual([first, second]);

    await morning(later(2));
    expect(sends()).toHaveLength(2);
    expect((await runs()).map(({ jobName, outcome }) => `${jobName} ${outcome}`)).toEqual([
      'push right after succeeded',
      'push succeeded',
      'push succeeded',
    ]);
  });

  it('right after: what was told of in the evening is not told of the next morning', async () => {
    await household();
    await device('alex', 'right_after');
    await library();
    await eventFor(first, watched(first, new Date()));

    await morning(later(1));

    expect(sends()).toHaveLength(1);
  });

  describe('a film that is asked about twice, who watched it and then how it was', () => {
    /** Told of right after with nobody named yet. Then the other viewer says that both watched it. */
    async function toldThenNamed() {
      const { ids } = await household([alex, sam]);
      await device('sam', 'right_after');
      await library(watched(first, new Date()));
      await eventRun([first]);
      await writeManualAudience(db, first, [ids.get('alex')!, ids.get('sam')!]);
      expect(sends()).toHaveLength(1);
    }
    const questions = async () => (await db.select().from(titlePushes)).map(({ question }) => question).sort();

    it('is not told of again the next morning', async () => {
      await toldThenNamed();
      await morning(later(1));
      await morning(later(2));
      expect(sends()).toHaveLength(1);
    });

    it('is told of when it was played again since, with no event', async () => {
      await toldThenNamed();
      const again = watched(first, later(1));
      await library({ ...again, state: { ...again.state, timesWatched: 2, overallTimeWatched: 1900 } });
      await morning(later(1.5));
      expect(sends()).toHaveLength(2);
      expect(await questions()).toEqual(['how', 'who']);
    });

    it('is told of when an event tells of it again', async () => {
      await toldThenNamed();
      await eventRun([first], later(1));
      expect(sends()).toHaveLength(2);
    });
  });

  it('the next morning: nothing in the evening', async () => {
    await household();
    await device('alex');
    await library();

    await eventFor(first, watched(first, new Date()));
    expect(sends()).toEqual([]);

    await morning(later(1));
    expect(sends()).toHaveLength(1);
  });

  it.each([
    ['right_after', 3],
    ['next_morning', 1],
  ] as const)('comes each time a title is finished, after the morning one, with %s: %i in all', async (when, count) => {
    await household();
    await device('alex', when);
    await library(watched(second));
    await morning();

    const one = watched(first, new Date());
    await eventFor(first, watched(second), one);
    await eventFor(third, watched(second), one, watched(third, new Date()));

    expect(sends()).toHaveLength(count);
  });

  it('gives one for titles that one look at the library finds', async () => {
    await household();
    await device('alex', 'right_after');
    await library(watched(first), watched(second));

    await eventRun([first, second]);

    expect(sends()).toHaveLength(1);
    expect(await db.$count(titlePushes)).toBe(2);
  });
});

describe('the morning stays at one a day', () => {
  const midnight = (Math.floor(Date.now() / DAY) + 1) * DAY;
  const at = (hours: number) => new Date(midnight + hours * 3_600_000);

  it('is not used up by one sent after midnight', async () => {
    await household();
    await device('alex', 'right_after');
    await library(watched(first));
    await eventRun([first], at(0.5));
    await library(watched(first), watched(second));

    await morning(at(8.5));
    expect(sends()).toHaveLength(2);

    await library(watched(first), watched(second), watched(third));
    await morning(at(9));
    expect(sends()).toHaveLength(2);
    await eventRun([third], at(9));
    expect(sends()).toHaveLength(3);
  });

  it('is one a day over a change of the time zone, whatever was sent after a viewing', async () => {
    await household();
    await device('alex', 'right_after');
    await library(watched(first));
    await eventRun([first]);
    await saveSettings(db, { timezone: 'Pacific/Auckland' }, configSchema.parse({ viewers: [alex], region: 'GB' }), {});
    await library(watched(first), watched(second));
    await push(db, 'Pacific/Auckland', keys);
    expect(sends()).toHaveLength(2);

    await library(watched(first), watched(second), watched(third));
    await push(db, 'Pacific/Auckland', keys);
    expect(sends()).toHaveLength(2);
    await push(db, 'Pacific/Auckland', keys, undefined, later(1.5));
    expect(sends()).toHaveLength(3);
  });
});

describe('two notifications in the same moment', () => {
  it('keeps what one told of when the other reaches no device', async () => {
    await household();
    await device('alex', 'right_after');
    await library(watched(first), watched(second));
    // The first send fails only once the second is on its way, so that both are stored by then
    const otherSent = Promise.withResolvers<void>();
    vi.mocked(sendNotification)
      .mockImplementationOnce(async () => {
        await otherSent.promise;
        throw new Error('connect ETIMEDOUT');
      })
      .mockImplementationOnce(async () => {
        otherSent.resolve();
        return { statusCode: 201, body: '', headers: {} };
      });
    const now = new Date();

    const outcomes = await Promise.allSettled([eventRun([first], now), eventRun([second], now)]);

    expect(outcomes.map(({ status }) => status).sort()).toEqual(['fulfilled', 'rejected']);
    expect(await db.$count(titlePushes)).toBe(1);
    await morning(later(1));
    expect(await db.$count(titlePushes)).toBe(2);
    expect(sends()).toHaveLength(3);
  });
});

describe('it gives nothing away', () => {
  const day = (offset: number, hour: number) => {
    const now = new Date();
    return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + offset, hour));
  };
  const nextMorning = day(1, 8);

  it.each([
    ['a film of last night', [watched(first, day(0, 21))], WORDS[0]],
    ['a film seen in the small hours', [watched(first, day(1, 1))], WORDS[0]],
    ['a film of the afternoon', [watched(first, day(0, 14))], WORDS[2]],
    ['a film of last week', [watched(first, day(-6, 21))], WORDS[2]],
    ['a series', [watched(first, day(0, 21), 'series')], WORDS[2]],
  ])('words %s truthfully, with no title and no name', async (_, items, words) => {
    await household([alex, sam]);
    await device('alex');
    await library(...items);

    await morning(nextMorning);

    expect(sends().map(({ title }) => title)).toEqual([words]);
    expect(String(vi.mocked(sendNotification).mock.calls[0]![1])).toBe(JSON.stringify({ title: words }));
    for (const text of WORDS) expect(text).not.toMatch(/alex|sam|title|tt\d/i);
  });
});

describe('a title marked as watched by hand', () => {
  const tonight = new Date(Math.floor(Date.now() / DAY) * DAY + 21 * 3_600_000);
  const nextMorning = new Date(tonight.getTime() + 11 * 3_600_000);

  it.each([
    ['with no play', [marked(first, tonight)]],
    // Stremio keeps the play's own counters, so only the snapshots show the mark
    [
      'after an older play',
      [watched(first, later(-20)), marked(first, later(-10), { timeWatched: 950, overallTimeWatched: 950, flaggedWatched: 1, timesWatched: 0 }), marked(first, tonight, { timeWatched: 950, overallTimeWatched: 950, flaggedWatched: 1 })],
    ],
  ])('%s is told of as something new, in the morning and right after', async (_, states) => {
    await household([alex, sam]);
    await device('alex', 'right_after');
    await device('sam');
    for (const state of states) await library(state);

    await eventRun([first], tonight);
    await morning(nextMorning);

    expect(sends()).toEqual([
      { to: address('alex'), title: WORDS[2] },
      { to: address('sam'), title: WORDS[2] },
    ]);
  });

  it('does not take the words from a film that was watched beside it', async () => {
    await household();
    await device('alex');
    await library(marked(first, tonight), watched(second, tonight));

    await morning(nextMorning);

    expect(sends().map(({ title }) => title)).toEqual([WORDS[0]]);
  });

  it('is told of once, also when the mark is undone and made again', async () => {
    await household();
    await device('alex');
    await library(marked(first));
    await morning();
    expect((await db.select().from(titlePushes)).map(({ titleId, question }) => ({ titleId, question }))).toEqual([{ titleId: first, question: 'how' }]);
    await morning(later(1));
    await library(marked(first, new Date(), { timesWatched: 0 }));
    await morning(later(2));
    await library(marked(first));
    await morning(later(3));

    expect(sends()).toHaveLength(1);
  });
});

describe('off means off', () => {
  it('calls nothing with no device or no keys, and records nothing', async () => {
    await household();
    await library(watched(first));

    await morning();
    await device('alex');
    await push(db, 'UTC', undefined);

    expect(sends()).toEqual([]);
    expect(await runs()).toEqual([]);
  });

  it('stops with the sign-in of the device, signed out or run out', async () => {
    await household();
    await device('alex');
    await library(watched(first));
    await db.update(sessions).set({ expiresAt: new Date(Date.now() - DAY) });
    await morning();
    expect(sends()).toEqual([]);

    await db.delete(sessions);
    expect(await db.$count(pushSubscriptions)).toBe(0);
  });

  it('asks nothing of an address that is no push service, and drops it', async () => {
    await household();
    await device('alex', 'next_morning', 'https://192.168.1.1/admin');
    await library(watched(first));

    await morning();

    expect(sends()).toEqual([]);
    expect(await db.$count(pushSubscriptions)).toBe(0);
  });
});

describe('failure is harmless', () => {
  const answered = (status: number) => new WebPushError('refused', status, {}, '', address('alex'));

  it.each([404, 410])('deletes a subscription the push service says is gone (%i)', async (status) => {
    await household();
    await device('alex');
    await library(watched(first));
    vi.mocked(sendNotification).mockRejectedValue(answered(status));

    await morning();

    expect(await db.$count(pushSubscriptions)).toBe(0);
    expect((await runs()).map(({ outcome }) => outcome)).toEqual(['succeeded']);
  });

  it.each([
    ['down', new Error('connect ETIMEDOUT'), 'the push service did not answer'],
    ['refusing', answered(500), 'the push service answered 500'],
  ])('records a push service that is %s, and tries again the next morning', async (_, error, said) => {
    const { config } = await household();
    await device('alex');
    await library(watched(first));
    vi.mocked(sendNotification).mockRejectedValue(error);

    await expect(morning()).rejects.toThrow(said);
    expect(await runs()).toEqual([{ jobName: 'push', outcome: 'failed', error: `1 of the devices not reached: ${said}` }]);
    expect(await db.$count(pushSubscriptions)).toBe(1);
    expect(await db.$count(titlePushes)).toBe(0);

    // The other jobs run and the rows are served
    await library(watched(first), watched(second));
    const app = createApp({ token: 'd'.repeat(64), config, authSecret });
    expect((await app.request(`/${'d'.repeat(64)}/catalog/movie/stralgo-us-movies.json`)).status).toBe(200);
    vi.mocked(sendNotification).mockResolvedValue({ statusCode: 201, body: '', headers: {} });
    await morning(later(1));
    expect(await db.$count(titlePushes)).toBe(2);
  });

  it('keeps the address of a device out of the recorded error', async () => {
    await household();
    await device('alex');
    await library(watched(first));
    vi.mocked(sendNotification).mockRejectedValue(answered(410));
    await instanceDb().execute(sql`create function refuse() returns trigger language plpgsql as $$ begin raise 'refused'; end $$`);
    await instanceDb().execute(sql`create trigger refuse before delete on push_subscriptions for each row execute function refuse()`);
    try {
      await expect(morning()).rejects.toThrow('refused');
      const [run] = await runs();
      expect(run!.error).toContain('1 of the devices not reached');
      expect(run!.error).not.toContain('googleapis');
    } finally {
      await instanceDb().execute(sql`drop function refuse() cascade`);
    }
  });

  it('tells the other device when one of two is not reached, and tells neither again', async () => {
    await household();
    await device('alex');
    await sessionCookie('alex');
    const [other] = await db
      .select({ id: sessions.id })
      .from(sessions)
      .leftJoin(pushSubscriptions, eq(pushSubscriptions.sessionId, sessions.id))
      .where(isNull(pushSubscriptions.sessionId));
    await db.insert(pushSubscriptions).values({ sessionId: other!.id, endpoint: address('tablet'), p256dh: 'p', auth: 'a' });
    await library(watched(first));
    vi.mocked(sendNotification).mockImplementation(async ({ endpoint }) => {
      if (endpoint === address('tablet')) throw answered(500);
      return { statusCode: 201, body: '', headers: {} };
    });

    await expect(morning()).rejects.toThrow('1 of the devices not reached');
    await morning();
    await morning(later(1));

    expect(sends()).toHaveLength(2);
  });

  it('does not fail the look at the library that found the title', async () => {
    await household();
    await device('alex', 'right_after');
    await library();
    await syncAfterFinish(db, first, new Date(Date.now() - DAY));
    vi.mocked(fetchLibrary).mockResolvedValue([watched(first, new Date())]);
    vi.mocked(sendNotification).mockRejectedValue(new Error('down'));

    await expect(
      syncFinished(db, SYNC_FINISHED, () => jobs.sync!([], db), (found) => eventRun(found)),
    ).resolves.toBeUndefined();
    expect((await runs()).map(({ outcome }) => outcome)).toEqual(['failed']);
  });
});
