import { Hono } from 'hono';
import type { z } from 'zod';
import { type AccessEnv, viewersFor } from '../auth/access.js';
import type { configSchema } from '../config.js';
import {
  dismissForUs,
  dismissForViewer,
  markSeenElsewhere,
  undoForUs,
  undoForViewer,
  undoSeenElsewhere,
} from '../db/dismissals.js';
import { rebuildAfterAnswers } from '../db/job-requests.js';
import { activeViewers } from '../db/labels.js';
import { isKnownTitle } from '../db/opinions.js';
import { dismissEntries } from './dismiss-entries.js';
import { searchQuerySchema } from './schema/search.js';
import { type dismissPageSchema, dismissSchema, searchSchema } from './schema/dismiss.js';

/** The data of the "Not for me" page (SPEC §8.3), under `/api/dismiss`. */
export function dismissApi(config: z.infer<typeof configSchema>) {
  const date = () => new Intl.DateTimeFormat(config.language, { dateStyle: 'medium', timeStyle: 'short', timeZone: config.timezone });
  const form = dismissSchema(config.viewers.map(({ slug }) => slug));
  return new Hono<AccessEnv>()
    .get('/', async (c) => {
      const query = searchSchema.parse(c.req.query('q') ?? '');
      const mine = await viewersFor(c.var.principal);
      const group = searchQuerySchema.shape.group.safeParse(c.req.query('group')).data;
      const found = await dismissEntries(config, query, mine, c.var.principal.isAdmin, date(), group);
      return c.json(found satisfies z.infer<typeof dismissPageSchema>);
    })
    .post('/', async (c) => {
      const parsed = form.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success || !(await isKnownTitle(parsed.data.title))) return c.body(null, 400);
      const { title, at: time, not, us, seen } = parsed.data;
      const at = time === undefined ? undefined : new Date(time);
      // "Not for" answers for a viewer, so only for one of the caller's; the rest is the household's
      const allowed =
        not === undefined
          ? c.var.principal.isAdmin
          : (await viewersFor(c.var.principal)).some(({ slug }) => slug === not);
      if (!allowed) return c.body(null, 403);
      const viewers = await activeViewers();
      const now = new Date();
      if (not !== undefined) {
        const viewer = viewers.find(({ slug }) => slug === not);
        if (!viewer) return c.body(null, 400);
        const key = { titleId: title, viewerId: viewer.id };
        const givenBy = viewer.id === c.var.principal.viewerId ? null : c.var.principal.userId;
        await (at ? undoForViewer(key, at) : dismissForViewer(key, now, givenBy));
      } else if (us) {
        await (at ? undoForUs(title, at) : dismissForUs(title, now));
      } else if (at) {
        await undoSeenElsewhere(title, at);
      } else {
        const viewerIds = viewers.filter(({ slug }) => seen?.includes(slug)).map(({ id }) => id);
        if (!viewerIds.length) return c.body(null, 400);
        await markSeenElsewhere(title, viewerIds, now);
      }
      await rebuildAfterAnswers();
      return c.body(null, 204);
    });
}
