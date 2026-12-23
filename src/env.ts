import { z } from 'zod';

export const envSchema = z.object({
  DATABASE_URL: z.url({ protocol: /^postgres(ql)?$/ }),
  ADDON_TOKEN: z.string().regex(/^[0-9a-f]{64}$/i, { error: 'must be 64 hex characters' }),
  PORT: z.coerce.number().int().min(1).max(65535).default(8080),
  // Required only by jobs that sync
  STREMIO_AUTH_KEY: z.string().min(1).optional(),
  // TMDB v3 API key. Required only by jobs that call TMDB
  TMDB_API_KEY: z.string().min(1).optional(),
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
