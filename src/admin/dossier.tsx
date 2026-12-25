import { Hono } from 'hono';
import { raw } from 'hono/html';
import { z } from 'zod';
import { type AccessEnv, type Principal, viewersFor } from '../auth/access.js';
import type { configSchema } from '../config.js';
import { dayIn } from '../day.js';
import { addDossierVersion, dossierSubjects, readDossiers } from '../db/dossiers.js';
import { activeViewers } from '../db/labels.js';
import { params } from '../engine/params.js';
import { refreshStatus, requestRefresh } from '../jobs/dossier-refresh.js';
import { refreshState } from '../jobs/dossier-state.js';

const note = z
  .string()
  .default('')
  .transform((text) => text.replace(/\s+/g, ' ').trim())
  .pipe(z.string().max(params.dossier_note_max_chars));

// A textarea sends CRLF, and counts it as one character
const bodyText = z.string().transform((text) => text.replace(/\r\n?/g, '\n').trim());

const editSchema = z.object({
  // Empty for the shared dossier
  viewer: z.string(),
  // The version the edit started from
  base: z.coerce.number().int().positive(),
  body: bodyText,
  // Left out by a page that was open before the field was added
  notes: bodyText.optional(),
  note,
});

const style = `
  body { font: 16px/1.4 system-ui, sans-serif; margin: 0 auto; max-width: 40rem; padding: 0 12px; }
  section { border-top: 1px solid #8886; padding: 12px 0; }
  textarea, input { box-sizing: border-box; width: 100%; font: inherit; }
  button { font: inherit; min-height: 52px; width: 100%; }
  pre { white-space: pre-wrap; overflow-wrap: anywhere; font: inherit; }
  summary { min-height: 44px; }
  [role=alert] { border: 2px solid #c89200; border-radius: 8px; padding: 8px; }
`;

const anchor = (viewer: string) => (viewer ? `viewer-${viewer}` : 'shared');

type Page = {
  subjects: ReturnType<typeof dossierSubjects>;
  versions: Awaited<ReturnType<typeof readDossiers>>;
  date: Intl.DateTimeFormat;
  /** The version another save wrote while the edit of `viewer` was open. */
  missed?: { viewer: string; version: number };
  /** An edit that could not be saved, shown again so that its text is not lost. */
  refused?: z.infer<typeof editSchema>;
  refresh: ReturnType<typeof refreshState>;
  statuses: Map<number | null, Awaited<ReturnType<typeof refreshStatus>>>;
  today: (date: Date) => boolean;
};

const refreshLabels = {
  on: 'Ask for a refresh from all the answers',
  off: 'Refresh is switched off',
  'no key': 'Refresh needs a Claude API key',
};

function Refresh({ viewer, status, refresh, date, today }: Pick<Page, 'refresh' | 'date' | 'today'> & {
  viewer: string;
  status: Awaited<ReturnType<typeof refreshStatus>>;
}) {
  const { waiting, last } = status;
  // A dossier is paid for once a day
  const spent = !!last && today(last.startedAt);
  return (
    <form method="post" action="dossier/refresh">
      <input type="hidden" name="viewer" value={viewer} />
      {waiting && <p role="status">A refresh is asked for. It starts when the scheduler is free: reload in a few minutes.</p>}
      {last && (
        <p>
          Last refresh {date.format(last.startedAt)}:{' '}
          {!last.finishedAt ? 'not finished' : last.error ? `not saved. ${last.error}` : 'saved'}
        </p>
      )}
      <button disabled={refresh !== 'on' || waiting || spent}>
        {refresh === 'on' && spent ? 'Refreshed today, ask again tomorrow' : refreshLabels[refresh]}
      </button>
    </form>
  );
}

function DossierPage({ subjects, versions, date, missed, refused, refresh, statuses, today }: Page) {
  return (
    <>
      <style>{raw(style)}</style>
      <p>
        What the weekly curator is told about each taste. Strike what is wrong. Put what no rating shows under your notes:
        what you only watch together, a rare exception that is fine. Every save keeps the earlier versions.
      </p>
      {subjects.map(({ viewerId, slug, name }) => {
        const history = versions.filter((version) => version.viewerId === viewerId);
        const [current] = history;
        const retry = refused?.viewer === slug ? refused : undefined;
        return (
          <section id={anchor(slug)}>
            <h2>{name}</h2>
            {missed?.viewer === slug && (
              <p role="alert">
                Version {missed.version} was saved while you were editing. Your change is saved too, and is now the
                current one. What you did not change is as in version {missed.version}, which is in the history below: copy over
                what yours should keep.
              </p>
            )}
            {retry && (
              <p role="alert">
                Not saved: a dossier holds 1 to {params.dossier_max_chars} characters, and your notes up to{' '}
                {params.dossier_notes_max_chars}. Your text is still below.
              </p>
            )}
            {current ? (
              <>
                <p>
                  Version {current.version} · {current.source} · {date.format(current.createdAt)}
                </p>
                {/* Without autocomplete="off", Back can restore text over a newer version */}
                <form method="post" action="dossier" autocomplete="off">
                  <input type="hidden" name="viewer" value={slug} />
                  <input type="hidden" name="base" value={String(retry?.base ?? current.version)} />
                  <label>
                    Your notes: only people write here, and nothing rewrites them
                    <textarea name="notes" rows={4} maxlength={params.dossier_notes_max_chars}>
                      {retry?.notes ?? current.householdNotes}
                    </textarea>
                  </label>
                  <textarea name="body" rows={16} maxlength={params.dossier_max_chars} required aria-label={`Dossier of ${name}`}>
                    {retry?.body ?? current.body}
                  </textarea>
                  <p>
                    <input
                      name="note"
                      maxlength={params.dossier_note_max_chars}
                      placeholder="What did you change? (one line)"
                      aria-label="Note"
                      value={retry?.note ?? ''}
                    />
                  </p>
                  <button>Save</button>
                </form>
                <Refresh
                  viewer={slug}
                  status={statuses.get(viewerId)!}
                  refresh={refresh}
                  date={date}
                  today={today}
                />
                <h3>History</h3>
                {history.map((version) => (
                  <details>
                    <summary>
                      Version {version.version} · {version.source} · {date.format(version.createdAt)}
                      {version.note && ` · ${version.note}`}
                    </summary>
                    {version.householdNotes && <pre>Notes: {version.householdNotes}</pre>}
                    <pre>{version.body}</pre>
                  </details>
                ))}
              </>
            ) : (
              <p>
                No draft yet. Run the <code>dossier-draft</code> job.
              </p>
            )}
          </section>
        );
      })}
    </>
  );
}

/** The Dossier page (SPEC §8.3). Mount below the admin renderer. */
export function dossierRoutes(config: z.infer<typeof configSchema>) {
  const date = new Intl.DateTimeFormat(config.language, {
    dateStyle: 'medium',
    timeStyle: 'short',
    timeZone: config.timezone,
  });
  // The dossiers of the caller's viewers, and for the admin the shared one
  const page = async (principal: Principal) => {
    const mine = new Set((await viewersFor(principal)).map(({ id }) => id));
    const subjects = dossierSubjects(await activeViewers()).filter(({ viewerId }) =>
      viewerId === null ? principal.isAdmin : mine.has(viewerId),
    );
    const versions = (await readDossiers()).filter((version) => subjects.some(({ viewerId }) => viewerId === version.viewerId));
    const statuses = new Map<number | null, Awaited<ReturnType<typeof refreshStatus>>>();
    for (const subject of subjects) statuses.set(subject.viewerId, await refreshStatus(subject));
    const today = (at: Date) => dayIn(config.timezone, at) === dayIn(config.timezone, new Date());
    return { subjects, versions, date, refresh: refreshState(config), statuses, today };
  };

  return new Hono<AccessEnv>()
    .get('/dossier', async (c) => {
      const viewer = c.req.query('viewer');
      const version = Number(c.req.query('missed'));
      const missed = viewer !== undefined && version > 0 ? { viewer, version } : undefined;
      return c.render(<DossierPage {...await page(c.var.principal)} missed={missed} />);
    })
    .post('/dossier', async (c) => {
      const parsed = editSchema.safeParse(await c.req.parseBody());
      if (!parsed.success) return c.body(null, 400);
      const edit = parsed.data;
      const current = await page(c.var.principal);
      const subject = current.subjects.find(({ slug }) => slug === edit.viewer);
      // A dossier that exists and is not the caller's
      if (!subject && dossierSubjects(await activeViewers()).some(({ slug }) => slug === edit.viewer)) return c.body(null, 403);
      const base = current.versions.find(
        (version) => version.viewerId === subject?.viewerId && version.version === edit.base,
      );
      if (!subject || !base) return c.body(null, 400);
      const notes = edit.notes ?? base.householdNotes;
      if (!edit.body || edit.body.length > params.dossier_max_chars || notes.length > params.dossier_notes_max_chars) {
        c.status(400);
        return c.render(<DossierPage {...current} refused={edit} />);
      }

      const target = `#${anchor(edit.viewer)}`;
      // Nothing was edited. Saving it would undo whatever was saved since the page loaded
      const body = edit.body === bodyText.parse(base.body) ? undefined : edit.body;
      const householdNotes = notes === bodyText.parse(base.householdNotes) ? undefined : notes;
      if (body === undefined && householdNotes === undefined) return c.redirect(`dossier${target}`, 303);
      // What was not edited stays as it is now, not as it was when the page loaded
      const version = await addDossierVersion({
        viewerId: subject.viewerId,
        body,
        householdNotes,
        note: edit.note,
        source: 'manual',
      });
      const missed =
        version && version > edit.base + 1
          ? `?${new URLSearchParams({ viewer: edit.viewer, missed: String(version - 1) })}`
          : '';
      return c.redirect(`dossier${missed}${target}`, 303);
    })
    .post('/dossier/refresh', async (c) => {
      const parsed = editSchema.pick({ viewer: true }).safeParse(await c.req.parseBody());
      if (!parsed.success) return c.body(null, 400);
      const { viewer } = parsed.data;
      const { subjects } = await page(c.var.principal);
      if (!subjects.some(({ slug }) => slug === viewer)) return c.body(null, 403);
      if (refreshState(config) === 'on') await requestRefresh(viewer);
      return c.redirect(`../dossier#${anchor(viewer)}`, 303);
    });
}
