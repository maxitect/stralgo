import { type Context, Hono } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import type { z } from 'zod';
import { type AccessEnv, appendCookies, isSecure, sessionHeaders } from '../auth/access.js';
import type { AuthFor } from '../auth/auth.js';
import { dayIn } from '../day.js';
import { exportHousehold } from '../db/export.js';
import { FIRST_HOUSEHOLD } from '../db/index.js';
import { ownHousehold } from '../db/welcome.js';
import { leave } from '../jobs/leave.js';
import { zip } from '../zip.js';
import { passwordCheck } from './password.js';
import type { errorSchema, nextSchema } from './schema/accounts.js';
import { exportAskSchema, leaveSchema } from './schema/welcome.js';

export const WRONG_NAME = 'That is not what the household is called. Nothing was removed.';
export const BUSY = 'Something is being written for the household right now, so nothing was removed. Try again in a minute.';

// A phone types curly quotes, and a page shows several spaces as one
const plain = (name: string) => name.replace(/[‘’]/g, "'").replace(/[“”]/g, '"').replace(/\s+/g, ' ').trim();

/** Whether what was typed to remove a household is what it is called. */
export const isItsName = (typed: string, name: string) => plain(typed) === plain(name);

/** An invited household's copy of its data, and its end (SPEC §8.3), under `/api/leave`. There is none for the first. */
export function leaveApi(authFor: AuthFor) {
  const confirmPassword = passwordCheck(authFor);
  const refuse = (c: Context, error: string, status: ContentfulStatusCode = 409) => c.json({ error } satisfies z.infer<typeof errorSchema>, status);

  return new Hono<AccessEnv>()
    .use(async (c, next) => (c.var.db.household === FIRST_HOUSEHOLD ? c.body(null, 404) : next()))
    .post('/export', async (c) => {
      const parsed = exportAskSchema.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) return c.body(null, 400);
      const refused = await confirmPassword(c, parsed.data.password);
      if (refused) return refused;
      const now = new Date();
      const file = zip(await exportHousehold(c.var.db), now);
      return c.body(new Uint8Array(file), 200, {
        'Content-Type': 'application/zip',
        'Content-Disposition': `attachment; filename="stralgo-${dayIn(c.var.config.timezone, now)}.zip"`,
        'Cache-Control': 'no-store',
      });
    })
    .post('/', async (c) => {
      const parsed = leaveSchema.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) return c.body(null, 400);
      if (!isItsName(parsed.data.name, (await ownHousehold(c.var.db)).name)) return refuse(c, WRONG_NAME);
      const refused = await confirmPassword(c, parsed.data.password);
      if (refused) return refused;
      if ((await leave(c.var.db.household)) === 'busy') return refuse(c, BUSY);
      // The session went with the household: this takes its cookie off the browser
      const { headers } = await authFor(isSecure(c)).auth.api.signOut({ headers: sessionHeaders(c), returnHeaders: true });
      appendCookies(c, headers);
      return c.json({ next: '/sign-in?left' } satisfies z.infer<typeof nextSchema>);
    });
}
