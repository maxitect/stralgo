import { z } from 'zod';
import { MAX_PASSWORD } from '../../auth/limits.js';

/** Why the library was not read. `key`, `no key` and `unreadable` ask the admin to connect Stremio. */
export const stremioProblemSchema = z.enum(['key', 'no key', 'unreadable', 'unreachable', 'other']);

export const statusAlertSchema = z.object({
  /** The names of the jobs that failed at their last run. */
  failed: z.array(z.string()),
  stremio: stremioProblemSchema.nullable(),
  /** Whether something of TMDB's is older than it may be. */
  tmdbLate: z.boolean(),
});

export const statusJobSchema = z.object({
  id: z.string(),
  name: z.string(),
  about: z.string(),
  last: z
    .object({
      when: z.string(),
      outcome: z.enum(['succeeded', 'failed', 'running', 'left_out']),
      /** What went wrong, in fixed words. An error is never sent: it may hold an address. */
      note: z.string().nullable(),
    })
    .nullable(),
  due: z.string().nullable(),
  failed: z.boolean(),
  /** Asked for and not started yet. */
  asked: z.boolean(),
  /** What a page can ask of the job, if anything. */
  run: z
    .object({
      /** What the run may cost: a paid job starts only once this was agreed to. */
      cost: z.string().nullable(),
      /** Why it cannot be asked for now. */
      blocked: z.string().nullable(),
    })
    .nullable(),
});

export const statusSchema = z.object({
  jobs: z.array(statusJobSchema),
  stremio: z.object({
    /** When the library was last read. */
    read: z.string().nullable(),
    problem: stremioProblemSchema.nullable(),
  }),
  /** Null where somebody else runs the server: a backup holds every household. So is the age of TMDB's data. */
  backups: z
    .object({
      /** Whether this process sees the directory the dumps are written to. */
      visible: z.boolean(),
      last: z.object({ when: z.string(), size: z.string() }).nullable(),
    })
    .nullable(),
  /** When the oldest thing of TMDB's was read, and whether it is older than `limit` days. Null with nothing stored. */
  tmdb: z.object({ oldest: z.string(), days: z.number(), limit: z.number(), late: z.boolean() }).nullable(),
  /** What Stremio's players told on each of the last days that had any, the latest first. */
  playerEvents: z.array(z.object({ day: z.string(), start: z.number(), pause: z.number(), stop: z.number() })),
  /** Every category run that is not over, however old. */
  categoryRuns: z.array(z.object({ id: z.number(), about: z.string() })),
  /** Backups and the shared jobs are the system admin's. */
  forServer: z.boolean(),
});

export const runJobSchema = z.object({ job: z.string().max(100), paid: z.boolean().default(false) });

export const downloadSchema = z.object({ password: z.string().max(MAX_PASSWORD) });
