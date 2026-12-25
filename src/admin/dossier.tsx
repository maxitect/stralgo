import { Hono } from 'hono';
import { raw } from 'hono/html';
import { z } from 'zod';
import { type AccessEnv, type Principal, viewersFor } from '../auth/access.js';
import type { configSchema } from '../config.js';
import { addDossierVersion, dossierSubjects, readDossiers } from '../db/dossiers.js';
import { activeViewers } from '../db/labels.js';
import { params } from '../engine/params.js';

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
};

function DossierPage({ subjects, versions, date, missed, refused }: Page) {
  return (
    <>
      <style>{raw(style)}</style>
      <p>
        What the weekly curator is told about each taste. Strike what is wrong, and add what the history cannot show:
        moods, what you only watch together, hard noes. Every save keeps the earlier versions.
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
                Someone else saved version {missed.version} while you were editing. Yours is saved too, and is now the
                current one. Theirs is in the history below: copy over what yours should keep.
              </p>
            )}
            {retry && (
              <p role="alert">
                Not saved: a dossier holds 1 to {params.dossier_max_chars} characters. Your text is still below.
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
                <h3>History</h3>
                {history.map((version) => (
                  <details>
                    <summary>
                      Version {version.version} · {version.source} · {date.format(version.createdAt)}
                      {version.note && ` · ${version.note}`}
                    </summary>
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
    return { subjects, versions, date };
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
      if (!edit.body || edit.body.length > params.dossier_max_chars) {
        c.status(400);
        return c.render(<DossierPage {...current} refused={edit} />);
      }

      const target = `#${anchor(edit.viewer)}`;
      // Nothing was edited. Saving it would undo whatever was saved since the page loaded
      if (edit.body === bodyText.parse(base.body)) return c.redirect(`dossier${target}`, 303);
      const version = await addDossierVersion({
        viewerId: subject.viewerId,
        body: edit.body,
        note: edit.note,
        source: 'manual',
      });
      const missed =
        version && version > edit.base + 1
          ? `?${new URLSearchParams({ viewer: edit.viewer, missed: String(version - 1) })}`
          : '';
      return c.redirect(`dossier${missed}${target}`, 303);
    });
}
