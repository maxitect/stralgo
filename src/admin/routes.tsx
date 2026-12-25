import { Hono } from 'hono';
import { jsxRenderer } from 'hono/jsx-renderer';
import type { z } from 'zod';
import { householdRows } from '../addon/rows.js';
import { type AccessEnv, viewersFor } from '../auth/access.js';
import type { configSchema } from '../config.js';
import { latestRunItems } from '../db/latest-run.js';
import {
  dismissForUs,
  dismissForViewer,
  markSeenElsewhere,
  undoForUs,
  undoForViewer,
  undoSeenElsewhere,
} from '../db/dismissals.js';
import { activeViewers } from '../db/labels.js';
import { isKnownTitle } from '../db/opinions.js';
import { dossierRoutes } from './dossier.js';
import { dismissEntries } from './dismiss-entries.js';
import { DismissPage, dismissSchema, searchSchema as dismissSearchSchema } from './dismiss.js';
import { Layout } from './layout.js';
import { RowsPage } from './rows.js';
import { StatsPage } from './stats-page.js';
import { conversionStats } from './stats.js';

/** The pages still built here (SPEC §8.3). Who may call each is decided by `access`, which goes in front. */
export function adminRoutes(config: z.infer<typeof configSchema>) {
  const rows = householdRows(config);
  const runDate = new Intl.DateTimeFormat(config.language, { dateStyle: 'medium', timeStyle: 'short', timeZone: config.timezone });
  const dismissForm = dismissSchema(config.viewers.map(({ slug }) => slug));
  return new Hono<AccessEnv>()
    .use(
      '*',
      jsxRenderer(({ children }, c) => (
        <Layout title={config.addon.name} labelled={config.viewers.length > 1} admin={c.var.principal?.isAdmin ?? false}>
          {children}
        </Layout>
      )),
    )
    .get('/rows', async (c) => c.render(<RowsPage run={await latestRunItems()} rows={rows} date={runDate} />))
    .get('/stats', async (c) => {
      // A week is a calendar day, so it is formatted as the UTC day it was parsed as
      const date = new Intl.DateTimeFormat(config.language, { day: 'numeric', month: 'short', timeZone: 'UTC' });
      return c.render(<StatsPage {...await conversionStats(config.timezone, new Date())} rows={rows} date={date} />);
    })
    .get('/dismiss', async (c) => {
      const query = dismissSearchSchema.parse(c.req.query('q') ?? '');
      const household = c.var.principal.isAdmin;
      const mine = await viewersFor(c.var.principal);
      return c.render(<DismissPage {...await dismissEntries(config, query, mine, household)} date={runDate} />);
    })
    .post('/dismiss', async (c) => {
      const parsed = dismissForm.safeParse(await c.req.parseBody({ all: true }));
      if (!parsed.success || !(await isKnownTitle(parsed.data.title))) return c.body(null, 400);
      const { title, q, at, not, us, seenBy } = parsed.data;
      const viewers = await activeViewers();
      // "Not for" answers for a viewer, so only for one of the caller's; the rest is the household's
      const allowed =
        not === undefined
          ? c.var.principal.isAdmin
          : (await viewersFor(c.var.principal)).some(({ slug }) => slug === not);
      if (!allowed) return c.body(null, 403);
      const now = new Date();
      if (not !== undefined) {
        const viewer = viewers.find(({ slug }) => slug === not);
        if (!viewer) return c.body(null, 400);
        const key = { titleId: title, viewerId: viewer.id };
        await (at ? undoForViewer(key, at) : dismissForViewer(key, now));
      } else if (us) {
        await (at ? undoForUs(title, at) : dismissForUs(title, now));
      } else if (at) {
        await undoSeenElsewhere(title, at);
      } else {
        const viewerIds = viewers.filter(({ slug }) => seenBy.includes(slug)).map(({ id }) => id);
        if (!viewerIds.length) return c.body(null, 400);
        await markSeenElsewhere(title, viewerIds, now);
      }
      // Back to the title that was tapped, or after an undo to the list it was tapped in
      const search = q ? `?${new URLSearchParams({ q })}` : '';
      return c.redirect(`dismiss${search}#${at ? 'recent' : `t-${title}`}`, 303);
    })
    .route('/', dossierRoutes(config));
}
