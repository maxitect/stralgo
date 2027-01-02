import { type Context, Hono } from 'hono';
import type { z } from 'zod';
import type { AccessEnv } from '../auth/access.js';
import { hasSystemAdmin } from '../db/accounts.js';
import { ONE_COUNTRY } from '../db/households.js';
import { FIRST_HOUSEHOLD } from '../db/index.js';
import { requestJob } from '../db/job-requests.js';
import { saysYes } from '../db/strategies.js';
import { isListedTimeZone, timeZones } from '../db/time-zone.js';
import { addViewer, removeViewer } from '../db/viewers.js';
import { begin } from '../db/welcome.js';
import { params } from '../engine/params.js';
import type { errorSchema } from './schema/accounts.js';
import type { settingsRefusedSchema } from './schema/settings.js';
import { viewerChangeSchema, welcomeSaveSchema, type welcomeSchema } from './schema/welcome.js';
import { refusedFields } from './settings.js';

/** What the people of an invited household are told and asked before anything else (SPEC §8.3), under `/api/welcome`. */
export function welcomeApi() {
  return new Hono<AccessEnv>()
    .use(async (c, next) => (c.var.db.household === FIRST_HOUSEHOLD ? c.body(null, 404) : next()))
    .get('/', async (c) => {
      const { principal, config, db } = c.var;
      const nameOf = (type: 'region' | 'language', code: string) => new Intl.DisplayNames(['en'], { type }).of(code) ?? code;
      return c.json({
        told: principal.told,
        isAdmin: principal.isAdmin,
        ask:
          principal.isAdmin && !config.viewers.length
            ? {
                country: nameOf('region', config.region),
                elsewhere: `${ONE_COUNTRY} Ask whoever invited you.`,
                language: nameOf('language', config.language),
                zones: await timeZones(),
                most: params.household_viewers,
              }
            : null,
        sharing: (await hasSystemAdmin()) ? { on: await saysYes(db), mayTurnOn: principal.isAdmin } : null,
      } satisfies z.infer<typeof welcomeSchema>);
    })
    .post('/', async (c) => {
      const { principal, config, db } = c.var;
      const refuse = (errors: Record<string, string>) =>
        c.json({ error: 'Not saved. See the marked fields.', errors } satisfies z.infer<typeof settingsRefusedSchema>, 400);
      const parsed = welcomeSaveSchema.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) return refuse(refusedFields(parsed.error));
      const { shares, viewers, timezone } = parsed.data;
      if (shares && !principal.isAdmin && !(await saysYes(db))) {
        return c.json({ error: 'Only the admin of the household can switch this on.' } satisfies z.infer<typeof errorSchema>, 403);
      }
      const asked = principal.isAdmin && !config.viewers.length;
      if (asked && !viewers) return refuse({ viewers: 'must have one name at least' });
      if (asked && !(timezone && (await isListedTimeZone(timezone)))) return refuse({ timezone: 'is a name the database does not know: choose one from the list' });
      await begin(db, principal.userId, {
        // With nobody to share with it was not asked
        shares: (await hasSystemAdmin()) ? shares : undefined,
        beginning: asked ? { viewers: viewers!, timezone: timezone! } : undefined,
      });
      return c.body(null, 204);
    });
}

/** Who watches in an invited household (SPEC §8.3), under `/api/viewers`. `config.json` names those of the first. */
export function viewersApi() {
  return new Hono<AccessEnv>().post('/', async (c) => {
    const refuse = (error: string, status: 400 | 409 = 409) => c.json({ error } satisfies z.infer<typeof errorSchema>, status);
    const { db } = c.var;
    if (db.household === FIRST_HOUSEHOLD) return refuse('The people of this household are named in config.json on the server.');
    const parsed = viewerChangeSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return refuse(`The name ${Object.values(refusedFields(parsed.error))[0]}.`, 400);
    const done = async (c: Context) => {
      // The rows are for who is there now
      await requestJob(db, 'rebuild');
      return c.body(null, 204);
    };
    if (parsed.data.change === 'add') {
      const added = await addViewer(db, parsed.data.name);
      if (added === 'there') return refuse('Somebody here has that name already.');
      if (added === 'full') return refuse(`There can be ${params.household_viewers} people at most.`);
      return done(c);
    }
    const removed = await removeViewer(db, parsed.data.slug);
    if (removed === 'none') return refuse('Nobody here has that name.');
    if (removed === 'last') return refuse('Somebody has to stay: add the other first.');
    return done(c);
  });
}
