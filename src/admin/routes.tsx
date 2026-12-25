import { Hono } from 'hono';
import { jsxRenderer } from 'hono/jsx-renderer';
import type { z } from 'zod';
import { householdRows } from '../addon/rows.js';
import type { AccessEnv } from '../auth/access.js';
import type { configSchema } from '../config.js';
import { Layout } from './layout.js';
import { StatsPage } from './stats-page.js';
import { conversionStats } from './stats.js';

/** The pages still built here (SPEC §8.3). Who may call each is decided by `access`, which goes in front. */
export function adminRoutes(config: z.infer<typeof configSchema>) {
  const rows = householdRows(config);
  return new Hono<AccessEnv>()
    .use(
      '*',
      jsxRenderer(({ children }, c) => (
        <Layout title={config.addon.name} labelled={config.viewers.length > 1} admin={c.var.principal?.isAdmin ?? false}>
          {children}
        </Layout>
      )),
    )
    .get('/stats', async (c) => {
      // A week is a calendar day, so it is formatted as the UTC day it was parsed as
      const date = new Intl.DateTimeFormat(config.language, { day: 'numeric', month: 'short', timeZone: 'UTC' });
      return c.render(<StatsPage {...await conversionStats(config.timezone, new Date())} rows={rows} date={date} />);
    });
}
