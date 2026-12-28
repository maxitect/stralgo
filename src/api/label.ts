import { Hono } from 'hono';
import type { z } from 'zod';
import { posterUrl } from '../addon/catalog.js';
import type { AccessEnv } from '../auth/access.js';
import type { configSchema } from '../config.js';
import { rebuildAfterAnswers } from '../db/job-requests.js';
import { activeViewers, isLibraryTitle, readLabels, writeLabel } from '../db/labels.js';
import { readRatings } from '../db/title-facts.js';
import { labelEntries } from './label-entries.js';
import { type labelPageSchema, labelSchema } from './schema/label.js';

/** The Label page's data (SPEC §4.5, §8.3), under `/api/label`. */
export function labelApi(config: z.infer<typeof configSchema>) {
  const date = () => new Intl.DateTimeFormat(config.language, { dateStyle: 'medium', timeZone: config.timezone });
  const form = labelSchema(config.viewers.map(({ slug }) => slug));
  return new Hono<AccessEnv>()
    .get('/', async (c) => {
      const { viewers, unlabelled, labelled } = await labelEntries(new Date());
      const ratings = await readRatings([...unlabelled, ...labelled].map(({ titleId }) => titleId));
      const shown = ({ titleId, name, type, year, engagement, lastWatched, audience, seen }: (typeof labelled)[number]) => ({
        titleId,
        name,
        type,
        year: year ?? null,
        rating: ratings.get(titleId),
        poster: posterUrl(titleId),
        engagement,
        lastWatched: lastWatched ? date().format(lastWatched) : null,
        audience: viewers.filter(({ id }) => audience.includes(id)).map(({ slug }) => slug),
        seen,
      });
      return c.json({
        viewers: viewers.map(({ slug, name }) => ({ slug, name })),
        unlabelled: unlabelled.map(shown),
        labelled: labelled.map(shown),
      } satisfies z.infer<typeof labelPageSchema>);
    })
    .post('/', async (c) => {
      const parsed = form.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success || !(await isLibraryTitle(parsed.data.title))) return c.body(null, 400);
      const { title, viewers: slugs, seen } = parsed.data;
      const viewerIds = slugs
        ? (await activeViewers()).filter(({ slug }) => slugs.includes(slug)).map(({ id }) => id)
        : (await readLabels([title])).get(title)?.viewerIds;
      if (!viewerIds) return c.body(null, 400);
      await writeLabel(title, viewerIds, seen ? viewerIds : []);
      await rebuildAfterAnswers();
      return c.body(null, 204);
    });
}
