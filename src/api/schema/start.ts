import { z } from 'zod';

/** A step of the setup. `later`: the library does not yet allow it. */
const stepSchema = z.object({
  id: z.string(),
  name: z.string(),
  why: z.string(),
  state: z.enum(['done', 'todo', 'later']),
  /** Null where there is no page of the caller's to open. */
  href: z.string().nullable(),
});

export const startSchema = z.object({
  putAway: z.boolean(),
  /** The first jobs. `help` says what to do about one that failed, and never quotes its error. */
  jobs: z.array(
    z.object({
      name: z.string(),
      state: z.enum(['waiting', 'running', 'done', 'failed']),
      help: z.string().nullable(),
    }),
  ),
  /** Whether the admin may ask for the first jobs again: one failed, and there are no rows yet. */
  retry: z.boolean(),
  /** How many titles today's rows hold. 0: there are no rows yet. */
  titles: z.number(),
  apply: z.object({
    /** Asked for with no wait. */
    waiting: z.boolean(),
    running: z.boolean(),
    /** A scheduled job is about to start, so that a request waits until it has. */
    held: z.boolean(),
  }),
  /** The household's steps, for the admin alone. */
  household: z.array(stepSchema),
  /** For an invited household's admin: whether its addon has an address, which is shown once. Null for everybody else. */
  addon: z.object({ made: z.boolean() }).nullable(),
  /** Each viewer's own steps. `mine`: the caller answers for them. */
  viewers: z.array(z.object({ slug: z.string(), name: z.string(), mine: z.boolean(), steps: z.array(stepSchema) })),
});

export const putAwaySchema = z.object({ away: z.boolean() });
