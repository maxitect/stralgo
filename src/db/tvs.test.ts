import { eq } from 'drizzle-orm';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { authSecret } from '../auth/test-session.js';
import { tvs } from './schema/index.js';
import { useTestDb } from './test-db.js';
import { listTvs, readTv, saveTv } from './tvs.js';

const db = useTestDb();
const key = 'stand-in-tv-key-0987654321';
const certificate = Array(32).fill('AB').join(':');
const paired = { address: '192.168.1.20', certificate, wiredMac: null, wifiMac: '02:00:00:00:00:0b', key };

beforeEach(() => vi.stubEnv('AUTH_SECRET', authSecret));
afterEach(() => vi.unstubAllEnvs());

const row = async () => (await db.select().from(tvs))[0]!;
const only = async () => readTv(db, (await row()).id);

describe('a paired TV', () => {
  it('is stored with its key encrypted, and its certificate', async () => {
    await saveTv(db, 'Living room', paired);
    const { nonce, ciphertext, authTag } = await row();
    for (const value of [nonce, ciphertext, authTag]) expect(value.toString('latin1')).not.toContain(key);
    expect(await only()).toMatchObject({ name: 'Living room', ...paired, opensTitles: null });
    expect(JSON.stringify(await listTvs(db))).not.toContain(key);
  });

  it('is the same TV when its address is paired again', async () => {
    await saveTv(db, 'Living room', paired);
    const { id, nonce } = await row();
    await saveTv(db, 'Kitchen', { ...paired, key: 'another-key' });
    expect(await db.select().from(tvs)).toHaveLength(1);
    expect(await readTv(db, id)).toMatchObject({ name: 'Kitchen', key: 'another-key' });
    expect((await row()).nonce).not.toEqual(nonce);
  });

  it('has a key of no use under another secret, or beside another address or certificate', async () => {
    await saveTv(db, 'Living room', paired);
    for (const other of ['another-secret-for-tests-0123456789abcdef', undefined]) {
      vi.stubEnv('AUTH_SECRET', other);
      expect((await only())!.key).toBeNull();
    }
    vi.stubEnv('AUTH_SECRET', authSecret);
    for (const moved of [{ address: '192.168.1.21' }, { certificate: null }, { certificate: certificate.replace('AB', 'CD') }]) {
      await db.update(tvs).set(moved);
      expect((await only())!.key).toBeNull();
      await db.update(tvs).set({ address: paired.address, certificate });
    }
    expect((await only())!.key).toBe(key);
  });

  it('has an address of a private network, whoever writes it, and values of the right form', async () => {
    await saveTv(db, 'Living room', paired);
    const { id, ...good } = await row();
    await db.delete(tvs);
    const addresses = ['127.0.0.1', '8.8.8.8', '169.254.169.254', '172.32.0.1', '192.168.1.0/24', '::1', '::ffff:192.168.1.20', 'fd00::1'];
    for (const wrong of [
      ...addresses.map((address) => ({ address })),
      { name: '' },
      { certificate: 'AB' },
      { nonce: Buffer.alloc(11) },
      { authTag: Buffer.alloc(4) },
      { ciphertext: Buffer.alloc(0) },
    ]) {
      await expect(db.insert(tvs).values({ ...good, ...wrong }), JSON.stringify(wrong)).rejects.toThrow();
    }
    await db.insert(tvs).values(good);
    await expect(db.insert(tvs).values(good)).rejects.toThrow();
    expect(await db.select().from(tvs).where(eq(tvs.id, id))).toEqual([]);
  });
});
