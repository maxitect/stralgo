import type { Context } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import type { z } from 'zod';
import { type AccessEnv, clientIp, isSecure } from '../auth/access.js';
import { type AuthFor, CLIENT_IP_HEADER } from '../auth/auth.js';
import type { errorSchema } from './schema/accounts.js';

/**
 * The signed-in person's password again, before something a stolen session must not do. Asked of the library through its
 * handler, which limits the attempts. Returns the refusal, or nothing where the password is theirs.
 */
export function passwordCheck(authFor: AuthFor) {
  return async (c: Context<AccessEnv>, password: string): Promise<Response | undefined> => {
    const { auth, origin } = authFor(isSecure(c));
    const { status } = await auth.handler(
      new Request(`${origin}/api/auth/verify-password`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin,
          cookie: c.req.header('cookie') ?? '',
          [CLIENT_IP_HEADER]: clientIp(c),
        },
        body: JSON.stringify({ password }),
      }),
    );
    if (status >= 500) throw new Error(`The password check failed with status ${status}`);
    if (status === 200) return undefined;
    const [error, code]: [string, ContentfulStatusCode] =
      status === 429 ? ['Too many attempts. Wait a minute and try again.', 429] : ['That is not your password.', 403];
    return c.json({ error } satisfies z.infer<typeof errorSchema>, code);
  };
}
