import { Hono } from 'hono';
import type { z } from 'zod';
import { type AccessEnv, type Principal, viewersFor } from '../auth/access.js';
import type { configSchema } from '../config.js';
import { claimedViewerIds, runsInstance } from '../db/accounts.js';
import { dossierSubjects, readDossiers } from '../db/dossiers.js';
import { isOfInstance, latestJobRuns } from '../db/job-run.js';
import { requestJob, waitingRequests } from '../db/job-requests.js';
import { activeViewers } from '../db/labels.js';
import { latestRunItems, latestSucceededRun } from '../db/latest-run.js';
import { libraryCounts } from '../db/library-counts.js';
import { countRatings, hasEmbeddedTitles, isPutAway, setPutAway } from '../db/setup.js';
import { stremioSwitches } from '../db/settings.js';
import { chainsSince, stremioKey } from '../db/stremio-connection.js';
import { readAnnouncement, startsAt } from '../db/stremio-likes.js';
import { countTastes } from '../db/tastes.js';
import { params } from '../engine/params.js';
import { everyClock, holdOver } from '../schedule.js';
import { putAwaySchema, type startSchema } from './schema/start.js';
import { lastSyncProblem } from './status-jobs.js';
import { FIRST_HOUSEHOLD, type HouseholdDb } from '../db/index.js';
import { firstToken, newToken } from '../db/households.js';
import { ownHousehold } from '../db/welcome.js';
import { addressOf } from './accounts.js';
import { addonAskSchema, type addonSchema } from './schema/welcome.js';

type Config = z.infer<typeof configSchema>;
type Start = z.infer<typeof startSchema>;
type Step = Start['household'][number];

// The first jobs in the order they run, and what to do when one of a group fails. No error is ever quoted: it may
// hold an address
const JOBS = [
  { name: 'Read the watch history', jobs: ['sync'], help: 'Check the Stremio key: More, then Is it working?, connects Stremio again.' },
  { name: 'Look up titles', jobs: ['enrich', 'expand tmdb_related'], help: 'Check the TMDB key in deploy/.env.' },
  {
    name: 'Prepare titles for matching',
    jobs: ['embed'],
    help: 'Check the Gemini key in deploy/.env. Until this works, new titles do not reach the rows.',
  },
  { name: 'Fetch ratings', jobs: ['ratings'], help: 'IMDb’s file could not be downloaded. It is tried again tomorrow.' },
  { name: 'Make the rows', jobs: ['rebuild'], help: 'It needs prepared and rated titles: see the steps above.' },
];

async function jobStates(db: HouseholdDb, isAdmin: boolean): Promise<Start['jobs']> {
  // The key of Stremio is each household's own. The other keys and the log are for whoever has the server
  const hasServer = isAdmin && (await runsInstance(db));
  const runs = await latestJobRuns(db, JOBS.flatMap((group) => group.jobs));
  const who = hasServer ? 'The scheduler’s log says why.' : 'Ask whoever runs this to look.';
  return JOBS.map(({ name, jobs, help }) => {
    const found = jobs.map((job) => runs.find((run) => run.jobName === job)?.outcome);
    const state = found.includes('running')
      ? 'running'
      : found.includes('failed')
        ? 'failed'
        : found.every((outcome) => outcome === 'succeeded')
          ? 'done'
          : 'waiting';
    return { name, state, help: state === 'failed' ? (hasServer || (isAdmin && jobs.includes('sync')) ? `${help} ${who}` : who) : null };
  });
}

/** What stralgo writes to Stremio as the switches stand, said before anything is written (SPEC §4.4). */
async function whatIsWritten(db: HouseholdDb, config: Config, now: Date): Promise<string> {
  const { marks, likes } = await stremioSwitches(db, config);
  const announced = await readAnnouncement(db);
  // Marks that a person switched on in the app are not announced, and wait only for a day that runs already
  const waits = marks.on && (announced ? startsAt(announced) > now : marks.by !== 'app');
  const day = 'from a day after your notifications say so';
  const marked = 'films you answer as seen are marked as watched';
  const said = marks.on
    ? !waits
      ? `${marked}.`
      : marks.by === 'file'
        ? `${marked}, and those answered before ${day}.`
        : `${marked}, ${day}.`
    : '';
  const liked = likes.on ? (marks.on ? 'Likes and loves are sent too.' : 'likes and loves are sent. Films are not marked as watched.') : 'Likes are off.';
  if (!marks.on && !likes.on) return 'It writes nothing there: marks and likes are both off. The switches are under More, Settings.';
  return `It also writes there: ${[said, liked].filter(Boolean).join(' ')} The switches are under More, Settings.`;
}

async function householdSteps(db: HouseholdDb, config: Config, principal: Principal): Promise<Step[]> {
  const viewers = await activeViewers(db);
  const names = new Intl.ListFormat('en-GB').format(viewers.map(({ name }) => name));
  const step = (id: string, name: string, why: string, state: Step['state'], href: string | null = null) => ({
    id,
    name,
    why,
    state,
    href,
  });
  const account = step(
    'account',
    'Admin account',
    principal.viewerId === null ? 'You are signed in. If you watch too, say which viewer you are.' : 'You are signed in',
    'done',
    '/accounts',
  );
  const household = step('household', 'Your household', `${names}, in ${config.region}`, 'done');
  const connected = (await stremioKey(db)).key !== null && (await lastSyncProblem(db)) !== 'key';
  const stremio = step(
    'stremio',
    'Connect Stremio',
    `So that it sees what is watched. ${await whatIsWritten(db, config, new Date())}`,
    connected ? 'done' : 'todo',
    '/status',
  );
  // SPEC §4.5: one viewer has nobody to invite or to tell apart
  if (viewers.length < 2) return [account, stremio, household];
  const claimed = await claimedViewerIds(db);
  const { library, manual, queued } = await libraryCounts(db);
  const labelled = queued === 0 || manual >= params.setup_labels_enough;
  return [
    account,
    stremio,
    step(
      'people',
      'Other people',
      'So that each answers for themselves, on their own phone',
      viewers.every(({ id }) => claimed.has(id)) ? 'done' : 'todo',
      '/accounts',
    ),
    household,
    step(
      'labels',
      'Who watched what',
      'Tells one person’s taste from another’s.',
      !library ? 'later' : labelled ? 'done' : 'todo',
      '/label',
    ),
  ];
}

async function viewerSteps(db: HouseholdDb, principal: Principal): Promise<Start['viewers']> {
  const mine = new Set((await viewersFor(db, principal)).map(({ id }) => id));
  const active = await activeViewers(db);
  const shown = principal.isAdmin ? active : active.filter(({ id }) => mine.has(id));
  const written = new Set((await readDossiers(db)).map(({ viewerId }) => viewerId));
  const ready = await hasEmbeddedTitles();
  return Promise.all(
    dossierSubjects(shown)
      .flatMap(({ viewerId }) => shown.filter(({ id }) => id === viewerId))
      .map(async ({ id, slug, name }) => {
        const own = mine.has(id);
        const rated = await countRatings(db, id);
        const enough = rated >= params.setup_ratings_enough;
        const step = (stepId: string, title: string, why: string, state: Step['state'], href: string) => ({
          id: `${stepId}:${slug}`,
          name: title,
          why,
          state,
          href: own ? href : null,
        });
        const steps = [
          step(
            'rate',
            'Rate some titles',
            `${rated} rated. It learns from what you liked and what you did not.`,
            enough ? 'done' : ready ? 'todo' : 'later',
            `/rate/${slug}`,
          ),
          step(
            'tastes',
            'Set your tastes',
            '“Never” keeps a genre out of your rows',
            (await countTastes(db, id)) ? 'done' : 'todo',
            `/tastes/${slug}`,
          ),
          step(
            'dossier',
            'Read your dossier',
            'What is written about your taste. Strike what is wrong.',
            written.has(id) ? 'done' : 'todo',
            `/dossier#viewer-${slug}`,
          ),
        ];
        return { slug, name, mine: own, steps };
      }),
  );
}

/** Asks for the first jobs again, one after another, so that they are claimed in this order. */
export async function requestFirstJobs(db: HouseholdDb): Promise<void> {
  const ofInstance = await runsInstance(db);
  for (const job of JOBS.flatMap((group) => group.jobs)) {
    const [name, argument] = job.split(' ');
    // What the instance runs for all is asked for by whoever runs it
    if (!ofInstance && isOfInstance(job)) continue;
    await requestJob(db, name!, argument);
  }
}

/** The data of the setup flow (SPEC §8.3), under `/api/start`. `file` is `config.json`, and `token` the first household's. */
export function startApi(file: Config, token: string) {
  return new Hono<AccessEnv>()
    .get('/', async (c) => {
      const { principal } = c.var;
      const jobs = await jobStates(c.var.db, principal.isAdmin);
      // A favourite's row may repeat a title
      const titles = new Set((await latestRunItems(c.var.db))?.items.map(({ titleId }) => titleId)).size;
      // One that waits for the answers to stop leaves Apply now to bring it forward
      const waiting = (await waitingRequests(c.var.db, 'rebuild')).some((request) => !request.notBefore);
      return c.json({
        putAway: await isPutAway(c.var.db, principal.userId),
        jobs,
        retry: principal.isAdmin && !titles && !waiting && jobs.some((job) => job.state === 'failed'),
        titles,
        apply: {
          waiting,
          running: jobs.at(-1)!.state === 'running',
          held: holdOver(await everyClock(file), new Date()) === 'all',
        },
        household: principal.isAdmin ? await householdSteps(c.var.db, c.var.config, principal) : [],
        addon: principal.isAdmin && c.var.db.household !== FIRST_HOUSEHOLD ? { made: (await ownHousehold(c.var.db)).hasToken } : null,
        viewers: await viewerSteps(c.var.db, principal),
      } satisfies Start);
    })
    .post('/put-away', async (c) => {
      const parsed = putAwaySchema.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) return c.body(null, 400);
      await setPutAway(c.var.db, c.var.principal.userId, parsed.data.away);
      return c.body(null, 204);
    })
    // The one place that tells an addon's address, to its household's admin (SPEC §10.5)
    .post('/addon', async (c) => {
      const parsed = addonAskSchema.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) return c.body(null, 400);
      const { household } = c.var.db;
      const answer = (own: string) => c.json({ url: addressOf(c, `/${own}/manifest.json`) } satisfies z.infer<typeof addonSchema>);
      // Changed on the server alone, so `again` makes nothing
      if (household === FIRST_HOUSEHOLD) return answer(token);
      // Shown this once: its hash alone is stored
      const made = parsed.data.again ? await newToken(household) : await firstToken(household);
      if (!made) return c.json({ error: 'Its address was shown already. Make a new one if you no longer have it.' }, 409);
      return answer(made);
    })
    .post('/apply', async (c) => {
      if (!(await chainsSince(c.var.db))) return c.json({ error: 'Connect Stremio first: the rows are made from what was watched there.' }, 409);
      // Anyone signed in may ask, so nobody can keep the scheduler busy. A failed run may be asked for again at once
      const made = (await latestSucceededRun(c.var.db))?.createdAt;
      if (made && Date.now() - made.getTime() < params.apply_gap_minutes * 60_000) {
        return c.json({ error: 'The rows have just been made. Try again in a few minutes.' }, 409);
      }
      await requestJob(c.var.db, 'rebuild');
      return c.body(null, 204);
    })
    .post('/retry', async (c) => {
      // Only while there is nothing to show: afterwards the daily chain is the retry
      if (await latestRunItems(c.var.db)) return c.body(null, 409);
      await requestFirstJobs(c.var.db);
      return c.body(null, 204);
    });
}
