import { z } from 'zod';

export const envSchema = z.object({
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  ADDON_TOKEN: z.string().regex(/^[0-9a-f]{64}$/i, { error: 'must be 64 hex characters' }),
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
