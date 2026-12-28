import type { Context } from 'hono';
import type { z } from 'zod';
import type { errorSchema } from './schema/accounts.js';

/** The refusal of an answer for somebody over one they gave themselves (SPEC §8.3). */
export const theirOwn = (c: Context) =>
  c.json({ error: 'They have answered this themselves.' } satisfies z.infer<typeof errorSchema>, 409);
