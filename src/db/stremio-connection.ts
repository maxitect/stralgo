import { envSchema } from '../env.js';
import { decrypt, encrypt } from './encryption.js';
import { getDb } from './index.js';
import { stremioConnection } from './schema/index.js';

/** How a run that found a key it cannot decrypt fails, as `job_runs.error` keeps it. */
export const UNREADABLE_KEY = 'The stored Stremio key cannot be read';

const USE = 'stralgo stremio auth key';

export async function saveConnection(authKey: string, now = new Date()): Promise<void> {
  const values = { ...encrypt(USE, authKey), connectedAt: now };
  await getDb().insert(stremioConnection).values(values).onConflictDoUpdate({ target: stremioConnection.id, set: values });
}

export async function forgetConnection(): Promise<void> {
  await getDb().delete(stremioConnection);
}

/** What was connected in the app, if anything. Its key is `null` when it cannot be decrypted. */
export async function readConnection() {
  const [row] = await getDb().select().from(stremioConnection);
  return row ? { connectedAt: row.connectedAt, key: decrypt(USE, row) } : null;
}

/**
 * The key every call to Stremio uses: the one connected in the app, or else `STREMIO_AUTH_KEY`. A connected key that
 * cannot be read gives none, since the one in the environment may be another account's (SPEC §8.3).
 */
export async function stremioKey(): Promise<{ key: string } | { key: null; unreadable: boolean }> {
  const connection = await readConnection();
  if (connection) return connection.key ? { key: connection.key } : { key: null, unreadable: true };
  const { STREMIO_AUTH_KEY: key } = envSchema.pick({ STREMIO_AUTH_KEY: true }).parse(process.env);
  return key ? { key } : { key: null, unreadable: false };
}
