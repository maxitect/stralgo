import { type Context, Hono } from 'hono';
import { jsxRenderer } from 'hono/jsx-renderer';
import type { z } from 'zod';
import { householdRows } from '../addon/rows.js';
import { type AccessEnv, viewersFor } from '../auth/access.js';
import type { AuthFor } from '../auth/auth.js';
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
import { activeViewers, isLibraryTitle, readLabels, writeLabel } from '../db/labels.js';
import { isKnownPerson } from '../db/people.js';
import { countOpinions, deleteOpinion, isKnownTitle, writeOpinion } from '../db/opinions.js';
import { libraryCounts } from '../db/library-counts.js';
import {
  countTastes,
  deleteConceptTaste,
  deletePersonTaste,
  writeConceptTaste,
  writePersonTaste,
} from '../db/tastes.js';
import { accountRoutes } from './accounts.js';
import { dossierRoutes } from './dossier.js';
import { dismissEntries } from './dismiss-entries.js';
import { DismissPage, dismissSchema, searchSchema as dismissSearchSchema } from './dismiss.js';
import { labelEntries } from './label-entries.js';
import { LabelPage, labelSchema } from './label.js';
import { peopleEntries } from './people-entries.js';
import { PeoplePage } from './people.js';
import { Layout } from './layout.js';
import { lists, rateAnswers, rateQuestions } from './rate-questions.js';
import { answerSchema, RatePage } from './rate.js';
import { RowsPage } from './rows.js';
import { StatsPage } from './stats-page.js';
import { lists as tasteLists, tasteAnswers, tasteQuestions, tasteSearch } from './tastes-questions.js';
import { searchSchema as tasteSearchSchema, tasteSchema, TastesPage } from './tastes.js';
import { conversionStats } from './stats.js';

/** The pages (SPEC §8.3). Who may call each is decided by `access`, which goes in front. */
export function adminRoutes(config: z.infer<typeof configSchema>, authFor: AuthFor, setupCode: string | undefined) {
  const labelled = config.viewers.length > 1;
  const rows = householdRows(config);
  const runDate = new Intl.DateTimeFormat(config.language, { dateStyle: 'medium', timeStyle: 'short', timeZone: config.timezone });
  const dismissForm = dismissSchema(config.viewers.map(({ slug }) => slug));
  // When each answer was last taken back: a request that was still on its way must not bring it back. Kept only
  // until a restart, which outlasts any request
  const undone = new Map<string, number>();
  // One answer of the Rate or Tastes page, or with no `write` its undoing, tapped at `at` on the phone
  const save = async (key: string, at: number, write: ((at: Date) => Promise<unknown>) | null, remove: (at: Date) => Promise<unknown>) => {
    // A phone's clock running ahead must not outrank later answers
    const tapped = new Date(Math.min(at, Date.now()));
    if (!write) {
      undone.set(key, Math.max(tapped.getTime(), undone.get(key) ?? 0));
      await remove(tapped);
    } else if (tapped.getTime() > (undone.get(key) ?? 0)) {
      await write(tapped);
    }
  };
  // A viewer's pages under `/rate` and `/tastes`: their own, or the only other the caller may open
  const ownPages = (base: 'rate' | 'tastes') => async (c: Context<AccessEnv>) => {
    const viewers = await viewersFor(c.var.principal);
    const own = viewers.find(({ id }) => id === c.var.principal.viewerId) ?? (viewers.length === 1 ? viewers[0] : undefined);
    if (own) return c.redirect(`/${base}/${own.slug}`, 303);
    return c.render(
      <ul>
        {viewers.map((viewer) => (
          <li>
            <a href={`/${base}/${viewer.slug}`}>{viewer.name}'s page</a>
          </li>
        ))}
      </ul>,
    );
  };
  const admin = new Hono<AccessEnv>()
    .use(
      '*',
      jsxRenderer(({ children }, c) => (
        <Layout title={config.addon.name} labelled={labelled} admin={c.var.principal?.isAdmin ?? false}>
          {children}
        </Layout>
      )),
    )
    .get('/', async (c) => {
      const { library, manual, queued } = await libraryCounts();
      const viewers = await viewersFor(c.var.principal);
      return c.render(
        <>
          <dl>
            {viewers.length > 0 && <dt>Rate titles</dt>}
            {viewers.map((viewer) => (
              <dd>
                <a href={`rate/${viewer.slug}`}>{viewer.name}'s page</a>
              </dd>
            ))}
            {viewers.length > 0 && <dt>Say what you like</dt>}
            {viewers.map((viewer) => (
              <dd>
                <a href={`tastes/${viewer.slug}`}>{viewer.name}'s tastes</a>
              </dd>
            ))}
            {c.var.principal.isAdmin && (
              <>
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
              </>
            )}
          </dl>
          <p>Signed in as {c.var.principal.username}.</p>
          <form method="post" action="/sign-out">
            <button>Sign out</button>
          </form>
          <form method="post" action="/sign-out-everywhere">
            <button>Sign out on every device</button>
          </form>
        </>,
      );
    })
    .get('/rate', ownPages('rate'))
    .get('/tastes', ownPages('tastes'))
    .route('/', accountRoutes(authFor, setupCode))
    .get('/rows', async (c) => c.render(<RowsPage run={await latestRunItems()} rows={rows} date={runDate} />))
    .get('/stats', async (c) => {
      // A week is a calendar day, so it is formatted as the UTC day it was parsed as
      const date = new Intl.DateTimeFormat(config.language, { day: 'numeric', month: 'short', timeZone: 'UTC' });
      return c.render(<StatsPage {...await conversionStats(config.timezone, new Date())} rows={rows} date={date} />);
    })
    .get('/rate/:viewer', async (c) => {
      const { viewer } = c.var;
      const first = await rateQuestions(viewer.id, 'discover', [], new Date());
      return c.html(<RatePage name={viewer.name} initial={{ slug: viewer.slug, now: Date.now(), ...first }} />);
    })
    .get('/rate/:viewer/questions', async (c) => {
      const { viewer } = c.var;
      const list = lists.find((one) => one === c.req.query('list'));
      if (!list) return c.body(null, 400);
      const held = (c.req.query('held') ?? '').split(',').filter(Boolean);
      return c.json(await rateQuestions(viewer.id, list, held, new Date()));
    })
    .get('/rate/:viewer/answers', async (c) => {
      return c.json(await rateAnswers(c.var.viewer.id));
    })
    .post('/rate/:viewer', async (c) => {
      const { viewer } = c.var;
      const parsed = answerSchema.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success || !(await isKnownTitle(parsed.data.title))) return c.body(null, 400);
      const { title: titleId, opinion, at } = parsed.data;
      const key = { titleId, viewerId: viewer.id };
      await save(
        `${viewer.id}:${titleId}`,
        at,
        opinion && ((updatedAt) => writeOpinion({ ...key, opinion, updatedAt })),
        (updatedAt) => deleteOpinion(key, updatedAt),
      );
      return c.json({ answered: await countOpinions(viewer.id) });
    })
    .get('/tastes/:viewer', async (c) => {
      const { viewer } = c.var;
      const first = await tasteQuestions(viewer.id, 'people', [], new Date());
      return c.html(<TastesPage name={viewer.name} initial={{ slug: viewer.slug, now: Date.now(), ...first }} />);
    })
    .get('/tastes/:viewer/questions', async (c) => {
      const { viewer } = c.var;
      const list = tasteLists.find((one) => one === c.req.query('list'));
      if (!list) return c.body(null, 400);
      const held = (c.req.query('held') ?? '').split(',').filter(Boolean);
      return c.json(await tasteQuestions(viewer.id, list, held, new Date()));
    })
    .get('/tastes/:viewer/answers', async (c) => {
      return c.json(await tasteAnswers(c.var.viewer.id));
    })
    .get('/tastes/:viewer/search', async (c) => {
      const { viewer } = c.var;
      const query = tasteSearchSchema.safeParse(c.req.query('q'));
      return query.success ? c.json(await tasteSearch(viewer.id, query.data.trim())) : c.body(null, 400);
    })
    .post('/tastes/:viewer', async (c) => {
      const { viewer } = c.var;
      const parsed = tasteSchema.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) return c.body(null, 400);
      const { subject, answer, at } = parsed.data;
      if ('personId' in subject) {
        if (!(await isKnownPerson(subject.personId))) return c.body(null, 400);
        const key = { viewerId: viewer.id, ...subject };
        await save(
          `${viewer.id}:p${subject.personId}`,
          at,
          answer && ((answeredAt) => writePersonTaste({ ...key, answer, answeredAt })),
          (answeredAt) => deletePersonTaste(key, answeredAt),
        );
      } else {
        const key = { viewerId: viewer.id, ...subject };
        await save(
          `${viewer.id}:c:${subject.concept}`,
          at,
          answer && ((answeredAt) => writeConceptTaste({ ...key, answer, answeredAt })),
          (answeredAt) => deleteConceptTaste(key, answeredAt),
        );
      }
      return c.json({ answered: await countTastes(viewer.id) });
    })
    .get('/people', async (c) =>
      c.render(<PeoplePage {...await peopleEntries(new Date())} viewers={await viewersFor(c.var.principal)} />),
    )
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
  // One viewer has nothing to label (SPEC §4.5): the routes do not exist
  if (!labelled) return admin;

  const form = labelSchema(config.viewers.map(({ slug }) => slug));
  const date = new Intl.DateTimeFormat(config.language, { dateStyle: 'medium', timeZone: config.timezone });
  return admin
    .get('/label', async (c) => c.render(<LabelPage {...await labelEntries(new Date())} date={date} />))
    .post('/label', async (c) => {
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
