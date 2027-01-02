import { createHash, randomBytes } from 'node:crypto';
import { type Context, Hono } from 'hono';
import type { z } from 'zod';
import { type AccessEnv, answerableBy } from '../auth/access.js';
import { rebuildAfterAnswers } from '../db/job-requests.js';
import { removeSource } from '../db/outside.js';
import { connectTrakt, traktSource } from '../db/trakt.js';
import { traktApplication } from '../db/settings.js';
import { type HouseholdDb, whenHouseholdGoes } from '../db/index.js';
import { errorMessage } from '../error-message.js';
import { accountName, authorizeUrl, exchangeCode, pollDevice, startDevice, type Tokens, type TraktKeys } from '../sources/trakt.js';
import type { errorSchema } from './schema/accounts.js';
import {
  type traktAuthorizeSchema,
  traktCheckSchema,
  type traktCodeSchema,
  type traktConnectedSchema,
  type traktRefusedSchema,
  traktReturnSchema,
  type traktSchema,
} from './schema/outside.js';

const RUN_OUT = 'The code has run out. Start again.';
const SIGN_IN_GONE = 'This sign-in has run out. Start again.';
const ANOTHER = 'Another Trakt account is connected here. Disconnect it first.';
const ALREADY = 'Trakt is connected already.';

// The page Trakt sends the browser back to, the same for every viewer since Trakt compares the address exactly
const RETURN_PATH = '/trakt/return';
const SIGN_IN_MS = 10 * 60_000;
const LOCAL_HOSTS = ['localhost', '127.0.0.1', '[::1]'];

/** One sign-in by redirect under way, kept in this process alone, under its `state`. */
type Redirect = {
  household: number;
  sessionId: string;
  viewerId: number;
  givenBy: string | null;
  verifier: string;
  redirectUri: string;
  clientId: string;
  expiresAt: number;
};

const unguessable = () => randomBytes(32).toString('base64url');

/** This server's return page, at the address the browser says it sent from. Plain HTTP serves for this machine alone. */
function returnAddress(c: Context) {
  const from = URL.parse(c.req.header('origin') ?? '');
  if (!from || (from.protocol !== 'https:' && !LOCAL_HOSTS.includes(from.hostname))) return undefined;
  return `${from.origin}${RETURN_PATH}`;
}

type Outcome = z.infer<typeof traktCheckSchema> | { error: string };

/** One sign-in under way. It lives in this process alone, so that nothing of it reaches the database or a backup. */
type Attempt = {
  household: number;
  device: ReturnType<typeof startDevice>;
  /** Set once Trakt has given the code, as are the two below. */
  expiresAt?: number;
  askedAt: number;
  /** Given once: kept until the account's name is read and both are stored. */
  tokens?: Tokens;
  /** Stored. Kept until it runs out, so that a check sent twice is answered twice. */
  done?: true;
  checking?: Promise<Outcome>;
};

/**
 * Connecting Trakt, by redirect or with a code (SPEC §8.3), under `/api/outside/:viewer/trakt` and
 * `/api/outside/trakt/return`. With Stremio's routes, the only requests that call another service's sign-in.
 */
export function traktConnect(askForJob: (db: HouseholdDb) => Promise<unknown>) {
  // One for each session and viewer: the code one person sees is no other's to complete
  const attempts = new Map<string, Attempt>();
  const redirects = new Map<string, Redirect>();
  whenHouseholdGoes((household) => {
    for (const under of [attempts, redirects]) for (const [key, one] of under) if (one.household === household) under.delete(key);
  });
  const forgetRedirects = (sessionId: string, viewerId: number) => {
    for (const [state, one] of redirects) {
      if (one.sessionId === sessionId && one.viewerId === viewerId) redirects.delete(state);
    }
  };
  const keyOf = (c: Context<AccessEnv>) => `${c.var.principal.sessionId} ${c.var.viewer.id}`;
  const forget = (key: string, one: Attempt) => {
    if (attempts.get(key) === one) attempts.delete(key);
  };
  const mine = (c: Context<AccessEnv>) => {
    const one = attempts.get(keyOf(c));
    if (!one?.expiresAt || Date.now() < one.expiresAt) return one;
    attempts.delete(keyOf(c));
    return undefined;
  };
  const refuse = (c: Context, error: string) => c.json({ error } satisfies z.infer<typeof errorSchema>, 409);
  const codeOf = async (one: Attempt): Promise<z.infer<typeof traktCodeSchema>> => {
    const { userCode, url, interval } = await one.device;
    return { code: userCode, url, every: Math.max(interval, 1) };
  };

  async function look(c: Context<AccessEnv>, one: Attempt, keys: TraktKeys): Promise<Outcome> {
    if (one.done) return { state: 'connected' };
    const { deviceCode, interval } = await one.device;
    if (!one.tokens) {
      // Asked no more often than Trakt says, whatever the page does
      if (Date.now() - one.askedAt < interval * 1000) return { state: 'waiting' };
      one.askedAt = Date.now();
      const reply = await pollDevice(keys, deviceCode);
      if (reply.state === 'waiting') return { state: 'waiting' };
      if (reply.state !== 'done') {
        forget(keyOf(c), one);
        return { error: reply.state === 'refused' ? 'Trakt was told no. Nothing was connected.' : RUN_OUT };
      }
      one.tokens = reply.tokens;
    }
    let name: string;
    try {
      name = await accountName(keys, one.tokens.accessToken);
    } catch (error) {
      // The tokens are kept, and the name asked for again at the next check
      console.warn(`trakt: the account was not read: ${errorMessage(error)}`);
      return { state: 'waiting' };
    }
    // Cancelled or replaced while Trakt answered
    if (attempts.get(keyOf(c)) !== one) return { error: RUN_OUT };
    if (!(await connectTrakt(c.var.db, { viewerId: c.var.viewer.id, name, addedBy: c.var.givenBy }, one.tokens))) {
      forget(keyOf(c), one);
      return { error: ANOTHER };
    }
    one.done = true;
    delete one.tokens;
    await askForJob(c.var.db);
    return { state: 'connected' };
  }

  const routes = new Hono<AccessEnv>()
    .post('/:viewer/trakt/connect', async (c) => {
      const keys = await traktApplication(c.var.db);
      if (!keys) return c.body(null, 404);
      const source = await traktSource(c.var.db, c.var.viewer.id);
      if (source && !source.signInAgain) return refuse(c, ALREADY);
      // Asked for twice, the same session gets the same code: the phone may be reading the first
      let one = mine(c);
      if (!one || one.done) {
        one = { household: c.var.db.household, device: startDevice(keys), askedAt: Date.now() };
        attempts.set(keyOf(c), one);
      }
      try {
        const { expiresIn } = await one.device;
        if (!one.expiresAt) {
          one.expiresAt = Date.now() + expiresIn * 1000;
          const [key, started] = [keyOf(c), one];
          setTimeout(() => forget(key, started), expiresIn * 1000).unref();
        }
        return c.json((await codeOf(one)) satisfies z.infer<typeof traktCodeSchema>);
      } catch (error) {
        forget(keyOf(c), one);
        console.warn(`trakt: no code: ${errorMessage(error)}`);
        return refuse(c, 'Trakt gave no code. Try again in a moment.');
      }
    })
    .post('/:viewer/trakt/authorize', async (c) => {
      const keys = await traktApplication(c.var.db);
      if (!keys) return c.body(null, 404);
      const source = await traktSource(c.var.db, c.var.viewer.id);
      if (source && !source.signInAgain) return refuse(c, ALREADY);
      const redirectUri = returnAddress(c);
      if (!redirectUri) return refuse(c, 'Trakt cannot send you back to this address. Use a code instead.');
      const [state, verifier] = [unguessable(), unguessable()];
      const { sessionId } = c.var.principal;
      // One for each session and viewer: the latest tap is the one that counts
      forgetRedirects(sessionId, c.var.viewer.id);
      redirects.set(state, {
        household: c.var.db.household,
        sessionId,
        viewerId: c.var.viewer.id,
        givenBy: c.var.givenBy,
        verifier,
        redirectUri,
        clientId: keys.clientId,
        expiresAt: Date.now() + SIGN_IN_MS,
      });
      setTimeout(() => redirects.delete(state), SIGN_IN_MS).unref();
      const challenge = createHash('sha256').update(verifier).digest('base64url');
      return c.json({ url: authorizeUrl(keys, { redirectUri, state, challenge }) } satisfies z.infer<typeof traktAuthorizeSchema>);
    })
    // Back from Trakt. A post from this server's own page, as every write is
    .post('/trakt/return', async (c) => {
      const no = (error: string, slug?: string) => c.json({ error, slug } satisfies z.infer<typeof traktRefusedSchema>, 409);
      const body = traktReturnSchema.safeParse(await c.req.json().catch(() => null));
      if (!body.success) return no(SIGN_IN_GONE);
      const { state, code } = body.data;
      const one = redirects.get(state);
      // Another session takes nothing from the one that began, which can still finish
      if (!one || one.sessionId !== c.var.principal.sessionId || Date.now() >= one.expiresAt) return no(SIGN_IN_GONE);
      // Good once, also when sent twice at once
      redirects.delete(state);
      // A leave to answer for somebody may have been taken back since
      const viewer = (await answerableBy(c.var.db, c.var.principal)).find(({ id }) => id === one.viewerId);
      if (!viewer) return no(SIGN_IN_GONE);
      if (!code) return no('Trakt was told no. Nothing was connected.', viewer.slug);
      const keys = await traktApplication(c.var.db);
      if (keys?.clientId !== one.clientId) return no(SIGN_IN_GONE, viewer.slug);
      let tokens: Tokens;
      let name: string;
      try {
        tokens = await exchangeCode(keys, { code, verifier: one.verifier, redirectUri: one.redirectUri });
        name = await accountName(keys, tokens.accessToken);
      } catch (error) {
        console.warn(`trakt: not signed in: ${errorMessage(error)}`);
        return no('Trakt did not finish the sign-in. Nothing was connected.', viewer.slug);
      }
      if (!(await connectTrakt(c.var.db, { viewerId: viewer.id, name, addedBy: one.givenBy }, tokens, one.redirectUri))) {
        return no(ANOTHER, viewer.slug);
      }
      await askForJob(c.var.db);
      return c.json({ slug: viewer.slug } satisfies z.infer<typeof traktConnectedSchema>);
    })
    .post('/:viewer/trakt/check', async (c) => {
      const keys = await traktApplication(c.var.db);
      if (!keys) return c.body(null, 404);
      const one = mine(c);
      if (!one) return refuse(c, RUN_OUT);
      // Checks sent at once share one question, so the source is made once
      one.checking ??= look(c, one, keys).finally(() => (one.checking = undefined));
      const outcome = await one.checking;
      return 'error' in outcome ? refuse(c, outcome.error) : c.json(traktCheckSchema.parse(outcome));
    })
    .post('/:viewer/trakt/cancel', (c) => {
      attempts.delete(keyOf(c));
      return c.body(null, 204);
    })
    // _Remove_ under another name: what the account brought goes with it (SPEC §4.7)
    .post('/:viewer/trakt/disconnect', async (c) => {
      const source = await traktSource(c.var.db, c.var.viewer.id);
      if (!source || !(await removeSource(c.var.db, c.var.viewer.id, source.id))) return c.body(null, 404);
      attempts.delete(keyOf(c));
      forgetRedirects(c.var.principal.sessionId, c.var.viewer.id);
      await askForJob(c.var.db);
      await rebuildAfterAnswers(c.var.db);
      return c.body(null, 204);
    });

  /** What the page shows of Trakt. */
  async function state(c: Context<AccessEnv>): Promise<z.infer<typeof traktSchema>> {
    const setUp = !!(await traktApplication(c.var.db));
    const source = await traktSource(c.var.db, c.var.viewer.id);
    const one = mine(c);
    // The request that began it says when Trakt gave no code
    const attempt = setUp && one && !one.done ? await codeOf(one).catch(() => null) : null;
    return { setUp, account: source ? { sourceId: source.id, name: source.name, signInAgain: source.signInAgain } : null, attempt };
  }

  return { routes, state };
}
