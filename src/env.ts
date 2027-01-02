import { z } from 'zod';
import { learnerModels } from './sources/learner.js';

const authSecret = z
  .string({ error: 'is missing. Set it to the output of: openssl rand -hex 32' })
  .min(32, { error: 'must be at least 32 characters: openssl rand -hex 32' });

export const envSchema = z.object({
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  ADDON_TOKEN: z.string().regex(/^[0-9a-f]{64}$/i, { error: 'must be 64 hex characters' }),
  // Signs the session cookies of the pages. Required by `serve`, by `job migrate`, which an update runs before it
  // replaces the running version, and by `job admin-password`: see `loadAuthSecret`
  AUTH_SECRET: authSecret.optional(),
  PORT: z.coerce.number().int().min(1).max(65535).default(8080),
  // Read by the jobs that sync, where Stremio was not connected in the app (SPEC §8.3)
  STREMIO_AUTH_KEY: z.string().min(1).optional(),
  // TMDB v3 API key. Required only by jobs that call TMDB
  TMDB_API_KEY: z.string().min(1).optional(),
  // Gemini API key. Required only by the job that embeds. A malformed header value would be quoted in fetch's error
  GEMINI_API_KEY: z.string().regex(/^[\x21-\x7e]+$/, { error: 'must be one line with no spaces' }).optional(),
  // Claude API key. Required only by the AI features that the Claude API runs (SPEC §8.3)
  ANTHROPIC_API_KEY: z.string().regex(/^[\x21-\x7e]+$/, { error: 'must be one line with no spaces' }).optional(),
  // TypeSafe API key. Required only while Jev sorts the titles into categories (SPEC §8.3)
  TYPESAFE_API_KEY: z.string().regex(/^[\x21-\x7e]+$/, { error: 'must be one line with no spaces' }).optional(),
  // The key pair that signs notifications (RFC 8292), unpadded base64url. Without both, none are offered or sent
  VAPID_PUBLIC_KEY: z.string().regex(/^[\w-]{87}$/, { error: 'must be a VAPID public key' }).optional(),
  VAPID_PRIVATE_KEY: z.string().regex(/^[\w-]{43}$/, { error: 'must be a VAPID private key' }).optional(),
  // The household's application at Trakt. Without its client id nothing of Trakt is offered. Both go into a header or a
  // body, where a value with a space would be quoted in fetch's error
  TRAKT_CLIENT_ID: z.string().regex(/^[\x21-\x7e]*$/, { error: 'must be one line with no spaces' }).optional(),
  TRAKT_CLIENT_SECRET: z.string().regex(/^[\x21-\x7e]*$/, { error: 'must be one line with no spaces' }).optional(),
  // The learner service (learner/), where the instance runs one (SPEC §10.1)
  LEARNER_URL: z.url({ protocol: /^https?$/ }).optional(),
  // The model it is asked for. `stand-in` is a logistic regression that needs no weights, for tries
  LEARNER_MODEL: z.enum(learnerModels).default('tabpfn-open'),
  // Where the service's replies are kept while a test runs
  LEARNER_REPLIES_DIR: z.string().min(1).default('work/replies'),
  // Where the backup job writes: the compose file mounts a directory there
  BACKUP_DIR: z.string().min(1).default('/backups'),
  // Whether this server may take in more than one household, with a system admin (SPEC §8.3)
  SEVERAL_HOUSEHOLDS: z
    .enum(['', 'true', 'false'], { error: 'must be true or false' })
    .optional()
    .transform((word) => word === 'true'),
});

export function loadEnv(source: NodeJS.ProcessEnv = process.env): z.infer<typeof envSchema> {
  const result = envSchema.safeParse(source);
  if (!result.success) {
    throw new Error(`Invalid environment:\n${z.prettifyError(result.error)}`);
  }
  return result.data;
}

/** Both halves of the notification keys, or nothing. */
export const pushKeys = ({ VAPID_PUBLIC_KEY: publicKey, VAPID_PRIVATE_KEY: privateKey }: z.infer<typeof envSchema>) =>
  publicKey && privateKey ? { publicKey, privateKey } : undefined;

/**
 * The household's application at Trakt, where it has one. A client id saved in the app (`saved`) wins, and the secret
 * then goes only with the id it was given for.
 */
export function traktKeys(source: NodeJS.ProcessEnv = process.env, saved?: string | null) {
  const { TRAKT_CLIENT_ID: clientId, TRAKT_CLIENT_SECRET: clientSecret } = envSchema
    .pick({ TRAKT_CLIENT_ID: true, TRAKT_CLIENT_SECRET: true })
    .parse(source);
  const id = saved || clientId;
  if (!id) return undefined;
  return { clientId: id, clientSecret: !clientId || clientId === id ? clientSecret || undefined : undefined };
}

/** What names the learner service. Read alone, so that it needs no other variable. */
export function learnerEnv(source: NodeJS.ProcessEnv = process.env) {
  return envSchema.pick({ LEARNER_URL: true, LEARNER_MODEL: true, LEARNER_REPLIES_DIR: true }).parse(source);
}

export const severalHouseholds = (source: NodeJS.ProcessEnv = process.env): boolean =>
  envSchema.pick({ SEVERAL_HOUSEHOLDS: true }).parse(source).SEVERAL_HOUSEHOLDS;

/** Stops a command that would begin what the setting leaves out. */
export function assertSeveralHouseholds(): void {
  if (!severalHouseholds()) {
    throw new Error('This server is for one household: to let it take in more, set SEVERAL_HOUSEHOLDS=true in its environment and restart it, as docs/several-households.md says');
  }
}

export function loadAuthSecret(source: NodeJS.ProcessEnv = process.env): string {
  const result = z.object({ AUTH_SECRET: authSecret }).safeParse(source);
  if (!result.success) {
    throw new Error(`Invalid environment:\n${z.prettifyError(result.error)}`);
  }
  return result.data.AUTH_SECRET;
}
