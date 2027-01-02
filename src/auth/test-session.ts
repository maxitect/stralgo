// For tests alone: accounts and signed-in requests. The build leaves this file out
import { createApp } from '../addon/app.js';
import { FIRST_HOUSEHOLD, getAuthDb } from '../db/index.js';
import { sessions, users } from '../db/schema/index.js';
import { createAuth, type Kind } from './auth.js';

export const authSecret = 'a-secret-for-tests-only-0123456789abcdef';
export const password = 'correct horse battery';

/** Makes an account through the library, as the app does. */
export async function createAccount(username: string, role: 'admin' | 'user', viewerId?: number, householdId = FIRST_HOUSEHOLD) {
  const { auth } = createAuth(authSecret)(false);
  const body = { email: `${username}@stralgo.invalid`, password, name: username, role, data: { username, viewerId, householdId, toldAt: new Date() } };
  return (await auth.api.createUser({ body })).user.id;
}

/** The account that runs the instance, which is of no household (SPEC §8.3). */
export async function createSystemAdmin(username = 'root') {
  const { auth } = createAuth(authSecret)(false, 'system');
  // The library's type knows its own two roles
  const body = { email: `${username}@stralgo.invalid`, password, name: username, role: 'system' as 'admin', data: { username } };
  return (await auth.api.createUser({ body })).user.id;
}

/** Signs in without the form, so that the limit on attempts plays no part. The `cookie` header of the session. */
export async function sessionCookie(username: string, kind: Kind = 'household') {
  const { auth } = createAuth(authSecret)(false, kind);
  const { headers } = await auth.api.signInUsername({ body: { username, password }, returnHeaders: true });
  return headers.getSetCookie().map((cookie) => cookie.split(';', 1)[0]).join('; ');
}

/** An app whose requests come from a page signed in as an admin with no viewer of their own. */
export function signedInApp(options: Omit<Parameters<typeof createApp>[0], 'authSecret'>) {
  const app = createApp({ ...options, authSecret });
  let cookie: string | undefined;
  let signingIn: Promise<void> | undefined;
  const signIn = async () => {
    // The tables are emptied between tests
    if (cookie && (await getAuthDb().select({ id: sessions.id }).from(sessions).limit(1)).length) return;
    if (!(await getAuthDb().select({ id: users.id }).from(users).limit(1)).length) await createAccount('boss', 'admin');
    cookie = await sessionCookie('boss');
  };
  return {
    async request(path: string, init: RequestInit = {}) {
      // Requests sent at once share one sign-in
      await (signingIn ??= signIn().finally(() => (signingIn = undefined)));
      const headers = new Headers(init.headers);
      headers.set('cookie', cookie!);
      headers.set('sec-fetch-site', 'same-origin');
      return app.request(path, { ...init, headers });
    },
  };
}
