import { Hono } from 'hono';
import { jsxRenderer } from 'hono/jsx-renderer';
import type { z } from 'zod';
import type { configSchema } from '../config.js';
import { libraryCounts } from '../db/library-counts.js';
import { Layout } from './layout.js';

/** The admin pages (SPEC §8.3). Mount below the token guard. */
export function adminRoutes(config: z.infer<typeof configSchema>) {
  const labelled = config.viewers.length > 1;
  return new Hono()
    .use(
      '/admin/*',
      async (c, next) => {
        c.header('Cache-Control', 'no-store');
        await next();
      },
      jsxRenderer(({ children }) => <Layout title={config.addon.name}>{children}</Layout>),
    )
    .get('/admin/', async (c) => {
      const { library, manual, queued } = await libraryCounts();
      return c.render(
        <dl>
          <dt>Library titles</dt>
          <dd>{library}</dd>
          {labelled && (
            <>
              <dt>Labelled by hand</dt>
              <dd>{manual}</dd>
              <dt>Waiting in the queue</dt>
              <dd>{queued}</dd>
            </>
          )}
        </dl>,
      );
    });
}
