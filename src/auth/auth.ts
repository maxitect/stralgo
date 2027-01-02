import { betterAuth } from 'better-auth';
import { drizzleAdapter } from 'better-auth/adapters/drizzle';
import { APIError } from 'better-auth/api';
import { admin, username } from 'better-auth/plugins';
import { isSystemAdmin } from '../db/accounts.js';
import { getAuthDb } from '../db/index.js';
import { credentials, sessions, SYSTEM, users, verifications } from '../db/schema/index.js';
import { errorMessage } from '../error-message.js';
import { MAX_PASSWORD, MIN_PASSWORD } from './limits.js';

/** The header the sign-in limit reads the caller's address from. Only this server sets it. */
export const CLIENT_IP_HEADER = 'x-stralgo-client-ip';

const DAY = 24 * 60 * 60;

// Requests to the library are built here, never passed through, so these origins are only names. The scheme of
// each decides whether cookies are `Secure`
const origin = (secure: boolean) => (secure ? 'https://stralgo.invalid' : 'http://localhost');

/** Whose sign-in it is: a household's, or the system admin's, with a cookie of its own (SPEC §8.3). */
export type Kind = 'household' | typeof SYSTEM;

const KINDS = {
  // A phone stays signed in while it is used
  household: { cookiePrefix: 'stralgo', days: 90 },
  system: { cookiePrefix: 'stralgo-system', days: 30 },
} satisfies Record<Kind, unknown>;

/** The sign-in library's own connection, or a transaction that it is to write in. */
type On = Parameters<typeof drizzleAdapter>[0];

function build(db: On, secret: string, secure: boolean, kind: Kind) {
  const { cookiePrefix, days } = KINDS[kind];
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
    user: { additionalFields: { viewerId: { type: 'number', required: false, input: false }, householdId: { type: 'number', required: false, input: false }, toldAt: { type: 'date', required: false, input: false } } },
    session: { expiresIn: days * DAY, updateAge: DAY },
    databaseHooks: {
      session: {
        create: {
          // After the password was checked, and answered as a wrong one: each sign-in refuses the other's account
          before: async ({ userId }) => {
            if ((await isSystemAdmin(userId)) !== (kind === SYSTEM)) throw new APIError('UNAUTHORIZED');
          },
        },
      },
    },
    rateLimit: {
      enabled: true,
      storage: 'memory',
      customRules: { '/sign-in/*': { window: 60, max: 5 }, '/verify-password': { window: 60, max: 5 } },
    },
    advanced: {
      cookiePrefix,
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

/**
 * The library set up with a secret: for each kind of account one instance for `https`, and one for `localhost` over plain
 * HTTP. They count the attempts together, by address. `db`: a transaction to make an account in.
 */
export function createAuth(secret: string) {
  const built = new WeakMap<object, Partial<Record<`${Kind} ${'secure' | 'local'}`, ReturnType<typeof build>>>>();
  return (secure: boolean, kind: Kind = 'household', db: On = getAuthDb()) => {
    const instances = built.get(db) ?? {};
    built.set(db, instances);
    const auth = (instances[`${kind} ${secure ? 'secure' : 'local'}`] ??= build(db, secret, secure, kind));
    return { auth, origin: origin(secure) };
  };
}

export type AuthFor = ReturnType<typeof createAuth>;
