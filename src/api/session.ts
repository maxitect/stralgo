import { createHash } from 'node:crypto';
import { Hono } from 'hono';
import type { z } from 'zod';
import { type AccessEnv, answerableBy } from '../auth/access.js';
import { adminMayAnswer, claimedViewerIds, hasSystemAdmin, setAdminMayAnswer } from '../db/accounts.js';
import { dossierSubjects, readDossiers } from '../db/dossiers.js';
import { FIRST_HOUSEHOLD, type HouseholdDb } from '../db/index.js';
import { activeViewers } from '../db/labels.js';
import { libraryCounts } from '../db/library-counts.js';
import { countRatings } from '../db/setup.js';
import { countTastes } from '../db/tastes.js';
import { ownHousehold } from '../db/welcome.js';
import { type householdSchema, letAdminSchema, type sessionSchema, type summarySchema } from './schema/session.js';
import { conceptsToAnswer } from './taste-changes.js';

/** Tells the household of an answer that waits on a phone from another's. It says nothing of how many there are. */
async function phoneMark(db: HouseholdDb): Promise<string | undefined> {
  if (db.household === FIRST_HOUSEHOLD) return undefined;
  const { createdAt } = await ownHousehold(db);
  return createHash('sha256').update(`${db.household} ${createdAt.toISOString()}`).digest('hex').slice(0, 16);
}

/** Who is signed in, and what the home page lists (SPEC §8.3), under `/api`. */
export function sessionApi() {
  return new Hono<AccessEnv>()
    .get('/session', async (c) => {
      const { principal } = c.var;
      const active = await activeViewers(c.var.db);
      const mine = await answerableBy(c.var.db, principal);
      const claimed = await claimedViewerIds(c.var.db);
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
        letsAdmin: !principal.isAdmin && principal.viewerId !== null ? await adminMayAnswer(c.var.db, principal.userId) : undefined,
        labelled: c.var.config.viewers.length > 1,
        sharer: (await hasSystemAdmin()) || undefined,
        household: await phoneMark(c.var.db),
      } satisfies z.infer<typeof sessionSchema>);
    })
    // Only the caller's own account is written: no one switches it on for somebody else
    .post('/let-admin', async (c) => {
      const parsed = letAdminSchema.safeParse(await c.req.json().catch(() => null));
      const { isAdmin, viewerId, userId } = c.var.principal;
      if (!parsed.success || isAdmin || viewerId === null) return c.body(null, 400);
      await setAdminMayAnswer(c.var.db, userId, parsed.data.allow);
      return c.body(null, 204);
    })
    .get('/summary/:viewer', async (c) => {
      const { viewer } = c.var;
      const subject = dossierSubjects(await activeViewers(c.var.db)).find(({ viewerId }) => viewerId === viewer.id);
      // A dossier of a viewer with an account is theirs alone, leave or not
      const current =
        c.var.givenBy && (await claimedViewerIds(c.var.db)).has(viewer.id)
          ? undefined
          : (await readDossiers(c.var.db)).find((version) => version.viewerId === subject?.viewerId);
      const { language, timezone } = c.var.config;
      const day = new Intl.DateTimeFormat(language, { dateStyle: 'medium', timeZone: timezone });
      return c.json({
        rated: await countRatings(c.var.db, viewer.id),
        tastes: await countTastes(c.var.db, viewer.id),
        tastesToAnswer: (await conceptsToAnswer(c.var.db, viewer.id)).length,
        dossier: current ? day.format(current.createdAt) : null,
      } satisfies z.infer<typeof summarySchema>);
    })
    .get('/household', async (c) => {
      const { library, manual, queued } = await libraryCounts(c.var.db);
      return c.json({ library, labelledByHand: manual, queued } satisfies z.infer<typeof householdSchema>);
    });
}
