import { Hono } from 'hono';
import type { z } from 'zod';
import type { AccessEnv } from '../auth/access.js';
import type { configSchema } from '../config.js';
import { LEARNER_CHECK, LEARNER_TEST, requestJob } from '../db/job-requests.js';
import { runsInstance } from '../db/accounts.js';
import { activeViewers } from '../db/labels.js';
import {
  addTest,
  changedSince,
  type Learner,
  type LearnerTest,
  readFigures,
  readParts,
  readPoints,
  readService,
  readTests,
  stopTest,
  unfinishedTest,
} from '../db/learners.js';
import { hiddenLearners } from '../db/strategies.js';
import { readLearnerChoices, saveLearnerChoice } from '../db/settings.js';
import { learnerName } from '../db/schema/index.js';
import { latestVersionRun, readVersionAnswers, versionRunsOf } from '../db/versions.js';
import { params } from '../engine/params.js';
import { SOURCE_URL } from '../source-url.js';
import { VERSION } from '../version.js';
import { countVectors } from '../db/embeddings.js';
import { tabpfnVerdict, verdictOf as machineVerdict } from '../jobs/learner-machine.js';
import { confirmable } from '../jobs/learner-test.js';
import { nextComparison } from '../jobs/strategy-results.js';
import type { errorSchema } from './schema/accounts.js';
import {
  type aboutSchema,
  askingSchema,
  checkAskSchema,
  type experimentSchema,
  type experimentsPageSchema,
  testAskSchema,
  type testResultSchema,
  testStopSchema,
} from './schema/experiments.js';
import type { HouseholdDb } from '../db/index.js';

type Config = z.infer<typeof configSchema>;
type Experiment = z.infer<typeof experimentSchema>;
type Result = z.infer<typeof testResultSchema>;
type Viewers = Awaited<ReturnType<typeof activeViewers>>;
type Figure = Awaited<ReturnType<typeof readFigures>>[number];

const ABOUT: Record<Learner, Pick<Experiment, 'name' | 'about'>> = {
  linear: {
    name: 'The linear model',
    about: 'A small model that learns from your answers which titles you like and which you do not.',
  },
  tabpfn: {
    name: 'TabPFN',
    about: 'A pretrained model that learns from your answers. It needs far more of the server than the linear one. A graphics card can be used, which is untried.',
  },
};

// SPEC §9.2: what each point of the protocol says when it fails
export const FAILED: Record<number, string> = {
  1: 'something got worse',
  2: 'nothing got clearly better',
  3: 'it got worse among titles about as popular as each other',
  4: 'the rows held fewer titles you liked, or more you refused',
  5: 'one viewer would lose out in For Us',
  6: 'the new answers did not agree',
};

const dayFormat = ({ language, timezone }: Config) => new Intl.DateTimeFormat(language, { dateStyle: 'medium', timeZone: timezone });

const verdictOf = ({ low, high }: Figure) =>
  low != null && low > 0 ? ('better' as const) : high != null && high < 0 ? ('worse' as const) : ('no clear difference' as const);

function viewerResults(figures: Figure[], viewers: Viewers, names: (slug: string) => string): Result['viewers'] {
  return viewers.flatMap(({ id, slug }) => {
    const own = figures.filter((one) => one.viewerId === id);
    if (!own.length) return [];
    const of = (measure: Figure['measure']) => own.find((one) => one.measure === measure);
    const side = (figure: Figure | undefined) =>
      figure ? { engine: figure.engine, learner: figure.learner, verdict: verdictOf(figure) } : null;
    const [hits, recall] = [of('hits_5'), of('recall_5')];
    return [
      {
        name: names(slug),
        next: hits && recall ? { engine: hits.engine, learner: hits.learner, of: hits.of!, verdict: verdictOf(recall) } : null,
        order: side(of('order')),
        alone: side(of('order_alone')),
      },
    ];
  });
}

async function results(db: HouseholdDb, config: Config, done: LearnerTest[], viewers: Viewers): Promise<Result[]> {
  const ids = done.map(({ id }) => id);
  const figures = await readFigures(db, ids);
  const points = await readPoints(db, ids);
  const date = dayFormat(config);
  const names = (slug: string) => config.viewers.find((one) => one.slug === slug)?.name ?? slug;
  return done.map((test) => {
    const failed = points.filter((one) => one.testId === test.id && !one.passed);
    const passed = failed.length === 0;
    const own = figures.filter((one) => one.testId === test.id);
    const scored = viewerResults(own, viewers, names);
    // The list is the latest first
    const number = done.filter((one) => one.kind === test.kind && one.id <= test.id).length;
    const listed = (some: string[]) => new Intl.ListFormat('en').format(some);
    const untested = viewers.map(({ slug }) => names(slug)).filter((name) => !scored.some((one) => one.name === name));
    const only = scored.length === 1 && untested.length ? 'only ' : '';
    const verdict = !passed
      ? `It did not pass: ${failed.map(({ point }) => FAILED[point]).join('; ')}.`
      : test.kind === 'test'
        ? 'It passed what a test can settle. Only a confirmation on new answers can pass it.'
        : `It passed confirmation ${number}, for ${only}${listed(scored.map(({ name }) => name))}. Nothing changes: serving it would be a change of its own.`;
    const missed =
      test.kind === 'confirmation' && untested.length ? ` Not tested, without enough new answers: ${listed(untested)}.` : '';
    // A learner that a service runs says which device its figures are of
    const ran = test.device ? ` It ran on the ${test.device === 'cuda' ? 'graphics card' : 'processor'}.` : '';
    const said = `${verdict}${missed}${ran}`;
    return {
      id: test.id,
      kind: test.kind,
      day: date.format(test.finishedAt!),
      number,
      passed,
      said,
      viewers: scored,
    };
  });
}

/** What the service's learner adds: what the last check says, and the times worked out from it and from its calls. */
async function ofService(learner: Learner, current: LearnerTest | undefined, viewers: number, ofInstance: boolean) {
  if (learner !== 'tabpfn') return undefined;
  const service = await readService(learner);
  const verdict = machineVerdict(service, await countVectors());
  const canRun = verdict.state === 'can run';
  const perCall = current?.fetched ? current.fetchSeconds / current.fetched : canRun ? verdict.callSeconds : undefined;
  const calls = current?.calls ?? params.learner_test_calls_per_viewer * viewers;
  return {
    unavailable: canRun ? null : verdict.said,
    machine: { said: canRun ? verdict.said : null, checkable: !!service && ofInstance },
    minutes: canRun ? (verdict.callSeconds * params.learner_test_calls_per_viewer * viewers) / 60 : 0,
    minutesLeft: current && perCall !== undefined ? (perCall * Math.max(calls - current.fetched, 1)) / 60 : null,
    lost: current?.state === 'paused' && service?.answering === false,
  };
}

const whole = (minutes: number) => Math.max(1, Math.round(minutes));

async function experiment(db: HouseholdDb, config: Config, learner: Learner, tests: LearnerTest[], viewers: Viewers): Promise<Experiment> {
  const choice = (await readLearnerChoices(db)).get(learner);
  const viewerIds = viewers.map(({ id }) => id);
  const own = tests.filter((one) => one.learner === learner);
  const done = own.filter((one) => one.state === 'done');
  const [latest] = own;
  const current = own.find((one) => !one.finishedAt);
  const lastTest = done.find((one) => one.kind === 'test');
  const offer = await confirmable(db, learner, viewerIds);
  const [asked] = await versionRunsOf(db, learner);
  // SPEC §9.7: one they had seen counts for neither side
  const verdicts = (await readVersionAnswers(db, viewerIds)).filter((one) => one.version === learner && one.verdict !== 'seen').length;
  const names = new Map(config.viewers.map(({ slug, name }) => [slug, name]));
  const parts = current?.kind === 'test' ? (await readParts(db, current.id)).length : null;
  const service = await ofService(learner, current, viewers.length, await runsInstance(db));
  return {
    id: learner,
    ...ABOUT[learner],
    unavailable: service?.unavailable ?? null,
    machine: service?.machine ?? null,
    asking: !!choice?.asking,
    askedOn: asked ? dayFormat(config).format(asked.createdAt) : null,
    verdicts,
    current: current
      ? {
          kind: current.kind,
          state: current.state as NonNullable<Experiment['current']>['state'],
          stopping: current.stopRequested,
          lost: service?.lost ?? false,
          minutesLeft: service?.minutesLeft == null ? null : whole(service.minutesLeft),
          done: parts,
          // Three parts for each viewer, and four of them all together
          of: parts === null ? null : 3 * viewers.length + 4,
        }
      : null,
    minutes: lastTest ? whole(lastTest.seconds / 60) : service ? whole(service.minutes) : params.learner_test_usual_minutes,
    same: !!lastTest && !(await changedSince(db, lastTest)),
    ended:
      latest?.state === 'stopped'
        ? 'The last one was stopped. It kept no figure.'
        : latest?.state === 'failed'
          ? `The last one failed: ${latest.error}`
          : null,
    results: await results(db, config, done, viewers),
    newAnswers: viewers.map(({ id, slug }) => ({ name: names.get(slug) ?? slug, ...offer.pairs.get(id)! })),
    pairsNeeded: params.confirm_min_pairs,
    confirmation: offer.offered ? done.filter((one) => one.kind === 'confirmation').length + 1 : null,
  };
}

async function page(db: HouseholdDb, config: Config): Promise<z.infer<typeof experimentsPageSchema>> {
  const tests = await readTests(db);
  const viewers = await activeViewers(db);
  const learners = [];
  const hidden = await hiddenLearners();
  for (const learner of learnerName.enumValues) if (!hidden.has(learner)) learners.push(await experiment(db, config, learner, tests, viewers));
  return { learners };
}

/** Why the learner cannot be run: it is offered to nobody, or the last check of the server says so. */
async function notAllowed(learner: Learner): Promise<string | undefined> {
  if ((await hiddenLearners()).has(learner)) return 'That is not offered on this server.';
  if (learner !== 'tabpfn') return undefined;
  const verdict = await tabpfnVerdict();
  return verdict.state === 'can run' ? undefined : verdict.said;
}

/** What _About_ names besides its sources (SPEC §10.9). */
export const aboutApi = () =>
  new Hono<AccessEnv>().get('/', async (c) =>
    c.json({ tabpfn: !!(await readService('tabpfn'))?.answering, source: SOURCE_URL, version: VERSION } satisfies z.infer<typeof aboutSchema>),
  );

/**
 * The learners that are experiments (SPEC §8.3), under `/api/experiments`. Nothing is computed here: a test is asked
 * of the scheduler.
 */
export function experimentsApi() {
  return new Hono<AccessEnv>()
    .get('/', async (c) => c.json(await page(c.var.db, c.var.config)))
    .post('/asking', async (c) => {
      const parsed = askingSchema.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) return c.body(null, 400);
      const { learner, asking } = parsed.data;
      const refused = asking ? await notAllowed(learner) : undefined;
      if (refused) return c.json({ error: refused } satisfies z.infer<typeof errorSchema>, 409);
      await saveLearnerChoice(c.var.db, learner, asking);
      if (asking) await requestJob(c.var.db, 'experiments');
      // Off ends the asking at once: a comparison with no title to ask about takes the learner's place
      else if ((await latestVersionRun(c.var.db))?.version === learner) await nextComparison(c.var.db, 'engine');
      return c.body(null, 204);
    })
    .post('/test', async (c) => {
      const parsed = testAskSchema.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) return c.body(null, 400);
      const { learner, kind } = parsed.data;
      const refuse = (error: string) => c.json({ error } satisfies z.infer<typeof errorSchema>, 409);
      // A second press while one waits or runs starts nothing
      if (await unfinishedTest(c.var.db)) return c.body(null, 204);
      const refused = await notAllowed(learner);
      if (refused) return refuse(refused);
      if (kind === 'confirmation') {
        const viewerIds = (await activeViewers(c.var.db)).map(({ id }) => id);
        if (!(await confirmable(c.var.db, learner, viewerIds)).offered) return refuse('There is nothing to confirm yet.');
      } else {
        const last = (await readTests(c.var.db)).find((one) => one.learner === learner && one.kind === 'test' && one.state === 'done');
        if (last && !(await changedSince(c.var.db, last))) {
          return refuse('The result would be the same: there is no new answer or watch since the last test.');
        }
      }
      const made = await addTest(c.var.db, learner, kind);
      if (made) await requestJob(c.var.db, LEARNER_TEST, String(made.id));
      return c.body(null, 204);
    })
    .post('/stop', async (c) => {
      const parsed = testStopSchema.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) return c.body(null, 400);
      const stopping = await stopTest(c.var.db, parsed.data.learner);
      // The run that had it may be gone. Where it is not, this one finds the test ended
      if (stopping) await requestJob(c.var.db, LEARNER_TEST, String(stopping.id));
      return c.body(null, 204);
    })
    .post('/check', async (c) => {
      const parsed = checkAskSchema.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) return c.body(null, 400);
      if (!(await runsInstance(c.var.db))) {
        return c.json({ error: 'The check is for whoever runs this server to start.' } satisfies z.infer<typeof errorSchema>, 403);
      }
      if (await readService(parsed.data.learner)) await requestJob(c.var.db, LEARNER_CHECK);
      return c.body(null, 204);
    });
}
