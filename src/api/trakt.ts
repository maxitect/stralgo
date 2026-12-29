import { type Context, Hono } from 'hono';
import type { z } from 'zod';
import type { AccessEnv } from '../auth/access.js';
import { rebuildAfterAnswers } from '../db/job-requests.js';
import { removeSource } from '../db/outside.js';
import { connectTrakt, traktSource } from '../db/trakt.js';
import { traktKeys } from '../env.js';
import { errorMessage } from '../error-message.js';
import { accountName, pollDevice, startDevice, type Tokens, type TraktKeys } from '../sources/trakt.js';
import type { errorSchema } from './schema/accounts.js';
import { traktCheckSchema, type traktCodeSchema, type traktSchema } from './schema/outside.js';

const RUN_OUT = 'The code has run out. Start again.';

type Outcome = z.infer<typeof traktCheckSchema> | { error: string };

/** One sign-in under way. It lives in this process alone, so that nothing of it reaches the database or a backup. */
type Attempt = {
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
 * Connecting Trakt with a code (SPEC §8.3), under `/api/outside/:viewer/trakt`, on the pattern of Stremio's. With
 * Stremio's routes, the only requests that call another service's sign-in.
 */
export function traktConnect(askForJob: () => Promise<unknown>) {
  // One for each session and viewer: the code one person sees is no other's to complete
  const attempts = new Map<string, Attempt>();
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
    if (!(await connectTrakt({ viewerId: c.var.viewer.id, name, addedBy: c.var.givenBy }, one.tokens))) {
      forget(keyOf(c), one);
      return { error: 'Another Trakt account is connected here. Disconnect it first.' };
    }
    one.done = true;
    delete one.tokens;
    await askForJob();
    return { state: 'connected' };
  }

  const routes = new Hono<AccessEnv>()
    .post('/:viewer/trakt/connect', async (c) => {
      const keys = traktKeys();
      if (!keys) return c.body(null, 404);
      const source = await traktSource(c.var.viewer.id);
      if (source && !source.signInAgain) return refuse(c, 'Trakt is connected already.');
      // Asked for twice, the same session gets the same code: the phone may be reading the first
      let one = mine(c);
      if (!one || one.done) {
        one = { device: startDevice(keys), askedAt: Date.now() };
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
    .post('/:viewer/trakt/check', async (c) => {
      const keys = traktKeys();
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
      const source = await traktSource(c.var.viewer.id);
      if (!source || !(await removeSource(c.var.viewer.id, source.id))) return c.body(null, 404);
      attempts.delete(keyOf(c));
      await askForJob();
      await rebuildAfterAnswers();
      return c.body(null, 204);
    });

  /** What the page shows of Trakt. */
  async function state(c: Context<AccessEnv>): Promise<z.infer<typeof traktSchema>> {
    const setUp = !!traktKeys();
    const source = await traktSource(c.var.viewer.id);
    const one = mine(c);
    // The request that began it says when Trakt gave no code
    const attempt = setUp && one && !one.done ? await codeOf(one).catch(() => null) : null;
    return { setUp, account: source ? { sourceId: source.id, name: source.name, signInAgain: source.signInAgain } : null, attempt };
  }

  return { routes, state };
}
