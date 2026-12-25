import { z } from 'zod';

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
  // Required only by jobs that sync
  STREMIO_AUTH_KEY: z.string().min(1).optional(),
  // TMDB v3 API key. Required only by jobs that call TMDB
  TMDB_API_KEY: z.string().min(1).optional(),
  // Gemini API key. Required only by the job that embeds. A malformed header value would be quoted in fetch's error
  GEMINI_API_KEY: z.string().regex(/^[\x21-\x7e]+$/, { error: 'must be one line with no spaces' }).optional(),
  // Claude API key. Required only by the curator job, with curator.runtime "api"
  ANTHROPIC_API_KEY: z.string().regex(/^[\x21-\x7e]+$/, { error: 'must be one line with no spaces' }).optional(),
  // Where the backup job writes: the compose file mounts a directory there
  BACKUP_DIR: z.string().min(1).default('/backups'),
});

export function loadEnv(source: NodeJS.ProcessEnv = process.env): z.infer<typeof envSchema> {
  const result = envSchema.safeParse(source);
  if (!result.success) {
    throw new Error(`Invalid environment:\n${z.prettifyError(result.error)}`);
  }
  return result.data;
}

export function loadAuthSecret(source: NodeJS.ProcessEnv = process.env): string {
  const result = z.object({ AUTH_SECRET: authSecret }).safeParse(source);
  if (!result.success) {
    throw new Error(`Invalid environment:\n${z.prettifyError(result.error)}`);
  }
  return result.data.AUTH_SECRET;
}
