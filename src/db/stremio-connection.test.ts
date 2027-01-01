import { createDecipheriv } from 'node:crypto';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { authSecret } from '../auth/test-session.js';
import { stremioConnection } from './schema/index.js';
import { readConnection, saveConnection, stremioKey } from './stremio-connection.js';
import { useTestDb } from './test-db.js';

const db = useTestDb();
const key = 'stand-in-auth-key-1234567890';

beforeEach(() => {
  vi.stubEnv('AUTH_SECRET', authSecret);
  vi.stubEnv('STREMIO_AUTH_KEY', undefined);
});
afterEach(() => vi.unstubAllEnvs());

const row = async () => (await db.select().from(stremioConnection))[0]!;

describe('the stored key', () => {
  it('is encrypted, under a fresh nonce each time', async () => {
    await saveConnection(db, key);
    const first = await row();
    for (const value of [first.nonce, first.ciphertext, first.authTag]) {
      expect(value.toString('latin1')).not.toContain(key);
    }
    await saveConnection(db, key);
    const second = await row();
    expect(second.nonce).not.toEqual(first.nonce);
    expect(second.ciphertext).not.toEqual(first.ciphertext);
    expect((await readConnection(db))!.key).toBe(key);
  });

  it('is not readable with AUTH_SECRET itself, another secret, none, or once changed', async () => {
    await saveConnection(db, key);
    const { nonce, ciphertext, authTag } = await row();
    const raw = createDecipheriv('aes-256-gcm', Buffer.from(authSecret).subarray(0, 32), nonce);
    raw.setAuthTag(authTag);
    expect(() => Buffer.concat([raw.update(ciphertext), raw.final()])).toThrow();

    for (const other of ['another-secret-for-tests-0123456789abcdef', undefined]) {
      vi.stubEnv('AUTH_SECRET', other);
      expect((await readConnection(db))!.key).toBeNull();
      expect(await stremioKey(db)).toEqual({ key: null, unreadable: true });
    }
    vi.stubEnv('AUTH_SECRET', authSecret);
    const changed = Buffer.from(ciphertext);
    changed[0]! ^= 1;
    await db.update(stremioConnection).set({ ciphertext: changed });
    expect((await readConnection(db))!.key).toBeNull();
  });

  it('is one row, of a nonce, a value and a tag of the right lengths', async () => {
    const good = { nonce: Buffer.alloc(12, 1), ciphertext: Buffer.alloc(4, 1), authTag: Buffer.alloc(16, 1) };
    await db.insert(stremioConnection).values(good);
    const refused = [
      { ...good, id: 2 },
      { ...good, nonce: Buffer.alloc(11) },
      { ...good, authTag: Buffer.alloc(4) },
      { ...good, ciphertext: Buffer.alloc(0) },
    ];
    for (const values of refused) {
      await db.delete(stremioConnection);
      await expect(db.insert(stremioConnection).values(values)).rejects.toThrow();
    }
    await db.insert(stremioConnection).values(good);
    await expect(db.insert(stremioConnection).values(good)).rejects.toThrow();
  });
});
