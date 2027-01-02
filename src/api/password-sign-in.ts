import type { Context } from 'hono';
import type { z } from 'zod';
import { appendCookies, clientIp, isSecure } from '../auth/access.js';
import { type AuthFor, CLIENT_IP_HEADER, type Kind } from '../auth/auth.js';
import { MAX_SIGNING_IN } from '../auth/limits.js';
import { isSystemName } from '../db/accounts.js';
import { SYSTEM } from '../db/schema/index.js';
import { severalHouseholds } from '../env.js';
import { type errorSchema, signInSchema } from './schema/accounts.js';

/**
 * Signing in with a name and a password, for every account (SPEC §8.3). Returns its kind, whose cookie is set and no
 * other, or the refusal, which is the same whoever has the name. One try counts once against the limit.
 */
export function passwordSignIn(authFor: AuthFor) {
  let signingIn = 0;
  return async (c: Context, sent: unknown): Promise<Response | Kind> => {
    const refuse = (error: string, status: 401 | 429) => c.json({ error } satisfies z.infer<typeof errorSchema>, status);
    const wrong = () => refuse('Wrong user name or password.', 401);
    const tooMany = () => refuse('Too many attempts. Wait a minute and try again.', 429);
    const parsed = signInSchema.safeParse(sent);
    if (!parsed.success) return wrong();
    // From any number of addresses, a flood of attempts must not hold up the addon
    if (signingIn >= MAX_SIGNING_IN) return tooMany();
    signingIn += 1;
    const { username, password } = parsed.data;
    const ask = async () => {
      const kind: Kind = severalHouseholds() && (await isSystemName(username)) ? SYSTEM : 'household';
      const { auth, origin } = authFor(isSecure(c), kind);
      // Through the library's own handler, which is where it limits the attempts
      const response = await auth.handler(
        new Request(`${origin}/api/auth/sign-in/username`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', origin, [CLIENT_IP_HEADER]: clientIp(c) },
          body: JSON.stringify({ username, password }),
        }),
      );
      return { kind, response };
    };
    const { kind, response } = await ask().finally(() => (signingIn -= 1));
    if (response.status === 429) return tooMany();
    if (response.status >= 500) throw new Error(`Sign-in failed with status ${response.status}`);
    if (!response.ok) return wrong();
    appendCookies(c, response.headers);
    return kind;
  };
}
