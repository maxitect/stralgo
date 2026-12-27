import { type Context, Hono } from 'hono';
import type { z } from 'zod';
import type { AccessEnv } from '../auth/access.js';
import type { AuthFor } from '../auth/auth.js';
import type { configSchema } from '../config.js';
import { getDb } from '../db/index.js';
import { requestJob } from '../db/job-requests.js';
import { latestSucceededRun } from '../db/latest-run.js';
import { libraryItems } from '../db/schema/index.js';
import { forgetConnection, readConnection, saveConnection } from '../db/stremio-connection.js';
import { params } from '../engine/params.js';
import { envSchema } from '../env.js';
import { errorMessage } from '../error-message.js';
import { isImdbId, toLibraryRow } from '../jobs/library-row.js';
import { fetchLibrary, NO_ANSWER } from '../sources/stremio.js';
import { createLink, readLink } from '../sources/stremio-link.js';
import { passwordCheck } from './password.js';
import type { errorSchema } from './schema/accounts.js';
import { checkSchema, passwordSchema, type stremioSchema } from './schema/stremio.js';
import { requestFirstJobs } from './start.js';
import { dateFormat, embeddingCost } from './status-jobs.js';

type Check = z.infer<typeof checkSchema>['state'];
type Outcome = { state: Check } | { error: string };

const LIFETIME_MS = params.stremio_code_minutes * 60_000;
const RUN_OUT = 'The code has run out. Start again.';

/** One connection under way. It lives in this process alone, so that nothing of it reaches the database or a backup. */
type Attempt = {
  sessionId: string;
  expiresAt: number;
  code: ReturnType<typeof createLink>;
  /** The approved key, until it is stored. */
  authKey?: string;
  /** Stored. Kept until it runs out, so that a check sent twice is answered twice. */
  done?: true;
  another?: { shared: number; stored: number };
  checking?: Promise<Outcome>;
};

/**
 * How much of the stored library the fetched one holds. An item keeps the moment it was added, which no two accounts
 * share, while they may well share popular titles. `sync` counts its items the same way.
 */
async function compare(fetched: Awaited<ReturnType<typeof fetchLibrary>>) {
  const stored = await getDb().select({ titleId: libraryItems.titleId, ctime: libraryItems.ctime }).from(libraryItems);
  const items = fetched.filter((item) => isImdbId(item._id) && (item.type === 'movie' || item.type === 'series'));
  const added = new Map(items.map(toLibraryRow).map(({ titleId, ctime }) => [titleId, ctime?.getTime()]));
  const shared = stored.filter(({ titleId, ctime }) => added.has(titleId) && added.get(titleId) === ctime?.getTime());
  return { items: items.length, stored: stored.length, shared: shared.length };
}

/** Connecting Stremio with a code (SPEC §8.3), under `/api/stremio`. The one place a request calls Stremio. */
export function stremioApi(config: z.infer<typeof configSchema>, authFor: AuthFor) {
  const confirmPassword = passwordCheck(authFor);
  let attempt: Attempt | undefined;

  const forget = (one: Attempt | undefined) => {
    if (attempt === one) attempt = undefined;
  };
  const mine = (c: Context<AccessEnv>) => {
    if (attempt && Date.now() >= attempt.expiresAt) attempt = undefined;
    return attempt?.sessionId === c.var.principal.sessionId ? attempt : undefined;
  };
  const refuse = (c: Context, error: string) => c.json({ error } satisfies z.infer<typeof errorSchema>, 409);

  /** The password again, then what the request holds. */
  const withPassword = async (c: Context<AccessEnv>) => {
    const parsed = passwordSchema.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.body(null, 400);
    return confirmPassword(c, parsed.data.password);
  };

  /** Stores the key, and asks for the library to be read: somebody is waiting to see it work. */
  async function store(one: Attempt) {
    await saveConnection(one.authKey!);
    one.done = true;
    delete one.authKey;
    delete one.another;
    // With no rows yet, the jobs that follow `sync` must run again too. The connection is made whether or not
    await latestSucceededRun()
      .then((run) => (run ? requestJob('sync') : requestFirstJobs()))
      .catch((error: unknown) => console.error(`Cannot ask for the library to be read: ${errorMessage(error)}`));
  }

  async function look(one: Attempt): Promise<Outcome> {
    if (one.done) return { state: 'connected' };
    if (one.another) return { state: 'another' };
    if (!one.authKey) {
      const reply = await readLink((await one.code).code);
      if (reply.state === 'waiting') return { state: 'waiting' };
      if (reply.state === 'refused') {
        forget(one);
        return { error: 'Stremio refused the code. Start again.' };
      }
      one.authKey = reply.authKey;
    }
    // Tried before it is stored: a key that reads no library is of no use
    let fetched: Awaited<ReturnType<typeof fetchLibrary>>;
    try {
      fetched = await fetchLibrary(one.authKey);
    } catch (error) {
      // The key is kept, and tried again at the next check
      if (error instanceof Error && error.message.startsWith(NO_ANSWER)) return { state: 'waiting' };
      forget(one);
      return { error: 'The library could not be read with the key Stremio gave. Nothing was changed. Start again.' };
    }
    const { items, stored, shared } = await compare(fetched);
    // Cancelled, replaced or run out while Stremio answered
    if (attempt !== one) return { error: RUN_OUT };
    // `sync` would refuse to read it (SPEC §4.4)
    if (items < stored / 2) {
      forget(one);
      return {
        error: `That account’s library holds ${items} titles, and ${stored} are stored here. Less than half would never be read, so nothing was changed.`,
      };
    }
    if (shared < stored * params.stremio_same_library_share) {
      one.another = { shared, stored };
      return { state: 'another' };
    }
    await store(one);
    return { state: 'connected' };
  }

  return new Hono<AccessEnv>()
    .get('/', async (c) => {
      const connection = await readConnection();
      const one = mine(c);
      // The request that began it says when Stremio gave no code
      const link = await one?.code.catch(() => undefined);
      const environment = !!envSchema.pick({ STREMIO_AUTH_KEY: true }).parse(process.env).STREMIO_AUTH_KEY;
      return c.json({
        connected: connection ? dateFormat(config).format(connection.connectedAt) : null,
        environment,
        unreadable: !!connection && !connection.key,
        firstJobsCost: (await latestSucceededRun()) ? null : embeddingCost,
        attempt: !one || one.done || !link
          ? null
          : one.another
            ? { state: 'another', ...one.another }
            : { state: 'waiting', ...link },
      } satisfies z.infer<typeof stremioSchema>);
    })
    .post('/connect', async (c) => {
      const refused = await withPassword(c);
      if (refused) return refused;
      // Asked for twice, the same session gets the same code: the phone may be reading the first
      let one = mine(c);
      if (!one || one.done) {
        one = { sessionId: c.var.principal.sessionId, expiresAt: Date.now() + LIFETIME_MS, code: createLink() };
        attempt = one;
        const started = one;
        setTimeout(() => forget(started), LIFETIME_MS).unref();
      }
      try {
        await one.code;
      } catch {
        forget(one);
        return refuse(c, 'Stremio gave no code. Try again in a moment.');
      }
      return c.body(null, 204);
    })
    .post('/check', async (c) => {
      const one = mine(c);
      if (!one) return refuse(c, RUN_OUT);
      // Checks sent at once share one reading of the code, so the key is stored once
      one.checking ??= look(one).finally(() => (one.checking = undefined));
      const outcome = await one.checking;
      return 'error' in outcome ? refuse(c, outcome.error) : c.json(checkSchema.parse(outcome));
    })
    .post('/confirm', async (c) => {
      const one = mine(c);
      // Tapped twice
      if (one?.done) return c.body(null, 204);
      if (!one?.another) return refuse(c, RUN_OUT);
      await store(one);
      return c.body(null, 204);
    })
    .post('/cancel', (c) => {
      forget(mine(c));
      return c.body(null, 204);
    })
    .post('/disconnect', async (c) => {
      const refused = await withPassword(c);
      if (refused) return refused;
      attempt = undefined;
      // Here only. What ending the session at Stremio would end with it is not known (SPEC §8.3)
      await forgetConnection();
      return c.body(null, 204);
    });
}
