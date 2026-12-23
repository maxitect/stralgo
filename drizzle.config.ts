import { existsSync } from 'node:fs';
import { defineConfig } from 'drizzle-kit';
import { envSchema } from './src/env.js';

if (existsSync('.env')) process.loadEnvFile('.env');

export default defineConfig({
  dialect: 'postgresql',
  schema: './src/db/schema/index.ts',
  out: './src/db/migrations',
  // generate needs no database, so DATABASE_URL is only checked when present
  dbCredentials: { url: envSchema.pick({ DATABASE_URL: true }).partial().parse(process.env).DATABASE_URL ?? '' },
});
