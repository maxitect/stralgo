import { Hono } from 'hono';
import type { z } from 'zod';
import { posterUrl } from '../addon/catalog.js';
import type { AccessEnv } from '../auth/access.js';
import { rebuildAfterAnswers } from '../db/job-requests.js';
import { activeViewers, isLibraryTitle, readLabels, writeLabel } from '../db/labels.js';
import { readRatings } from '../db/title-facts.js';
import { labelEntries } from './label-entries.js';
import { type labelPageSchema, labelSchema } from './schema/label.js';
import { type Answered, NOBODY } from '../db/audiences.js';
import { seenRaters } from '../db/opinions.js';

/** The Label page's data (SPEC §4.5, §8.3), under `/api/label`. */
export function labelApi() {
  return new Hono<AccessEnv>()
    .get('/', async (c) => {
      const { language, timezone } = c.var.config;
      const date = new Intl.DateTimeFormat(language, { dateStyle: 'medium', timeZone: timezone });
      const { viewers, unlabelled, labelled } = await labelEntries(c.var.db, new Date());
      const ratings = await readRatings([...unlabelled, ...labelled].map(({ titleId }) => titleId));
      const raters = await seenRaters(c.var.db);
      const shown = ({ titleId, name, type, year, engagement, lastWatched, audience, seen, unplayed }: (typeof labelled)[number]) => ({
        titleId,
        name,
        type,
        year: year ?? null,
        rating: ratings.get(titleId),
        poster: posterUrl(titleId),
        engagement,
        lastWatched: lastWatched ? date.format(lastWatched) : null,
        audience: viewers.filter(({ id }) => audience.includes(id)).map(({ slug }) => slug),
        seen,
        unplayed,
        stays: audience.length ? [] : viewers.filter(({ id }) => raters.get(titleId)?.includes(id)).map(({ slug }) => slug),
      });
      return c.json({
        viewers: viewers.map(({ slug, name }) => ({ slug, name })),
        unlabelled: unlabelled.map(shown),
        labelled: labelled.map(shown),
      } satisfies z.infer<typeof labelPageSchema>);
    })
    .post('/', async (c) => {
      const form = labelSchema(c.var.config.viewers.map(({ slug }) => slug));
      const parsed = form.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success || !(await isLibraryTitle(c.var.db, parsed.data.title))) return c.body(null, 400);
      const { title, viewers: slugs, seen } = parsed.data;
      let answered: Answered | undefined;
      if (slugs === NOBODY) answered = NOBODY;
      else if (slugs) answered = (await activeViewers(c.var.db)).filter(({ slug }) => slugs.includes(slug)).map(({ id }) => id);
      else {
        const stored = (await readLabels(c.var.db, [title])).get(title)?.viewerIds;
        answered = stored && (stored.length ? stored : NOBODY);
      }
      if (!answered) return c.body(null, 400);
      await writeLabel(c.var.db, title, answered, seen && answered !== NOBODY ? answered : []);
      await rebuildAfterAnswers(c.var.db);
      return c.body(null, 204);
    });
}
