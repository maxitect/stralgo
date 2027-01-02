import { Hono, type Context, type MiddlewareHandler } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { except } from 'hono/combine';
import { timeout } from 'hono/timeout';
import type { z } from 'zod';
import { apiRoutes } from '../api/index.js';
import { pageRoutes } from '../api/pages.js';
import { refusal } from '../api/shell.js';
import { access, type AccessEnv, safeNext } from '../auth/access.js';
import { createAuth } from '../auth/auth.js';
import { MAX_BODY } from '../auth/limits.js';
import type { configSchema } from '../config.js';
import { readBoard, servedType } from '../db/home-rows.js';
import { householdOfToken } from '../db/households.js';
import { FIRST_HOUSEHOLD, householdDb, householdWriteDb } from '../db/index.js';
import { currentSettings } from '../db/settings.js';
import { PICKED_ROW } from './rows.js';
import { errorMessage } from '../error-message.js';
import { catalogMetas } from './catalog.js';
import { health } from './health.js';
import { recordImpressions } from './impressions.js';
import { buildManifest } from './manifest.js';
import { parsePlayerEvent, recordPlayerEvent } from './player-events.js';
import { requestLog } from './request-log.js';
import { matchesToken, rawSegments, TOKEN_SHAPE } from './token.js';

// SPEC §8.1. Set per route, so that the pages can set their own
const stremioHeaders: MiddlewareHandler = async (c, next) => {
  await next();
  if (c.res.ok) {
    // A route that said `no-store` keeps it
    if (!c.res.headers.has('Cache-Control')) {
      c.header('Cache-Control', 'max-age=900, stale-while-revalidate=3600, stale-if-error=86400');
    }
    c.header('Access-Control-Allow-Origin', '*');
  }
};

// Without the length, Node sends an empty body chunked
const emptyNotFound = (c: Context) => c.body(null, 404, { 'Content-Length': '0' });

/** Routes under the secret segment, for the household whose token it is. `file` is `config.json`. */
function addonRoutes(file: z.infer<typeof configSchema>) {
  // Read anew each time: the admin renames rows, and switches the curator's, in the app (SPEC §8.3)
  // A row that is off is empty, so that a client that still asks for it shows nothing
  const metas = async (c: Context<AccessEnv>, type: string, id: string, skip: number) => {
    const config = await currentSettings(c.var.db, file);
    const found = (await servedType(c.var.db, config, id)) === type ? await catalogMetas(c.var.db, id, skip) : [];
    // An empty row is one that is waiting for a run, so no client may keep it
    if (!found.length) c.header('Cache-Control', 'no-store');
    // A title is put on the TV to be seen there now, so the client asks again each time (SPEC §8.1)
    else if (id === PICKED_ROW) c.header('Cache-Control', 'no-cache');
    return { found, timezone: config.timezone };
  };

  return new Hono<AccessEnv>()
    .get('/manifest.json', stremioHeaders, async (c) => {
      const config = await currentSettings(c.var.db, file);
      const on = (await readBoard(c.var.db, config)).filter((row) => row.on);
      // Whoever installs the addon again after a change must get the rows as they are now
      c.header('Cache-Control', 'no-store');
      return c.json(buildManifest(config, on));
    })
    .get('/catalog/:type/:file{[^/]+\\.json}', stremioHeaders, async (c) => {
      const { type, file: name } = c.req.param();
      const rowId = name.slice(0, -'.json'.length);
      const { found: served, timezone } = await metas(c, type, rowId, 0);
      // Not awaited: the catalog must not wait for a write.
      // A request that has timed out is finalised already, and served nothing
      // The household's own choice is no recommendation: it rests no title and counts as none shown (SPEC §9.3)
      if (!c.finalized && rowId !== PICKED_ROW) void recordImpressions(c.var.db, rowId, served.map((meta) => meta.id), timezone);
      return c.json({ metas: served });
    })
    .get('/catalog/:type/:id/:extra{skip=\\d+\\.json}', stremioHeaders, async (c) => {
      const { type, id, extra } = c.req.param();
      return c.json({ metas: (await metas(c, type, id, Number(extra.slice('skip='.length, -'.json'.length)))).found });
    })
    .get('/player/:type/:id/:extra{[^/]+\\.json}', stremioHeaders, (c) => {
      const { type, id, extra } = c.req.param();
      const { data: event } = parsePlayerEvent(type, id, extra.slice(0, -'.json'.length));
      if (!event) return emptyNotFound(c);
      // Not awaited: Stremio does not use the reply, and no write may hold up a request
      // Through the pool of its write, so that a flood of events takes no connection from the rows
      const { db } = c.var;
      void currentSettings(householdWriteDb(db.household), file)
        .catch((error: unknown) => {
          console.error(`Cannot read the settings: ${errorMessage(error)}`);
          return file;
        })
        .then(({ timezone }) => recordPlayerEvent(db, event, timezone));
      c.header('Cache-Control', 'no-store');
      return c.json({ success: true });
    });
}

/**
 * An address of the pages from when the token opened them, saved on a phone. It leads to the same page without the
 * token. Any token's shape will do, so that a link outlives a rotated one.
 */
const oldPageAddress = (c: Context) => {
  const [first = ''] = rawSegments(c.req.url);
  if (!/^[0-9a-f]{64}$/i.test(first)) return emptyNotFound(c);
  const { pathname, search } = new URL(c.req.url);
  const rest = `${pathname.slice(`/${first}/admin`.length) || '/'}${search}`;
  c.header('Cache-Control', 'no-store');
  c.header('Referrer-Policy', 'no-referrer');
  return c.redirect(TOKEN_SHAPE.test(rest) ? '/' : safeNext(rest), 303);
};

type Options = {
  /** `ADDON_TOKEN`, the first household's. Each other has one in the database (SPEC §10.5). */
  token: string;
  config: z.infer<typeof configSchema>;
  /** Signs the session cookies of the pages. */
  authSecret: string;
  /** Makes the first account, while there is none. */
  setupCode?: string;
  /** The public half of the notification keys. Without it no device is offered notifications. */
  pushKey?: string;
};

export function createApp({ token, config, authSecret, setupCode, pushKey }: Options) {
  const authFor = createAuth(authSecret);
  return (
    new Hono<AccessEnv>()
      .use(requestLog(token))
      // A database that accepts connections but never answers would otherwise hold the request open
      .use(timeout(10_000))
      // Before every route: it says who may call each page (SPEC §8.3)
      .use(access(authFor, refusal(config.addon.name)))
      // A file from another service is larger, and its route has a limit of its own
      .use(except('/api/outside/:viewer/file', bodyLimit({ maxSize: MAX_BODY, onError: (c) => c.body(null, 413) })))
      .get('/health', async (c) => {
        c.header('Cache-Control', 'no-store');
        return c.json(await health());
      })
      .route('/', pageRoutes(config))
      // Read anew for each request: what the admin saves in the app holds with no restart (SPEC §10.8). Signing in needs
      // none, and must not wait for the pool the rows are read from
      .use('/api/*', async (c, next) => {
        if (c.var.principal) c.set('config', await currentSettings(c.var.db, config));
        await next();
      })
      .route('/api', apiRoutes(authFor, config, setupCode, pushKey))
      .get('/:old/admin', oldPageAddress)
      .get('/:old/admin/*', oldPageAddress)
      // Everything registered from here on needs the token as its first path segment
      .use(async (c, next) => {
        const given = rawSegments(c.req.url)[0] ?? '';
        const household = matchesToken(given, token) ? FIRST_HOUSEHOLD : await householdOfToken(given);
        if (household === undefined) return emptyNotFound(c);
        c.set('token', given);
        c.set('db', householdDb(household));
        await next();
      })
      .route('/:token', addonRoutes(config))
      .notFound(emptyNotFound)
      .onError((error, c) => {
        console.error(`Request failed: ${errorMessage(error)}`);
        c.header('Cache-Control', 'no-store');
        return c.body(null, 500);
      })
  );
}
