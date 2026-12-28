import { createCipheriv, createDecipheriv, hkdfSync, randomBytes } from 'node:crypto';
import { envSchema, loadAuthSecret } from '../env.js';

const ALGORITHM = 'aes-256-gcm';
const TAG_BYTES = 16;

type Encrypted = { nonce: Buffer; ciphertext: Buffer; authTag: Buffer };

// A key for each use alone, derived from the secret that no backup holds (SPEC §10.5)
const derivedKey = (secret: string, use: string) => Buffer.from(hkdfSync('sha256', secret, '', use, 32));

/** `boundTo` is what the value must stand beside to be read again. */
export function encrypt(use: string, value: string, boundTo = ''): Encrypted {
  const nonce = randomBytes(12);
  const cipher = createCipheriv(ALGORITHM, derivedKey(loadAuthSecret(), use), nonce, { authTagLength: TAG_BYTES });
  cipher.setAAD(Buffer.from(boundTo));
  const ciphertext = Buffer.concat([cipher.update(value, 'utf8'), cipher.final()]);
  return { nonce, ciphertext, authTag: cipher.getAuthTag() };
}

/** `null` under another `AUTH_SECRET`, with none, or for a value that was changed or moved. */
export function decrypt(use: string, { nonce, ciphertext, authTag }: Encrypted, boundTo = ''): string | null {
  const { data: secret } = envSchema.shape.AUTH_SECRET.safeParse(process.env.AUTH_SECRET);
  if (!secret) return null;
  try {
    const decipher = createDecipheriv(ALGORITHM, derivedKey(secret, use), nonce, { authTagLength: TAG_BYTES });
    decipher.setAAD(Buffer.from(boundTo));
    decipher.setAuthTag(authTag);
    return Buffer.concat([decipher.update(ciphertext), decipher.final()]).toString('utf8');
  } catch {
    return null;
  }
}
