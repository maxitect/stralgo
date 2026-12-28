// Runs before every test file. A test sees the same environment on every machine: nothing of the shell's, `.env`'s or
// `config.json`'s, as in CI, and a DATABASE_URL that can only name this worker's test database
import { inject } from 'vitest';
import { envSchema } from '../env.js';
import { workerDatabaseUrl } from './test-databases.js';

for (const name of Object.keys(envSchema.shape)) delete process.env[name];
// A test that wants a configuration names one: the default is a file that is nowhere
process.env.CONFIG_PATH = '/nonexistent/config.json';
const databaseUrl = inject('databaseUrl');
if (databaseUrl) process.env.DATABASE_URL = workerDatabaseUrl(databaseUrl, process.env.VITEST_POOL_ID);
