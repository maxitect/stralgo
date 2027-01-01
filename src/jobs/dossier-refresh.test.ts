import { writeFileSync } from 'node:fs';
import { eq, sql } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { changedAnswers } from '../db/dossier-refresh.js';
import { writeOpinion } from '../db/opinions.js';
import { addDossierVersion, readDossiers } from '../db/dossiers.js';
import {
  categoryCorrections,
  conceptTastes,
  dossierRefreshes,
  genres,
  jobRuns,
  librarySnapshots,
  people,
  personTastes,
  titleGenres,
  titleOpinions,
  titles,
  viewers,
} from '../db/schema/index.js';
import { writeConceptTaste } from '../db/tastes.js';
import { saveSettings } from '../db/settings.js';
import { useTestDb } from '../db/test-db.js';
import { ensureViewers } from '../db/viewers.js';
import { configSchema } from '../config.js';
import { params } from '../engine/params.js';
import type { DossierAgent } from '../sources/anthropic.js';
import { checkDossierReply } from './dossier-check.js';
import { composeDossierInput, type DossierData } from './dossier-input.js';
import { dossierRefresh } from './dossier-refresh.js';
import { jobs } from './registry.js';
import { instanceDb } from '../db/index.js';

const db = useTestDb();
const settings = params as unknown as Record<string, number>;
const threshold = params.dossier_refresh_min_changes;

const NOW = new Date('2026-12-27T05:00:00Z');
const NEXT_DAY = new Date('2026-12-28T05:00:00Z');
const alex = { slug: 'alex', name: 'Alex' };
const sam = { slug: 'sam', name: 'Sam' };
const id = (n: number) => `tt99${String(n).padStart(5, '0')}`;
const film = (n: number) => `Invented Film ${n}`;

/** Invented films 1 to 8, and the answers: both liked 1 and 2, both disliked 3 and 4, they differ on 5. */
async function household(configured = [alex, sam]) {
  await ensureViewers(db, { viewers: configured });
  const ids = new Map((await db.select().from(viewers)).map((viewer) => [viewer.slug, viewer.id]));
  await db.insert(titles).values(
    Array.from({ length: 8 }, (_, i) => ({ imdbId: id(i + 1), name: film(i + 1), type: 'movie' as const, releaseDate: '2015-01-01' })),
  );
  const answer = (slug: string, n: number, opinion: 'liked' | 'disliked' | 'interested' | 'skip') =>
    ids.has(slug)
      ? writeOpinion(db, { titleId: id(n), viewerId: ids.get(slug)!, opinion, updatedAt: new Date('2026-12-10T10:00:00Z') })
      : undefined;
  for (const slug of ['alex', 'sam']) {
    for (const n of [1, 2]) await answer(slug, n, 'liked');
    for (const n of [3, 4]) await answer(slug, n, 'disliked');
  }
  await answer('alex', 5, 'liked');
  await answer('sam', 5, 'disliked');
  await answer('alex', 6, 'interested');
  await answer('sam', 7, 'skip');
  return ids;
}

const reply = (parts: object = {}) =>
  JSON.stringify({
    basis: 'It rests on a handful of answers.',
    works: [{ point: 'Slow, warm stories', titles: ['t1', 't2'] }],
    fails: [],
    exceptions: [],
    guesses: [],
    change: 'Written from the answers.',
    ...parts,
  });

/** References follow the order of the input, so the stand-in finds its titles by name. */
const refOf = (input: string, n: number) => new RegExp(`^(t\\d+) \\w+ \\| ${film(n)} \\(`, 'm').exec(input)![1]!;
const good = () =>
  vi.fn<DossierAgent>(async (input, _signal, used) => {
    used.input += 100;
    used.output += 20;
    return reply({
      works: [{ point: 'Slow, warm stories', titles: [refOf(input, 1), refOf(input, 2)] }],
      fails: [{ point: 'Loud spectacle', titles: [refOf(input, 3), refOf(input, 4)] }],
    });
  });

const latest = async (viewerId: number | null) => (await readDossiers(db)).find((one) => one.viewerId === viewerId)!;
const dossierFor = async (viewerId: number | null, body = `Draft ${viewerId}`) =>
  addDossierVersion(db, { viewerId, body, note: 'Drafted', source: 'draft' });
/** Dates the versions before the household's answers. The table is append-only, so its trigger is off meanwhile. */
async function backdate() {
  await instanceDb().execute(sql`alter table taste_dossiers disable trigger user`);
  await db.execute(sql`update taste_dossiers set created_at = '2026-12-01'`);
  await instanceDb().execute(sql`alter table taste_dossiers enable trigger user`);
}
/** One subject, asked for by name, with no threshold. */
const run = (only: string, agent: DossierAgent, now = NOW) => dossierRefresh(db, only, { agent, now });
const inputOf = async (only: string, now = NEXT_DAY) => {
  const agent = good();
  await run(only, agent, now).catch(() => {});
  return agent.mock.calls[0]![0];
};

beforeEach(() => {
  vi.stubEnv('CONFIG_PATH', 'config.example.json');
  vi.stubEnv('ANTHROPIC_API_KEY', undefined);
  vi.spyOn(console, 'log').mockImplementation(() => {});
  vi.spyOn(console, 'warn').mockImplementation(() => {});
});
afterEach(() => {
  settings.dossier_refresh_min_changes = threshold;
  vi.unstubAllEnvs();
  vi.restoreAllMocks();
});

describe('the input', () => {
  it('lists every answer, taste, watch and note of the viewer, and nothing of another', async () => {
    const ids = await household();
    const [a, s] = [ids.get('alex')!, ids.get('sam')!];
    await db.insert(people).values([
      { id: 1, name: 'Ada Invented' },
      { id: 2, name: 'Sol Invented' },
    ]);
    await db.insert(personTastes).values([
      { viewerId: a, personId: 1, answer: 'love' },
      { viewerId: s, personId: 2, answer: 'never' },
    ]);
    await db.insert(conceptTastes).values({ viewerId: s, concept: 'no-such-concept', answer: 'never' });
    await addDossierVersion(db, { viewerId: a, body: 'Alex draft', householdNotes: 'Alex note', note: '', source: 'manual' });
    await addDossierVersion(db, { viewerId: s, body: 'Sam draft', householdNotes: 'Sam note', note: '', source: 'manual' });
    await db.insert(librarySnapshots).values({
      titleId: id(8),
      name: film(8),
      stremioType: 'movie',
      removed: false,
      temp: false,
      mtime: new Date('2026-12-01T00:00:00Z'),
      timeWatched: 100,
      timeOffset: 100,
      duration: 100,
      overallTimeWatched: 100,
      timesWatched: 1,
      flaggedWatched: 1,
    });

    const input = await inputOf('alex');
    expect(input).toContain('Subject: alex\n');
    for (const n of [1, 2, 3, 4, 5, 6, 8]) expect(input).toContain(film(n));
    // Sam's alone
    expect(input).not.toContain(film(7));
    expect(input).toMatch(/### liked it\n[^#]*Invented Film 1/);
    expect(input).toMatch(/### didn't like it\n[^#]*Invented Film 3/);
    expect(input).toMatch(/### want to watch\nt\d+ \w+ \| Invented Film 6/);
    expect(input).toContain('who watched is not confirmed');
    expect(input).toContain('love, people: Ada Invented');
    expect(input).toContain('Alex note');
    expect(input).toContain('Alex draft');
    expect(input).not.toMatch(/Sol Invented|Sam note|Sam draft/);
  });

  it('shows the household where the viewers agree and where they differ', async () => {
    const ids = await household();
    for (const viewerId of [...ids.values(), null]) await dossierFor(viewerId);

    const input = await inputOf('us');
    expect(input).toContain('Subject: the shared taste of alex and sam');
    expect(input).toMatch(/### alex: liked it; sam: liked it\n[^#]*Invented Film 1/);
    expect(input).toMatch(/### alex: liked it; sam: didn't like it\nt\d+ \w+ \| Invented Film 5/);
    expect(input).toMatch(/### sam: don't know it\nt\d+ \w+ \| Invented Film 7/);
  });

  it('says of each title where the check will let it stand', async () => {
    const ids = await household();
    // Liked by one viewer alone, which the shared dossier may not call evidence
    await writeOpinion(db, { titleId: id(8), viewerId: ids.get('alex')!, opinion: 'liked', updatedAt: NOW });
    const marks = (input: string) =>
      Object.fromEntries([...input.matchAll(/^t\d+ (\w+) \| Invented Film (\d)/gm)].map(([, mark, n]) => [n, mark]));

    expect(marks(await inputOf('us'))).toEqual({
      1: 'works', 2: 'works', 3: 'fails', 4: 'fails', 5: 'exceptions', 6: 'guesses', 7: 'guesses', 8: 'guesses',
    });
    expect(marks(await inputOf('alex'))).toMatchObject({ 3: 'fails', 5: 'works', 6: 'guesses', 8: 'works' });
  });

  it('has the genres of TMDB, since no correction is sent to a model by itself', async () => {
    await household();
    await db.insert(genres).values({ id: 18, name: 'Drama' });
    await db.insert(titleGenres).values({ titleId: id(1), genreId: 18 });
    await db.insert(categoryCorrections).values([
      { titleId: id(1), category: 'drama', belongs: false },
      { titleId: id(1), category: 'horror', belongs: true },
    ]);
    expect(await inputOf('alex')).toContain(`${film(1)} (2015, movie; Drama)`);
  });

  it('works with one viewer, who has no shared dossier', async () => {
    await household([alex]);
    const input = await inputOf('alex');
    for (const n of [1, 2, 3, 4, 5, 6]) expect(input).toContain(film(n));
    await expect(run('us', good(), NEXT_DAY)).rejects.toThrow('No such dossier');
  });

  it('stays within its limit with 2,000 answers, and lists them all', () => {
    const count = 2000;
    const titleIds = Array.from({ length: count }, (_, i) => id(i + 1));
    const data: DossierData = {
      profiles: {
        viewers: [{ id: 1, ...alex }],
        titles: titleIds.map((titleId) => ({
          titleId,
          item: undefined,
          snapshots: [],
          episodes: [],
          audience: undefined,
          seen: [],
          opinions: [{ viewerId: 1, opinion: 'liked', updatedAt: NOW }],
          vector: undefined,
        })),
      },
      cards: new Map(
        titleIds.map((titleId, i) => [titleId, { name: film(i), type: 'movie', year: '2015', genres: ['Drama', 'Comedy'] }]),
      ),
      tastes: [],
      dismissedForUs: new Set(),
      versions: [],
    };
    const all = composeDossierInput(data, 1, NOW);
    expect(all.markdown.length).toBeLessThanOrEqual(params.dossier_refresh_max_input_chars);
    expect(all.titles.size).toBe(count);

    // Names long enough to pass the limit: the list is cut, and says by how many
    for (const card of data.cards.values()) card.name = 'x'.repeat(300);
    const cut = composeDossierInput(data, 1, NOW);
    expect(cut.markdown.length).toBeLessThanOrEqual(params.dossier_refresh_max_input_chars);
    expect(cut.markdown).toContain(`(${count - cut.titles.size} more, not listed)`);
  });
});

describe('what people wrote', () => {
  it('keeps the notes through a refresh, and sends an edit of the text as a remark, also the week after', async () => {
    const ids = await household([alex]);
    const viewerId = ids.get('alex')!;
    await addDossierVersion(db, { viewerId, body: 'Written by hand', householdNotes: 'Only together', note: 'From the ratings', source: 'manual' });
    await addDossierVersion(db, { viewerId, householdNotes: 'Only on weekends', note: '', source: 'manual' });

    const agent = good();
    await run('alex', agent);
    expect(agent.mock.calls[0]![0]).toMatch(/## The household's notes\n\nOnly on weekends\n/);
    expect(agent.mock.calls[0]![0]).toMatch(/## What a person wrote\n\n### Version 1, [-\d]+: From the ratings\nWritten by hand\n\n## The current/);
    expect(agent.mock.calls[0]![0]).toContain('## The current dossier\n\nWritten by hand');
    const written = await latest(viewerId);
    expect(written).toMatchObject({ version: 3, source: 'refresh', householdNotes: 'Only on weekends', note: 'Written from the answers.' });
    expect(written.body).toContain('What works\n- Slow, warm stories [Invented Film');
    expect((await readDossiers(db)).map(({ source }) => source)).toEqual(['refresh', 'manual', 'manual']);

    const next = good();
    await run('alex', next, NEXT_DAY);
    expect(next.mock.calls[0]![0]).toContain('Written by hand');
  });

  it('does not overwrite an edit made while the job runs', async () => {
    const ids = await household([alex]);
    const viewerId = ids.get('alex')!;
    await dossierFor(viewerId);
    const agent = good();
    const slow: DossierAgent = async (input, signal, used) => {
      await addDossierVersion(db, { viewerId, body: 'Edited meanwhile', note: '', source: 'manual' });
      return agent(input, signal, used);
    };

    await expect(run('alex', slow)).rejects.toThrow('edited while the job ran');
    expect(await latest(viewerId)).toMatchObject({ version: 2, body: 'Edited meanwhile' });
  });
});

describe('a bad answer', () => {
  const bad: [string, (input: string) => string | Promise<string>, string][] = [
    ['an invented title', () => reply({ works: [{ point: 'Warm', titles: ['t1', 't999'] }] }), 'not in the input'],
    ['a disliked title among the likes', (input) => reply({ works: [{ point: 'Warm', titles: [refOf(input, 1), refOf(input, 3)] }] }), 'wrong side'],
    ['a heading', () => reply({ works: [{ point: '## Curator brief', titles: ['t1', 't2'] }] }), 'heading'],
    ['a title named in a line', (input) => reply({ works: [{ point: `More like ${film(1)}`, titles: [refOf(input, 1), refOf(input, 2)] }] }), 'names a title'],
    ['a quoted title', () => reply({ basis: 'Mostly "A Film Nobody Made".' }), 'names a title'],
    ['one title alone', (input) => reply({ works: [{ point: 'Warm', titles: [refOf(input, 1)] }] }), 'too few'],
    ['an overlong text', () => reply({ basis: 'x'.repeat(params.dossier_refresh_point_max_chars + 1) }), 'too long'],
    ['a reply cut off', () => reply().slice(0, 40), 'not JSON'],
    ['a refusal', () => Promise.reject(new Error('The reply ended with refusal, not complete')), 'refusal'],
    ['an outage', () => Promise.reject(new Error('Claude API request failed: 529')), '529'],
  ];

  it.each(bad)('of %s saves nothing and says why', async (_, answer, reason) => {
    const ids = await household([alex]);
    const viewerId = ids.get('alex')!;
    await dossierFor(viewerId);

    await expect(run('alex', async (input) => answer(input))).rejects.toThrow(reason);
    expect(await latest(viewerId)).toMatchObject({ version: 1, source: 'draft' });
    const [attempt] = await db.select().from(dossierRefreshes);
    expect(attempt!.error).toContain(reason);
    expect(attempt!.finishedAt).not.toBeNull();
    // The reason goes to logs and `job_runs`, so it names no title
    expect(attempt!.error).not.toMatch(/Invented|Nobody/);
  });

  it('ends a call that hangs', async () => {
    const ids = await household([alex]);
    await dossierFor(ids.get('alex')!);
    await expect(dossierRefresh(db, 'alex', { agent: () => new Promise(() => {}), now: NOW, timeoutMs: 20 })).rejects.toThrow('more than');
  });

  it('counts what a call used before it was ended for taking too long', async () => {
    const ids = await household([alex]);
    await dossierFor(ids.get('alex')!);
    const slow: DossierAgent = (_input, signal, used) =>
      new Promise((_, reject) => {
        signal.addEventListener('abort', () =>
          setTimeout(() => {
            used.input += 100;
            reject(new Error('stopped'));
          }, 5),
        );
      });
    await expect(dossierRefresh(db, 'alex', { agent: slow, now: NOW, timeoutMs: 20 })).rejects.toThrow('more than');
    expect(await db.select().from(dossierRefreshes)).toMatchObject([{ inputTokens: 100 }]);
  });

  it('for one subject does not stop the others', async () => {
    const ids = await household();
    for (const viewerId of [...ids.values(), null]) await dossierFor(viewerId);
    await Promise.all([1, 2, 3, 4].map((n) => db.update(titles).set({ name: film(n) }).where(eq(titles.imdbId, id(n)))));
    await backdate();
    settings.dossier_refresh_min_changes = 1;
    const agent = good();
    const first: DossierAgent = async (input, signal, used) =>
      input.includes('Subject: alex') ? 'nothing' : agent(input, signal, used);

    await expect(dossierRefresh(db, undefined, { agent: first, now: NOW })).rejects.toThrow('alex: The reply is not JSON');
    expect((await latest(ids.get('sam')!)).source).toBe('refresh');
    expect((await latest(null)).source).toBe('refresh');
  });

  it('checks the side of each list', () => {
    const titlesOf = new Map([
      ['t1', { label: 'One (2015)', name: 'One', side: 'differ' as const }],
      ['t2', { label: 'Two (2015)', name: 'Two', side: 'wanted' as const }],
    ]);
    const only = (list: string, ref: string) => reply({ works: [], [list]: [{ point: 'A point', titles: [ref] }] });
    expect(checkDossierReply(only('exceptions', 't1'), titlesOf).body).toContain('Exceptions\n- A point [One (2015)]');
    expect(checkDossierReply(only('guesses', 't2'), titlesOf).body).toContain('Guesses, not yet shown');
    expect(() => checkDossierReply(only('exceptions', 't2'), titlesOf)).toThrow('wrong side');
  });
});

describe('when it runs', () => {
  const enable = (enabled: boolean) => {
    const path = `${process.env.TMPDIR ?? '/tmp'}/dossier-refresh-${process.pid}-${enabled}.json`;
    writeFileSync(path, JSON.stringify({ viewers: [alex], region: 'GB', dossierRefresh: { enabled } }));
    vi.stubEnv('CONFIG_PATH', path);
  };

  it.each([
    ['switched off', false, 'a-key'],
    ['without a key', true, undefined],
  ])('sends nothing and records nothing when %s', async (_, enabled, key) => {
    await household([alex]);
    enable(enabled);
    vi.stubEnv('ANTHROPIC_API_KEY', key);
    const fetch = vi.spyOn(globalThis, 'fetch').mockRejectedValue(new Error('no request may be made'));

    await jobs['dossier-refresh']!(['alex'], db);
    await jobs['dossier-refresh']!([], db);
    expect(fetch).not.toHaveBeenCalled();
    expect(await db.select().from(jobRuns)).toEqual([]);
    expect(await db.select().from(dossierRefreshes)).toEqual([]);
  });

  it('sends nothing below the number of changed answers, and calls at it', async () => {
    const ids = await household([alex]);
    const viewerId = ids.get('alex')!;
    // Written before the answers of the household, which are five that say something
    await dossierFor(viewerId);
    await backdate();
    settings.dossier_refresh_min_changes = 7;
    const agent = good();

    await dossierRefresh(db, undefined, { agent, now: NOW });
    expect(agent).not.toHaveBeenCalled();
    settings.dossier_refresh_min_changes = 6;
    await dossierRefresh(db, undefined, { agent, now: NOW });
    expect(agent).toHaveBeenCalledTimes(1);
    // The refresh is now the latest version, so nothing has changed since
    await dossierRefresh(db, undefined, { agent, now: NEXT_DAY });
    expect(agent).toHaveBeenCalledTimes(1);
  });

  it('counts an old answer that was changed on looking at it again, and none that was kept', async () => {
    const ids = await household([alex]);
    const viewerId = ids.get('alex')!;
    const old = { confirmedAt: null, updatedAt: new Date('2026-11-01T10:00:00Z') };
    await db.update(titleOpinions).set(old);
    await db.insert(conceptTastes).values({ viewerId, concept: 'horror', answer: 'love', answeredAt: old.updatedAt });
    await dossierFor(viewerId);
    const since = async () => changedAnswers(db, [viewerId], viewerId);
    await backdate();
    expect(await since()).toBe(0);
    const look = new Date('2026-12-20T10:00:00Z');
    await writeOpinion(db, { titleId: id(1), viewerId, opinion: 'liked', updatedAt: look });
    await writeConceptTaste(db, { viewerId, concept: 'horror', answer: 'love', answeredAt: look });
    expect(await since()).toBe(0);
    await writeOpinion(db, { titleId: id(2), viewerId, opinion: 'loved', updatedAt: look });
    expect(await since()).toBe(1);
  });

  it('pays for a subject once a day, whatever became of the call', async () => {
    await household([alex]);
    const failing = vi.fn<DossierAgent>(async () => 'nothing');
    await expect(run('alex', failing)).rejects.toThrow('not JSON');
    await run('alex', failing);
    expect(failing).toHaveBeenCalledTimes(1);
    await expect(run('alex', failing, NEXT_DAY)).rejects.toThrow('not JSON');
    expect(failing).toHaveBeenCalledTimes(2);
  });

  it('does not pay again when a new time zone makes it another day', async () => {
    await household([alex]);
    const failing = vi.fn<DossierAgent>(async () => 'nothing');
    // London is UTC in December: asked late on the 27th
    const asked = new Date('2026-12-27T23:30:00Z');
    await expect(run('alex', failing, asked)).rejects.toThrow('not JSON');
    await saveSettings(db, { timezone: 'Pacific/Auckland' }, configSchema.parse({ viewers: [alex], region: 'GB' }), {}, asked);
    await run('alex', failing, new Date('2026-12-28T10:00:00Z'));
    await run('alex', failing, new Date('2026-12-28T12:00:00Z'));
    expect(failing).toHaveBeenCalledTimes(1);
    await expect(run('alex', failing, new Date('2026-12-29T23:30:00Z'))).rejects.toThrow('not JSON');
    expect(failing).toHaveBeenCalledTimes(2);
  });

  it('records the tokens of a call', async () => {
    await household([alex]);
    await run('alex', good());
    expect(await db.select().from(dossierRefreshes)).toMatchObject([{ inputTokens: 100, outputTokens: 20, error: null }]);
  });
});
