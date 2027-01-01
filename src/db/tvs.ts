import { and, asc, eq, isNotNull } from 'drizzle-orm';
import { decrypt, encrypt } from './encryption.js';
import type { HouseholdDb } from './index.js';
import { tvs } from './schema/index.js';

const USE = 'stralgo tv key';

type Row = typeof tvs.$inferSelect;
/** What a pairing gives. The key is the TV's own: whoever has it can open things there. */
export type Paired = Pick<Row, 'address' | 'certificate' | 'wiredMac' | 'wifiMac'> & { key: string };

// A key put beside another address or certificate cannot be read, so that it goes to no other device
const boundTo = ({ address, certificate }: Pick<Row, 'address' | 'certificate'>) => `${address} ${certificate ?? 'no certificate'}`;

export const listTvs = (db: HouseholdDb) =>
  db
    .select({
      id: tvs.id,
      name: tvs.name,
      address: tvs.address,
      opensTitles: tvs.opensTitles,
      encrypted: isNotNull(tvs.certificate).mapWith(Boolean),
    })
    .from(tvs)
    .orderBy(asc(tvs.name), asc(tvs.id));

/** Whether the TV at an address was paired with TLS, so that it is not paired again without. */
export const hasCertificate = async (db: HouseholdDb, address: string) =>
  (await db.$count(tvs, and(eq(tvs.address, address), isNotNull(tvs.certificate)))) > 0;

/** A paired TV. Its key is `null` when it cannot be decrypted. */
export async function readTv(db: HouseholdDb, id: number) {
  const [row] = await db.select().from(tvs).where(eq(tvs.id, id));
  if (!row) return undefined;
  const { name, address, certificate, wiredMac, wifiMac, opensTitles } = row;
  return { id, name, address, certificate, wiredMac, wifiMac, opensTitles, key: decrypt(USE, row, boundTo(row)) };
}

/** Stores a pairing. The same address again is the same TV, paired anew. */
export async function saveTv(db: HouseholdDb, name: string, { key, ...paired }: Paired, now = new Date()): Promise<void> {
  const values = { name, ...paired, ...encrypt(USE, key, boundTo(paired)), opensTitles: null, pairedAt: now };
  await db.insert(tvs).values(values).onConflictDoUpdate({ target: [tvs.householdId, tvs.address], set: values });
}

const change = async (db: HouseholdDb, id: number, set: Partial<Pick<Row, 'name' | 'opensTitles'>>) =>
  !!(await db.update(tvs).set(set).where(eq(tvs.id, id))).rowCount;

export const renameTv = (db: HouseholdDb, id: number, name: string) => change(db, id, { name });
export const setOpensTitles = (db: HouseholdDb, id: number, opensTitles: boolean) => change(db, id, { opensTitles });

export async function removeTv(db: HouseholdDb, id: number): Promise<void> {
  await db.delete(tvs).where(eq(tvs.id, id));
}
