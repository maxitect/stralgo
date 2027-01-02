import { z } from 'zod';
import { learnerName, learnerTestKind, learnerTestState } from '../../db/schema/learners.js';

const learner = z.enum(learnerName.enumValues);
const kind = z.enum(learnerTestKind.enumValues);

/** Whether a figure of the learner is better than the engine's beyond its 95% interval. */
export const verdictOfFigure = z.enum(['better', 'worse', 'no clear difference']);

const compared = z.object({ engine: z.number(), learner: z.number(), verdict: verdictOfFigure });

export const testResultSchema = z.object({
  id: z.number(),
  kind,
  day: z.string(),
  /** Which one of its kind it is for the learner: each confirmation is one more chance to pass by luck. */
  number: z.number(),
  passed: z.boolean(),
  /** Whether it passed, and if not, on what. */
  said: z.string(),
  viewers: z.array(
    z.object({
      name: z.string(),
      /** The next watches found in the first 100, by the engine and with the learner. */
      next: compared.extend({ of: z.number() }).nullable(),
      /** The share of liked titles above disliked ones, without and with the learner. */
      order: compared.nullable(),
      /** The same for the learner on its own against taste on its own. */
      alone: compared.nullable(),
    }),
  ),
});

export const experimentSchema = z.object({
  id: learner,
  name: z.string(),
  about: z.string(),
  /** Why it cannot be asked about or tested on this server. */
  unavailable: z.string().nullable(),
  /** For a learner that a service runs: what the last check said where it can, and whether one can be asked for. */
  machine: z.object({ said: z.string().nullable(), checkable: z.boolean() }).nullable(),
  asking: z.boolean(),
  askedOn: z.string().nullable(),
  verdicts: z.number(),
  /** The test that waits or runs. */
  current: z
    .object({
      kind,
      state: z.enum(learnerTestState.enumValues).extract(['waiting', 'running', 'paused']),
      /** It gave way because the service does not answer. */
      lost: z.boolean(),
      /** The time still to go, where it can be told. */
      minutesLeft: z.number().nullable(),
      stopping: z.boolean(),
      /** Parts worked out, of how many. Null for a confirmation, which keeps none until it ends. */
      done: z.number().nullable(),
      of: z.number().nullable(),
    })
    .nullable(),
  /** How long a test is likely to take, in minutes. */
  minutes: z.number(),
  /** No new answer or watch since the last test, so another would say the same. */
  same: z.boolean(),
  /** What became of the latest test, where it ended without a result. */
  ended: z.string().nullable(),
  results: z.array(testResultSchema),
  newAnswers: z.array(z.object({ name: z.string(), answers: z.number(), pairs: z.number() })),
  pairsNeeded: z.number(),
  /** The confirmation that can be run now, with which one in the series it would be. */
  confirmation: z.number().nullable(),
});

export const experimentsPageSchema = z.object({ learners: z.array(experimentSchema) });

export const askingSchema = z.object({ learner, asking: z.boolean() });
export const testAskSchema = z.object({ learner, kind: kind.default('test') });
export const testStopSchema = z.object({ learner });
/** _Check again_, for the learner that a service runs. */
export const checkAskSchema = z.object({ learner: learner.extract(['tabpfn']) });

/** What _About_ has to say besides the sources: whether TabPFN runs here, which its licence asks to be named, where the source is, and the version. */
export const aboutSchema = z.object({ tabpfn: z.boolean(), source: z.url(), version: z.string() });
