import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { admin, username } from 'better-auth/plugins';
import { getAuthDb } from '../db/index.js';
import { credentials, sessions, users, verifications } from '../db/schema/index.js';
import { errorMessage } from '../error-message.js';
import { MAX_PASSWORD, MIN_PASSWORD } from './limits.js';

/** The header the sign-in limit reads the caller's address from. Only this server sets it. */
export const CLIENT_IP_HEADER = 'x-stralgo-client-ip';

const DAY = 24 * 60 * 60;

// Requests to the library are built here, never passed through, so these origins are only names. The scheme of
// each decides whether cookies are `Secure`
const origin = (secure: boolean) => (secure ? 'https://stralgo.invalid' : 'http://localhost');

function build(db: ReturnType<typeof getAuthDb>, secret: string, secure: boolean) {
  return betterAuth({
    baseURL: origin(secure),
    secret,
    database: drizzleAdapter(db, {
      provider: 'pg',
      schema: { user: users, session: sessions, account: credentials, verification: verifications },
      transaction: true,
    }),
    emailAndPassword: {
      enabled: true,
      disableSignUp: true,
      minPasswordLength: MIN_PASSWORD,
      maxPasswordLength: MAX_PASSWORD,
    },
    user: { additionalFields: { viewerId: { type: 'number', required: false, input: false }, householdId: { type: 'number', required: true, input: false } } },
    // A phone stays signed in while it is used
    session: { expiresIn: 90 * DAY, updateAge: DAY },
    rateLimit: {
      enabled: true,
      storage: 'memory',
      customRules: { '/sign-in/*': { window: 60, max: 5 }, '/verify-password': { window: 60, max: 5 } },
    },
    advanced: {
      cookiePrefix: 'stralgo',
      useSecureCookies: secure,
      ipAddress: { ipAddressHeaders: [CLIENT_IP_HEADER] },
    },
    plugins: [username(), admin()],
    telemetry: { enabled: false },
    // A database error carries a query's parameters, a session among them: the library's lines stop short of them
    logger: {
      log: (level, message) => console[level === 'error' ? 'error' : 'warn'](`Auth: ${errorMessage(message.split('params:')[0])}`),
    },
    // To this app's error handler, which logs no parameters. A refusal is still answered by the library
    onAPIError: { throw: true },
  });
}

/** The library set up with a secret: one instance for `https`, one for `localhost` over plain HTTP. */
export function createAuth(secret: string) {
  const built = new WeakMap<object, Partial<Record<'secure' | 'local', ReturnType<typeof build>>>>();
  return (secure: boolean) => {
    const db = getAuthDb();
    const instances = built.get(db) ?? {};
    built.set(db, instances);
    const auth = (instances[secure ? 'secure' : 'local'] ??= build(db, secret, secure));
    return { auth, origin: origin(secure) };
  };
}

export type AuthFor = ReturnType<typeof createAuth>;
