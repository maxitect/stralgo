import { Hono } from 'hono';
import type { z } from 'zod';
import { type AccessEnv, answerableBy } from '../auth/access.js';
import type { configSchema } from '../config.js';
import { adminMayAnswer, claimedViewerIds, setAdminMayAnswer } from '../db/accounts.js';
import { dossierSubjects, readDossiers } from '../db/dossiers.js';
import { activeViewers } from '../db/labels.js';
import { libraryCounts } from '../db/library-counts.js';
import { countRatings } from '../db/setup.js';
import { countTastes } from '../db/tastes.js';
import { type householdSchema, letAdminSchema, type sessionSchema, type summarySchema } from './schema/session.js';
import { conceptsToAnswer } from './taste-changes.js';

/** Who is signed in, and what the home page lists (SPEC §8.3), under `/api`. */
export function sessionApi(config: z.infer<typeof configSchema>) {
  const day = () => new Intl.DateTimeFormat(config.language, { dateStyle: 'medium', timeZone: config.timezone });
  return new Hono<AccessEnv>()
    .get('/session', async (c) => {
      const { principal } = c.var;
      const active = await activeViewers();
      const mine = await answerableBy(principal);
      const claimed = await claimedViewerIds();
      return c.json({
        username: principal.username,
        isAdmin: principal.isAdmin,
        viewer: active.find(({ id }) => id === principal.viewerId)?.slug ?? null,
        viewers: mine.map(({ id, slug, name }) => ({
          slug,
          name,
          colour: active.findIndex((one) => one.id === id) + 1,
          account: id !== principal.viewerId && claimed.has(id) ? true : undefined,
        })),
        closed: principal.isAdmin
          ? active.filter(({ id }) => id !== principal.viewerId && !mine.some((one) => one.id === id)).map(({ name }) => name)
          : undefined,
        // The switch is a member's who is a viewer: the admin has nobody to allow
        letsAdmin: !principal.isAdmin && principal.viewerId !== null ? await adminMayAnswer(principal.userId) : undefined,
        labelled: config.viewers.length > 1,
      } satisfies z.infer<typeof sessionSchema>);
    })
    // Only the caller's own account is written: no one switches it on for somebody else
    .post('/let-admin', async (c) => {
      const parsed = letAdminSchema.safeParse(await c.req.json().catch(() => null));
      const { isAdmin, viewerId, userId } = c.var.principal;
      if (!parsed.success || isAdmin || viewerId === null) return c.body(null, 400);
      await setAdminMayAnswer(userId, parsed.data.allow);
      return c.body(null, 204);
    })
    .get('/summary/:viewer', async (c) => {
      const { viewer } = c.var;
      const subject = dossierSubjects(await activeViewers()).find(({ viewerId }) => viewerId === viewer.id);
      // A dossier of a viewer with an account is theirs alone, leave or not
      const current =
        c.var.givenBy && (await claimedViewerIds()).has(viewer.id)
          ? undefined
          : (await readDossiers()).find((version) => version.viewerId === subject?.viewerId);
      return c.json({
        rated: await countRatings(viewer.id),
        tastes: await countTastes(viewer.id),
        tastesToAnswer: (await conceptsToAnswer(viewer.id)).length,
        dossier: current ? day().format(current.createdAt) : null,
      } satisfies z.infer<typeof summarySchema>);
    })
    .get('/household', async (c) => {
      const { library, manual, queued } = await libraryCounts();
      return c.json({ library, labelledByHand: manual, queued } satisfies z.infer<typeof householdSchema>);
    });
}
