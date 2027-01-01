import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { fileURLToPath } from 'node:url';
import { asc } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { type AiFeature, hostReports, saveChoice } from '../db/ai-settings.js';
import { startRun, versionId } from '../db/categories.js';
import { addDossierVersion, readDossiers } from '../db/dossiers.js';
import { claimRequest } from '../db/job-requests.js';
import { writeOpinion } from '../db/opinions.js';
import {
  categoryCalls,
  categoryCallTitles,
  categoryRuns,
  curatorTraceCalls,
  curatorTraces,
  dossierRefreshes,
  imdbRatings,
  jobRequests,
  jobRuns,
  genres,
  titleCategories,
  titleGenres,
  titleImdbGenres,
  titleJudgements,
  titles,
  titleSources,
  viewers,
} from '../db/schema/index.js';
import { useTestDb } from '../db/test-db.js';
import { ensureViewers } from '../db/viewers.js';
import { categoriesHash, categoriesPrompt } from '../sources/categories.js';
import { definitions } from '../sources/category-definitions.js';
import { type HostAsk, hostAskSchema, printAsks } from '../sources/host-call.js';
import { standIn } from '../sources/test-category-api.js';
import { askHost as askCategories, categories, takeFromHost as takeCategories } from './categories.js';
import { askHost as askRefresh, dossierRefresh, dropRequests, requestRefresh, takeFromHost as takeRefresh } from './dossier-refresh.js';
import { giveToHost } from './host-work.js';
import { jobs } from './registry.js';

const db = useTestDb();
const FEATURES = ['curator', 'dossier_refresh', 'categories'] as const;
// Sunday 27 December 2026, after the time of each of the three
const NOW = new Date('2026-12-27T07:00:00Z');
const day = (days: number) => new Date(NOW.getTime() + days * 24 * 60 * 60_000);
const alex = { slug: 'alex', name: 'Alex' };
const id = (n: number) => `tt99${String(n).padStart(5, '0')}`;
const film = (n: number) => `Invented Film ${n}`;

let dir: string;
beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'stralgo-host-'));
  configure();
  vi.stubEnv('ANTHROPIC_API_KEY', undefined);
  // Whatever slips past the stand-ins must not reach the network
  vi.stubGlobal('fetch', () => Promise.reject(new Error('A test reached for the network')));
  for (const method of ['log', 'warn', 'error'] as const) vi.spyOn(console, method).mockImplementation(() => {});
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllEnvs();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  rmSync(dir, { recursive: true, force: true });
});

function configure(parts: object = {}, configured = [alex]) {
  const path = join(dir, 'config.json');
  writeFileSync(path, JSON.stringify({ viewers: configured, region: 'GB', timezone: 'UTC', ...parts }));
  vi.stubEnv('CONFIG_PATH', path);
}
const choose = (feature: AiFeature, enabled = true, provider: 'api' | 'host' = 'host', at = day(-10)) => saveChoice(db, { feature, enabled, provider }, at);

/** Stands in for Claude Code: a program that answers from what it is sent, through the script the server runs. */
function agent(asks: readonly HostAsk[], answers: string): string {
  const claude = join(dir, 'claude');
  writeFileSync(
    claude,
    `#!/usr/bin/env node
const { appendFileSync, readFileSync } = require('node:fs');
const input = readFileSync(0, 'utf8');
appendFileSync(${JSON.stringify(join(dir, 'calls'))}, JSON.stringify({ args: process.argv.slice(2), key: process.env.ANTHROPIC_API_KEY ?? null }) + '\\n');
${answers}
`,
    { mode: 0o755 },
  );
  const script = fileURLToPath(new URL('../../curator/host/ask.ts', import.meta.url));
  const env = { PATH: process.env.PATH, CLAUDE_BIN: claude, ANTHROPIC_API_KEY: 'unused' };
  const run = spawnSync(process.execPath, [script], { input: printAsks(asks), encoding: 'utf8', env });
  expect(run.stderr).not.toContain('Error');
  return `${printAsks(asks)}${run.stdout}`;
}
/** What Claude Code prints for a reply in the form asked for. */
const says = (reply: string) => `
const usage = { 'claude-opus-5-6': { inputTokens: 100, outputTokens: 20 } };
console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: '', structured_output: ${reply}, total_cost_usd: 0.1, modelUsage: usage }));`;
const calls = () => readFileSync(join(dir, 'calls'), 'utf8').trim().split('\n').map((line) => JSON.parse(line) as { args: string[]; key: string | null });

describe('what the script on the server is told', () => {
  const asked = async (feature: AiFeature, now = NOW) => {
    const work = vi.fn(async (round: boolean) => (round ? ['work'] : undefined));
    return { given: await giveToHost(db, feature, work, now), work };
  };

  it.each(FEATURES)('is nothing for %s while it is off or left to the API, and it is known to have asked', async (feature) => {
    expect((await hostReports(NOW)).has(feature)).toBe(false);
    for (const [enabled, provider] of [[false, 'host'], [false, 'api'], [true, 'api']] as const) {
      await choose(feature, enabled, provider);
      const { given, work } = await asked(feature);
      expect(given).toBeUndefined();
      expect(work).not.toHaveBeenCalled();
    }
    expect(await db.select().from(jobRuns)).toEqual([]);
    expect(await hostReports(NOW)).toEqual(new Set([feature]));
    expect(await hostReports(day(9))).toEqual(new Set());
  });

  it.each(FEATURES)('is the round of %s once, and again at its next time', async (feature) => {
    await choose(feature);
    expect((await asked(feature)).given).toEqual(['work']);
    // The database's clock dates the run
    await db.update(jobRuns).set({ startedAt: NOW });
    expect((await asked(feature)).given).toBeUndefined();
    expect((await asked(feature, day(7))).given).toEqual(['work']);
    const jobName = `${feature.replace('_', '-')}:ask`;
    expect(await db.select().from(jobRuns)).toMatchObject([{ jobName, rowsRead: 1 }, { jobName }]);
  });

  it.each(FEATURES)('is nothing for %s until the time after the choice', async (feature) => {
    await choose(feature, true, 'host', new Date('2026-12-27T06:45:00Z'));
    expect((await asked(feature)).given).toBeUndefined();
    expect((await asked(feature, day(7))).given).toEqual(['work']);
  });

  it('is nothing for a week whose picks the API or an older script made already', async () => {
    configure({ curator: { enabled: true, runtime: 'host' } });
    await db.insert(jobRuns).values({ jobName: 'curator', startedAt: new Date('2026-12-27T06:30:01Z') });
    expect((await asked('curator')).given).toBeUndefined();
    await db.delete(jobRuns);
    const [trace] = await db.insert(curatorTraces).values({ runtime: 'host', promptVersion: 'v', brief: 'b', failureReason: 'made up' }).returning();
    const at = new Date('2026-12-27T06:31:00Z');
    await db.insert(curatorTraceCalls).values({ traceId: trace!.id, round: 1, reply: '', startedAt: at, finishedAt: at, inputTokens: 0, outputTokens: 0 });
    expect((await asked('curator')).given).toBeUndefined();
    expect((await asked('curator', day(7))).given).toEqual(['work']);
  });

  it('is nothing for a week whose picks are in, also from an agent that leaves no trace', async () => {
    await choose('curator');
    const at = new Date('2026-12-27T06:31:00Z');
    await db.insert(jobRuns).values({ jobName: 'curator-ingest', outcome: 'succeeded', startedAt: at, finishedAt: at });
    expect((await asked('curator')).given).toBeUndefined();
    expect((await asked('curator', day(7))).given).toEqual(['work']);
  });

  it.each(FEATURES)('is the round of %s for one of two scripts that ask at once', async (feature) => {
    await choose(feature);
    const now = new Date();
    const both = await Promise.all([asked(feature, now), asked(feature, now)]);
    expect(both.filter(({ given }) => given)).toHaveLength(1);
    expect(await db.$count(jobRuns)).toBe(1);
  });

  it.each(['curator:ask', 'dossier-refresh:ask', 'categories:ask'])('is printed by the job %s as an empty text while nothing is on', async (name) => {
    const write = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    await jobs[name]!([], db);
    expect(write.mock.calls.join('')).toBe('');
  });
});

describe('a script from before the app was asked', () => {
  const printed = async (...args: string[]) => {
    const write = vi.spyOn(process.stdout, 'write').mockImplementation(() => true);
    const text = () => write.mock.calls.join('');
    return jobs['curator-brief']!(args, db).then(text).finally(() => write.mockRestore());
  };
  const handIn = async (text: string) => {
    vi.spyOn(process, 'stdin', 'get').mockReturnValue(Readable.from([text]) as unknown as typeof process.stdin);
    await jobs['curator-ingest']!([], db);
  };
  const ran = (jobName: string, error?: string) =>
    db.insert(jobRuns).values({ jobName, outcome: error ? 'failed' : 'succeeded', error, startedAt: new Date(), finishedAt: new Date() });
  const brief = expect.stringContaining('# Curator brief');

  it('gets no brief once the curator is off or left to the API in the app, so it starts no agent', async () => {
    for (const [enabled, provider] of [[false, 'host'], [false, 'api'], [true, 'api']] as const) {
      await choose('curator', enabled, provider);
      await expect(printed()).rejects.toThrow('switched off or left to the Claude API');
    }
    expect(await db.$count(jobRuns)).toBe(0);
    // A person can still read it
    expect(await printed('--date', '2026-12-27')).toEqual(brief);
  });

  it('gets it as before while nothing was chosen, whatever config.json says, or when it is left to the script', async () => {
    for (const curator of [{ enabled: false }, { enabled: true, runtime: 'api' }, { enabled: true, runtime: 'host' }]) {
      configure({ curator });
      expect(await printed()).toEqual(brief);
    }
    await choose('curator');
    expect(await printed()).toEqual(brief);
  });

  it('neither gets a brief nor hands in picks for a week whose round was given out and brought back', async () => {
    await choose('curator');
    await ran('curator:ask');
    // A failed ingest can be repeated
    await ran('curator-ingest', 'made up');
    expect(await printed()).toEqual(brief);
    await expect(handIn('no picks')).rejects.toThrow('not JSON');
    await db.delete(jobRuns);
    await ran('curator:ask');
    await ran('curator-ingest');
    await expect(printed()).rejects.toThrow('picks are in already');
    await expect(handIn('no picks')).rejects.toThrow('picks are in already');
    expect(await db.$count(jobRuns)).toBe(2);
  });
});

describe('dossiers rewritten by Claude Code', () => {
  async function household() {
    await ensureViewers(db, { viewers: [alex] });
    const [viewer] = await db.select().from(viewers);
    await db.insert(titles).values([1, 2, 3, 4].map((n) => ({ imdbId: id(n), name: film(n), type: 'movie' as const, releaseDate: '2015-01-01' })));
    for (const n of [1, 2]) await writeOpinion(db, { titleId: id(n), viewerId: viewer!.id, opinion: 'liked', updatedAt: day(-2) });
    for (const n of [3, 4]) await writeOpinion(db, { titleId: id(n), viewerId: viewer!.id, opinion: 'disliked', updatedAt: day(-2) });
    await addDossierVersion(db, { viewerId: viewer!.id, body: 'A draft', householdNotes: 'Only together', note: 'Drafted', source: 'draft' });
    await choose('dossier_refresh');
    await requestRefresh(db, 'alex', { runtime: 'host' });
    return viewer!.id;
  }
  const ref = (n: number) => `/^(t\\d+) \\w+ \\| ${film(n)} \\(/m.exec(input)[1]`;
  const good = says(`{ basis: 'It rests on four answers.', works: [{ point: 'Slow, warm stories', titles: [${ref(1)}, ${ref(2)}] }], fails: [], exceptions: [], guesses: [], change: 'Written anew.' }`);

  it('are asked for as the API is, saved through its checks, once a day', async () => {
    const viewerId = await household();
    // The scheduler leaves the request to the script
    expect(await claimRequest(new Date(), 'none', 'queue')).toBeUndefined();
    const asks = await askRefresh(db, false, NOW);
    expect(asks).toHaveLength(1);
    await takeRefresh(db, agent(asks, good));

    const [latest] = await readDossiers(db);
    expect(latest).toMatchObject({ viewerId, version: 2, source: 'refresh', note: 'Written anew.', householdNotes: 'Only together' });
    expect(latest!.body).toContain(`- Slow, warm stories [${film(1)} (2015); ${film(2)} (2015)]`);
    expect(await db.select().from(dossierRefreshes)).toMatchObject([{ provider: 'host', error: null, inputTokens: 100, outputTokens: 20 }]);

    await requestRefresh(db, 'alex', { runtime: 'host' });
    expect(await askRefresh(db, true, NOW)).toEqual([]);
    // Nor by the API on the same day
    const api = vi.fn();
    await dossierRefresh(db, 'alex', { agent: api, now: NOW });
    expect(api).not.toHaveBeenCalled();
  });

  it('get no tool, no key and the prompt, model and schema of the API', async () => {
    await household();
    const asks = await askRefresh(db, false, NOW);
    agent(asks, good);
    const [{ args, key }] = calls() as [ReturnType<typeof calls>[number]];
    const after = (flag: string) => args[args.indexOf(flag) + 1];
    expect(key).toBeNull();
    expect(after('--tools')).toBe('');
    expect(after('--model')).toBe('claude-opus-5-6');
    expect(after('--system-prompt')).toBe(readFileSync('curator/dossier-prompt.md', 'utf8'));
    const schema = JSON.parse(after('--json-schema')!) as object;
    expect(schema).toHaveProperty('properties.works');
    // Claude Code refuses a schema that names a later draft than 7
    expect(schema).not.toHaveProperty('$schema');
    expect(args.join('\n')).not.toContain(film(1));
  });

  it.each([
    ['no JSON', `console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: 'Here you go' }));`, 'not JSON'],
    ['another form', says(`{ basis: 'x' }`), 'does not match the schema'],
    ['a title that was not sent', says(`{ basis: 'It rests.', works: [{ point: 'A', titles: ['t98', 't99'] }], fails: [], exceptions: [], guesses: [], change: 'New.' }`), 'not in the input'],
    ['a failure', 'process.exit(3);', 'failed with status 3'],
  ])('are left as they were by a reply with %s', async (_case, answers, why) => {
    await household();
    const work = agent(await askRefresh(db, false, NOW), answers);
    vi.spyOn(process, 'stdin', 'get').mockReturnValue(Readable.from([work]) as unknown as typeof process.stdin);
    await expect(jobs['dossier-refresh:take']!([], db)).rejects.toThrow(why);
    expect(await readDossiers(db)).toHaveLength(1);
    expect(await db.select().from(dossierRefreshes)).toMatchObject([{ error: expect.stringContaining(why) }]);
    expect(await db.select().from(jobRuns)).toMatchObject([{ jobName: 'dossier-refresh', outcome: 'failed' }]);
  });

  it('are left as they were when an edit came first, no answer came, or one comes twice', async () => {
    const viewerId = await household();
    const asks = await askRefresh(db, false, NOW);
    const work = agent(asks, good);
    await addDossierVersion(db, { viewerId, body: 'Edited by hand', note: '', source: 'manual' });
    await expect(takeRefresh(db, work)).rejects.toThrow('the edit stands');
    await expect(takeRefresh(db, work)).rejects.toThrow('not open any more');
    expect((await readDossiers(db))[0]).toMatchObject({ body: 'Edited by hand' });
    await requestRefresh(db, 'alex', { runtime: 'host' });
    await expect(takeRefresh(db, printAsks(await askRefresh(db, false, day(1))))).rejects.toThrow('no answer');
  });

  it('are saved once when the same answer is handed in twice at once', async () => {
    await household();
    const work = agent(await askRefresh(db, false, NOW), good);
    const outcomes = await Promise.allSettled([takeRefresh(db, work), takeRefresh(db, work)]);
    expect(outcomes.map(({ status }) => status).sort()).toEqual(['fulfilled', 'rejected']);
    expect((await readDossiers(db)).map(({ version }) => version)).toEqual([2, 1]);
    expect(await db.select().from(dossierRefreshes)).toMatchObject([{ error: null }]);
  });

  it('that wait are dropped by a choice, which starts nothing', async () => {
    await household();
    await dropRequests(db);
    expect(await askRefresh(db, false, NOW)).toEqual([]);
    expect((await db.select().from(jobRequests)).every(({ finishedAt }) => finishedAt)).toBe(true);
  });
});

describe('categories sorted by Claude Code', () => {
  async function films(from: number, to: number) {
    const numbers = Array.from({ length: to - from + 1 }, (_, i) => from + i);
    await db.insert(titles).values(numbers.map((n) => ({ imdbId: id(n), name: film(n), type: 'movie' as const, overview: `About ${n}.`, enrichedAt: day(-1) })));
    await db.insert(imdbRatings).values(numbers.map((n) => ({ imdbId: id(n), averageRating: 8, voteCount: 100_000 - n })));
    await db.insert(titleSources).values(numbers.map((n) => ({ titleId: id(n), source: 'tmdb_discover' as const, firstSeenAt: day(-1) })));
  }
  /** A run over the catalogue, over or still open. */
  const catalogueRun = async (finishedAt: Date | null = day(-5)) => {
    const run = await startRun({ kind: 'all', versionId: await versionId(categoriesHash, definitions), model: 'made-up', startedAt: day(-6) });
    if (finishedAt) await db.update(categoryRuns).set({ finishedAt });
    return run;
  };
  const sorted = (category = 'sport') =>
    says(`{ titles: JSON.parse(input).map(({ number }) => ({ number, categories: [{ category: '${category}', reason: 'Made up.', verdict: 'about' }] })) }`);
  const judged = async () => (await db.select().from(titleJudgements).orderBy(asc(titleJudgements.titleId))).map(({ titleId }) => titleId);

  beforeEach(() => choose('categories'));

  it('come with IMDb’s genres as IMDb’s, as for the API', async () => {
    await films(1, 1);
    await db.insert(genres).values({ id: 18, name: 'Drama' });
    await db.insert(titleGenres).values({ titleId: id(1), genreId: 18 });
    await db.insert(titleImdbGenres).values(['Drama', 'Horror'].map((genre) => ({ titleId: id(1), genre })));
    await catalogueRun();
    const [ask] = await askCategories(db, NOW);
    expect(JSON.parse(ask!.input)).toMatchObject([{ number: 1, genres: ['Drama'], imdbGenres: ['Drama', 'Horror'] }]);
    expect(ask!.system).toBe(categoriesPrompt);
  });

  it('are stored through the checks of the API, at no cost, and each title once', async () => {
    await films(1, 12);
    await catalogueRun();
    const asks = await askCategories(db, NOW);
    expect(asks).toHaveLength(2);
    expect(JSON.parse(asks[0]!.input)).toHaveLength(10);
    // A second round finds the first under way
    expect(await askCategories(db, NOW)).toEqual([]);
    expect(await takeCategories(db, agent(asks, sorted()), NOW)).toEqual({ rowsWritten: 12 });
    expect(await judged()).toHaveLength(12);
    expect(await db.select().from(titleCategories)).toContainEqual(expect.objectContaining({ titleId: id(1), category: 'sport', verdict: 'about' }));
    expect(await db.select().from(categoryCalls)).toMatchObject([{ costUsd: 0, reservedUsd: 0 }, { costUsd: 0, reservedUsd: 0 }]);
    expect((await db.select().from(categoryRuns)).at(-1)).toMatchObject({ provider: 'host', kind: 'new', finishedAt: NOW });
    expect(await askCategories(db, day(1))).toEqual([]);
  });

  it.each([
    ['is no JSON', `console.log(JSON.stringify({ type: 'result', subtype: 'success', is_error: false, result: 'Sorted!' }));`],
    ['names an unknown category', sorted('no-such-category')],
    ['names a title that was not asked about', says(`{ titles: [{ number: 99, categories: [] }] }`)],
    ['never fitted the form', `console.log(JSON.stringify({ type: 'result', subtype: 'error_max_structured_output_retries', is_error: true })); process.exitCode = 1;`],
  ])('are left to the rules by a reply that %s, which counts as a try', async (_case, answers) => {
    await films(1, 2);
    await catalogueRun();
    await takeCategories(db, agent(await askCategories(db, NOW), answers), NOW);
    expect(await judged()).toEqual([]);
    expect(await db.select().from(titleCategories)).toEqual([]);
    expect(await db.select().from(categoryCallTitles)).toMatchObject([{ outcome: 'failed' }, { outcome: 'failed' }]);
  });

  it('are taken in although another reply cannot be stored, which counts as a try', async () => {
    await films(1, 12);
    await catalogueRun();
    // PostgreSQL holds no NUL in a text
    const reason = `input.includes('${film(1)}"') ? 'Made\\0up.' : 'Made up.'`;
    const work = agent(
      await askCategories(db, NOW),
      says(`{ titles: JSON.parse(input).map(({ number }) => ({ number, categories: [{ category: 'sport', reason: ${reason}, verdict: 'about' }] })) }`),
    );
    expect(await takeCategories(db, work, NOW)).toEqual({ rowsWritten: 2 });
    expect(await judged()).toHaveLength(2);
    expect((await db.select().from(categoryCallTitles)).filter(({ outcome }) => outcome === 'failed')).toHaveLength(10);
  });

  it('wait for another day, as if never asked, when the agent fails, which it tries twice', async () => {
    await films(1, 40);
    await catalogueRun();
    const asks = await askCategories(db, NOW);
    await expect(takeCategories(db, agent(asks, 'process.exit(1);'), NOW)).rejects.toThrow('4 of 4 requests came back empty');
    expect(calls()).toHaveLength(2);
    expect(new Set((await db.select().from(categoryCallTitles)).map(({ outcome }) => outcome))).toEqual(new Set(['unanswered']));
    expect(await askCategories(db, day(1))).toHaveLength(4);
  });

  it('are free again once the script has kept them for hours', async () => {
    await films(1, 2);
    await catalogueRun();
    const asks = await askCategories(db, NOW);
    expect(await askCategories(db, new Date(NOW.getTime() + 2 * 3_600_000))).toEqual([]);
    expect(await askCategories(db, new Date(NOW.getTime() + 3 * 3_600_000))).toHaveLength(1);
    await expect(takeCategories(db, agent(asks, sorted()), NOW)).rejects.toThrow('not open any more');
    expect(await judged()).toEqual([]);
  });

  it('are not given out before the run over the catalogue, which this provider cannot start', async () => {
    await films(1, 2);
    expect(await askCategories(db, NOW)).toEqual([]);
    const api = standIn();
    for (const order of [{ command: 'all' }, { command: 'titles', titleIds: [id(1)] }] satisfies Parameters<typeof categories>[1][]) {
      await expect(categories(db, order, { client: api.client, now: NOW })).rejects.toThrow('stays with the Claude API');
    }
    expect(api.calls).toEqual([]);
    expect(await db.$count(categoryCalls)).toBe(0);
  });

  it('chosen during a run over the catalogue act after it, so no title is asked about twice', async () => {
    await films(1, 3);
    const api = standIn(() => [{ category: 'sport' }]);
    await choose('categories', true, 'api');
    await categories(db, { command: 'all' }, { client: api.client, now: NOW });
    await choose('categories', true, 'host', NOW);
    await films(4, 5);
    expect(await askCategories(db, NOW)).toEqual([]);
    api.end();
    // The run goes on to its end with the API, and takes what is left of the catalogue
    await categories(db, { command: 'next' }, { client: api.client, now: NOW });
    api.end();
    await categories(db, { command: 'next' }, { client: api.client, now: NOW });
    expect(api.calls).not.toContain('message');
    expect([...api.titles].sort()).toEqual([1, 2, 3, 4, 5].map(film));
    expect((await db.select().from(categoryRuns)).every(({ finishedAt }) => finishedAt)).toBe(true);
    await films(6, 6);
    expect((await askCategories(db, NOW)).flatMap(({ input }) => JSON.parse(input) as { name: string }[]).map(({ name }) => name)).toEqual([film(6)]);
  });

  it('that the script still holds are not paid for once the API is chosen', async () => {
    await films(1, 2);
    await catalogueRun();
    const asks = await askCategories(db, NOW);
    await choose('categories', true, 'api', NOW);
    await films(3, 3);
    const api = standIn();
    await categories(db, { command: 'daily' }, { client: api.client, now: NOW });
    expect(api.calls).toEqual([]);
    await takeCategories(db, agent(asks, sorted()), NOW);
    await categories(db, { command: 'daily' }, { client: api.client, now: NOW });
    expect(api.titles).toEqual([film(3)]);
  });

  it('switched off during the script’s run are still taken in, and nothing new is given out', async () => {
    await films(1, 1);
    await catalogueRun();
    await choose('categories', true, 'host');
    const asks = await askCategories(db, NOW);
    await choose('categories', false, 'host', NOW);
    await takeCategories(db, agent(asks, sorted()), NOW);
    expect(await judged()).toEqual([id(1)]);
    expect(await giveToHost(db, 'categories', () => askCategories(db, day(1)), day(1))).toBeUndefined();
  });
});

it('hands out no more than the agent needs, and reads its own requests back', () => {
  const ask = { id: '1', model: 'm', effort: 'low', system: 's', schema: {}, input: 'i', seconds: 1 };
  expect(hostAskSchema.parse(JSON.parse(printAsks([ask])))).toEqual(ask);
});
