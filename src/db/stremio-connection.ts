import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';
import { envSchema, loadAuthSecret } from '../env.js';
import { getDb } from './index.js';
import { stremioConnection } from './schema/index.js';

/** How a run that found a key it cannot decrypt fails, as `job_runs.error` keeps it. */
export const UNREADABLE_KEY = 'The stored Stremio key cannot be read';

const ALGORITHM = 'aes-256-gcm';
const TAG_BYTES = 16;

// A key for this use alone, derived from the secret that no backup holds (SPEC §10.5)
const derivedKey = (secret: string) => Buffer.from(hkdfSync('sha256', secret, '', 'stralgo stremio auth key', 32));

function encrypt(authKey: string) {
  const nonce = randomBytes(12);
  const cipher = createCipheriv(ALGORITHM, derivedKey(loadAuthSecret()), nonce, { authTagLength: TAG_BYTES });
  const ciphertext = Buffer.concat([cipher.update(authKey, 'utf8'), cipher.final()]);
  return { nonce, ciphertext, authTag: cipher.getAuthTag() };
}

/** `null` under another `AUTH_SECRET`, with none, or for a value that was changed. */
function decrypt({ nonce, ciphertext, authTag }: typeof stremioConnection.$inferSelect): string | null {
  const { data: secret } = envSchema.shape.AUTH_SECRET.safeParse(process.env.AUTH_SECRET);
  if (!secret) return null;
  try {
    const decipher = createDecipheriv(ALGORITHM, derivedKey(secret), nonce, { authTagLength: TAG_BYTES });
    decipher.setAuthTag(authTag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}

export async function saveConnection(authKey: string, now = new Date()): Promise<void> {
  const values = { ...encrypt(authKey), connectedAt: now };
  await getDb().insert(stremioConnection).values(values).onConflictDoUpdate({ target: stremioConnection.id, set: values });
}

export async function forgetConnection(): Promise<void> {
  await getDb().delete(stremioConnection);
}

/** What was connected in the app, if anything. Its key is `null` when it cannot be decrypted. */
export async function readConnection() {
  const [row] = await getDb().select().from(stremioConnection);
  return row ? { connectedAt: row.connectedAt, key: decrypt(row) } : null;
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
