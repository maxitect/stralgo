import { Hono } from 'hono';
import type { z } from 'zod';
import { posterUrl } from '../addon/catalog.js';
import type { AccessEnv } from '../auth/access.js';
import type { configSchema } from '../config.js';
import { servedType } from '../db/home-rows.js';
import { isKnownTitle } from '../db/opinions.js';
import { addPick, readPicked, removePicks } from '../db/picks.js';
import { readSpans } from '../db/title-years.js';
import { PICKED_ROW } from '../addon/rows.js';
import { pickSchema, type pickedSchema } from './schema/picked.js';

/** The household's own row (SPEC §8.3), under `/api/picked`. It is no answer about taste. */
export function pickedApi(config: z.infer<typeof configSchema>) {
  return new Hono<AccessEnv>()
    .get('/', async (c) => {
      const picked = await readPicked();
      const spans = await readSpans(picked.map(({ titleId }) => titleId));
      const items = picked.map(({ titleId, name, type, releaseDate, addedBy }) => ({
        titleId,
        name,
        type,
        year: spans.get(titleId) ?? releaseDate?.slice(0, 4),
        poster: posterUrl(titleId),
        addedBy: addedBy ?? undefined,
      }));
      const on = !!(await servedType(config, PICKED_ROW));
      return c.json({ name: config.rows.picked, on, items } satisfies z.infer<typeof pickedSchema>);
    })
    .post('/', async (c) => {
      const parsed = pickSchema.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) return c.body(null, 400);
      const { title, on } = parsed.data;
      if (!(await isKnownTitle(title))) return c.body(null, 404);
      await (on ? addPick(title, c.var.principal.userId) : removePicks([title]));
      return c.body(null, 204);
    });
}
