import type { Context } from 'hono';
import type { z } from 'zod';
import { appendCookies, clientIp, isSecure } from '../auth/access.js';
import { type AuthFor, CLIENT_IP_HEADER, type Kind } from '../auth/auth.js';
import { MAX_SIGNING_IN } from '../auth/limits.js';
import { type errorSchema, signInSchema } from './schema/accounts.js';

/**
 * Signing in with a name and a password, for a household and for the system admin, which share the limits. Returns the
 * refusal, or nothing where the cookie is set. An account of the other kind is refused as a wrong password is.
 */
export function passwordSignIn(authFor: AuthFor) {
  let signingIn = 0;
  return async (c: Context, kind: Kind, sent: unknown): Promise<Response | undefined> => {
    const refuse = (error: string, status: 401 | 429) => c.json({ error } satisfies z.infer<typeof errorSchema>, status);
    const wrong = () => refuse('Wrong user name or password.', 401);
    const tooMany = () => refuse('Too many attempts. Wait a minute and try again.', 429);
    const parsed = signInSchema.safeParse(sent);
    if (!parsed.success) return wrong();
    // From any number of addresses, a flood of attempts must not hold up the addon
    if (signingIn >= MAX_SIGNING_IN) return tooMany();
    const { auth, origin } = authFor(isSecure(c), kind);
    signingIn += 1;
    // Through the library's own handler, which is where it limits the attempts
    const response = await auth
      .handler(
        new Request(`${origin}/api/auth/sign-in/username`, {
          method: 'POST',
          headers: { 'content-type': 'application/json', origin, [CLIENT_IP_HEADER]: clientIp(c) },
          body: JSON.stringify({ username: parsed.data.username, password: parsed.data.password }),
        }),
      )
      .finally(() => (signingIn -= 1));
    if (response.status === 429) return tooMany();
    if (response.status >= 500) throw new Error(`Sign-in failed with status ${response.status}`);
    if (!response.ok) return wrong();
    appendCookies(c, response.headers);
    return undefined;
  };
}
