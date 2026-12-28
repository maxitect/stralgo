import { Hono } from 'hono';
import type { z } from 'zod';
import { artUrl, posterUrl } from '../addon/catalog.js';
import type { AccessEnv } from '../auth/access.js';
import { readTitleCards } from '../db/opinions.js';
import { readTitleFacts } from '../db/title-facts.js';
import type { titleSummarySchema } from './schema/title.js';

/** One title's facts, for a caller who answers for no viewer (SPEC §8.3), under `/api/title`. */
export const titleApi = () =>
  new Hono<AccessEnv>().get('/:id', async (c) => {
    const id = c.req.param('id');
    const card = (await readTitleCards([id])).get(id);
    if (!card) return c.body(null, 404);
    const facts = (await readTitleFacts([id])).get(id)!;
    return c.json({ id, ...card, poster: posterUrl(id), art: artUrl(id), facts } satisfies z.infer<typeof titleSummarySchema>);
  });
