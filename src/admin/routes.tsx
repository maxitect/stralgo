import { Hono } from 'hono';
import { jsxRenderer } from 'hono/jsx-renderer';
import type { z } from 'zod';
import type { configSchema } from '../config.js';
import { activeViewers, isLibraryTitle, readLabels, writeLabel } from '../db/labels.js';
import { libraryCounts } from '../db/library-counts.js';
import { labelEntries } from './label-entries.js';
import { LabelPage, labelSchema } from './label.js';
import { Layout } from './layout.js';

/** The admin pages (SPEC §8.3). Mount below the token guard. */
export function adminRoutes(config: z.infer<typeof configSchema>) {
  const labelled = config.viewers.length > 1;
  const admin = new Hono()
    .use(
      '/admin/*',
      async (c, next) => {
        c.header('Cache-Control', 'no-store');
        c.header('Referrer-Policy', 'no-referrer');
        await next();
      },
      jsxRenderer(({ children }) => (
        <Layout title={config.addon.name} labelled={labelled}>
          {children}
        </Layout>
      )),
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
  // One viewer has nothing to label (SPEC §4.5): the routes do not exist
  if (!labelled) return admin;

  const form = labelSchema(config.viewers.map(({ slug }) => slug));
  const date = new Intl.DateTimeFormat(config.language, { dateStyle: 'medium', timeZone: config.timezone });
  return admin
    .get('/admin/label', async (c) => c.render(<LabelPage {...await labelEntries(new Date())} date={date} />))
    .post('/admin/label', async (c) => {
      const parsed = form.safeParse(await c.req.parseBody({ all: true }));
      if (!parsed.success || !(await isLibraryTitle(parsed.data.title))) return c.body(null, 400);
      const { title, slugs, keep, seen, at } = parsed.data;
      const viewerIds = keep
        ? (await readLabels([title])).get(title)?.viewerIds
        : (await activeViewers()).filter(({ slug }) => slugs.includes(slug)).map(({ id }) => id);
      if (!viewerIds) return c.body(null, 400);
      await writeLabel(title, viewerIds, seen ? viewerIds : []);
      return c.redirect(at ? `label#${at}` : 'label', 303);
    });
}
