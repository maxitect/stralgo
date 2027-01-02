import { Hono } from 'hono';
import type { z } from 'zod';
import type { AccessEnv } from '../auth/access.js';
import { hasSystemAdmin } from '../db/accounts.js';
import { saysYes, setSharing } from '../db/strategies.js';
import type { errorSchema } from './schema/accounts.js';
import { sharingSaveSchema, type sharingSchema } from './schema/settings.js';

/** Whether what the household's tests find goes to the system admin (SPEC §9.8), under `/api/sharing`. */
export function sharingApi() {
  return new Hono<AccessEnv>()
    .get('/', async (c) => {
      // With nobody to share with there is nothing to choose
      if (!(await hasSystemAdmin())) return c.body(null, 404);
      return c.json({ on: await saysYes(c.var.db), mayTurnOn: c.var.principal.isAdmin } satisfies z.infer<typeof sharingSchema>);
    })
    .post('/', async (c) => {
      const parsed = sharingSaveSchema.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) return c.body(null, 400);
      if (!(await hasSystemAdmin())) return c.body(null, 404);
      const { on } = parsed.data;
      if (on && !c.var.principal.isAdmin) {
        return c.json({ error: 'Only the admin of the household can switch this on.' } satisfies z.infer<typeof errorSchema>, 403);
      }
      await setSharing(c.var.db, on);
      return c.body(null, 204);
    });
}
