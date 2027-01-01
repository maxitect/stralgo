import { Hono } from 'hono';
import type { z } from 'zod';
import { type AccessEnv, type Principal, viewersFor } from '../auth/access.js';
import { addDossierVersion, dossierSubjects, readDossiers } from '../db/dossiers.js';
import { requestJob, waitingRequests } from '../db/job-requests.js';
import { activeViewers } from '../db/labels.js';
import { dayTaken } from '../db/settings.js';
import { params } from '../engine/params.js';
import { refreshStatus, requestRefresh } from '../jobs/dossier-refresh.js';
import { refreshState } from '../jobs/dossier-state.js';
import {
  bodyText,
  dossierEditSchema,
  type dossierPageSchema,
  dossierRefreshSchema,
  type dossierSavedSchema,
} from './schema/dossier.js';
import { dateFormat, hasRoom, NO_ROOM } from './status-jobs.js';
import { mostRefreshUsd } from '../sources/anthropic.js';
import type { errorSchema } from './schema/accounts.js';
import type { HouseholdDb } from '../db/index.js';

const REFUSED = `Not saved: a dossier holds 1 to ${params.dossier_max_chars} characters, and your notes up to ${params.dossier_notes_max_chars}. Your text is still here.`;

/** The data of the Dossier page (SPEC §8.3), under `/api/dossier`. */
export function dossierApi() {
  // The dossiers of the caller's viewers, and for the admin the shared one
  const mine = async (db: HouseholdDb, principal: Principal) => {
    const ids = new Set((await viewersFor(db, principal)).map(({ id }) => id));
    return dossierSubjects(await activeViewers(db)).filter(({ viewerId }) =>
      viewerId === null ? principal.isAdmin : ids.has(viewerId),
    );
  };

  return new Hono<AccessEnv>()
    .get('/', async (c) => {
      const all = await readDossiers(c.var.db);
      const date = dateFormat(c.var.config);
      const taken = await dayTaken(c.var.db, c.var.config.timezone);
      const subjects = [];
      const drafting = new Set((await waitingRequests(c.var.db, 'dossier-draft')).map(({ argument }) => argument));
      for (const { viewerId, slug, name } of await mine(c.var.db, c.var.principal)) {
        const { waiting, last } = await refreshStatus(c.var.db, { viewerId, slug });
        subjects.push({
          slug,
          name,
          versions: all
            .filter((version) => version.viewerId === viewerId)
            .map(({ version, source, createdAt, note, householdNotes, body }) => ({
              version,
              source,
              when: date.format(createdAt),
              note,
              notes: householdNotes,
              body,
            })),
          waiting,
          draftWaiting: drafting.has(slug || 'us'),
          askedToday: !!last && taken(last.startedAt, new Date()),
          last: last
            ? {
                when: date.format(last.startedAt),
                outcome: !last.finishedAt ? 'not finished' : last.error ? `not saved. ${last.error}` : 'saved',
              }
            : null,
        });
      }
      return c.json({
        refresh: refreshState(c.var.config),
        limits: {
          body: params.dossier_max_chars,
          notes: params.dossier_notes_max_chars,
          note: params.dossier_note_max_chars,
        },
        subjects,
      } satisfies z.infer<typeof dossierPageSchema>);
    })
    .post('/', async (c) => {
      const parsed = dossierEditSchema.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) return c.body(null, 400);
      const edit = parsed.data;
      const subject = (await mine(c.var.db, c.var.principal)).find(({ slug }) => slug === edit.viewer);
      // A dossier that exists and is not the caller's
      if (!subject) {
        const exists = dossierSubjects(await activeViewers(c.var.db)).some(({ slug }) => slug === edit.viewer);
        return c.body(null, exists ? 403 : 400);
      }
      const base = (await readDossiers(c.var.db)).find(
        (version) => version.viewerId === subject.viewerId && version.version === edit.base,
      );
      if (!base) return c.body(null, 400);
      const notes = edit.notes ?? base.householdNotes;
      if (!edit.body || edit.body.length > params.dossier_max_chars || notes.length > params.dossier_notes_max_chars) {
        return c.json({ error: REFUSED }, 400);
      }

      // Nothing was edited. Saving it would undo whatever was saved since the page loaded
      const body = edit.body === bodyText.parse(base.body) ? undefined : edit.body;
      const householdNotes = notes === bodyText.parse(base.householdNotes) ? undefined : notes;
      // What was not edited stays as it is now, not as it was when the page loaded
      const version =
        body === undefined && householdNotes === undefined
          ? undefined
          : await addDossierVersion(c.var.db, {
              viewerId: subject.viewerId,
              body,
              householdNotes,
              note: edit.note,
              source: 'manual',
            });
      return c.json({
        missed: version && version > edit.base + 1 ? version - 1 : null,
      } satisfies z.infer<typeof dossierSavedSchema>);
    })
    .post('/draft', async (c) => {
      const parsed = dossierRefreshSchema.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) return c.body(null, 400);
      const { viewer } = parsed.data;
      if (!(await mine(c.var.db, c.var.principal)).some(({ slug }) => slug === viewer)) return c.body(null, 403);
      await requestJob(c.var.db, 'dossier-draft', viewer || 'us');
      return c.body(null, 204);
    })
    .post('/refresh', async (c) => {
      const parsed = dossierRefreshSchema.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) return c.body(null, 400);
      const { viewer } = parsed.data;
      if (!(await mine(c.var.db, c.var.principal)).some(({ slug }) => slug === viewer)) return c.body(null, 403);
      if (refreshState(c.var.config) === 'on' && !(await hasRoom(c.var.db, c.var.config, mostRefreshUsd(), new Date()))) {
        return c.json({ error: NO_ROOM } satisfies z.infer<typeof errorSchema>, 409);
      }
      if (refreshState(c.var.config) === 'on') await requestRefresh(c.var.db, viewer, c.var.config.dossierRefresh);
      return c.body(null, 204);
    });
}
