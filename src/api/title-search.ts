import { type Context, Hono } from 'hono';
import type { z } from 'zod';
import { posterUrl } from '../addon/catalog.js';
import type { AccessEnv } from '../auth/access.js';
import type { configSchema } from '../config.js';
import { usernames } from '../db/accounts.js';
import { localDate } from '../day.js';
import { readTitleCards, readViewerOpinions } from '../db/opinions.js';
import { searchQuerySchema } from './schema/search.js';
import type { searchPageSchema, subjectCardSchema } from './schema/title-search.js';
import { searchGroups } from './search-groups.js';
import { tasteCard } from './tastes-questions.js';
import { whyNot } from './why-not.js';

/** The search on every page (SPEC §8.3), under `/api/search`: with a viewer in the address, their answers too. */
export function searchApi(config: z.infer<typeof configSchema>) {
  const found = async (c: Context<AccessEnv>, viewerId?: number) => {
    const query = searchQuerySchema.safeParse(c.req.query());
    if (!query.success) return c.body(null, 400);
    const { q, group, from } = query.data;
    const groups = q.trim() ? await searchGroups(q.trim(), group, from) : [];
    const ids = [...new Set(groups.flatMap((one) => one.ids))];
    const cards = await readTitleCards(ids);
    const answers = new Map(
      viewerId === undefined ? [] : (await readViewerOpinions(viewerId)).map((one) => [one.titleId, one]),
    );
    const names = await usernames();
    const notes = viewerId === undefined ? undefined : await whyNot(ids, viewerId, localDate(config.timezone, new Date()));
    return c.json({
      groups: groups.map(({ ids: shown, ...one }) => ({
        ...one,
        titles: shown.flatMap((id) => {
          const card = cards.get(id);
          if (!card) return [];
          const { name, type, year } = card;
          const answer = answers.get(id);
          const given = { opinion: answer?.opinion, givenBy: names.get(answer?.givenBy ?? '') };
          return [{ id, name, type, year, poster: posterUrl(id), ...given, note: notes?.get(id) }];
        }),
      })),
    } satisfies z.infer<typeof searchPageSchema>);
  };
  return new Hono<AccessEnv>()
    .get('/', (c) => found(c))
    .get('/:viewer', (c) => found(c, c.var.viewer.id))
    .get('/:viewer/card', async (c) => {
      const id = c.req.query('subject') ?? '';
      const card = /^(p\d{1,9}|c:[a-z0-9-]{1,100})$/.test(id) ? await tasteCard(c.var.viewer.id, id) : undefined;
      return card ? c.json(card satisfies z.infer<typeof subjectCardSchema>) : c.body(null, 404);
    });
}
