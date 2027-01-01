import { and, eq } from 'drizzle-orm';
import { loadAuthSecret } from '../env.js';
import type { Tokens } from '../sources/trakt.js';
import { decrypt, encrypt } from './encryption.js';
import type { HouseholdDb } from './index.js';
import { addItems, type ReadItem } from './outside.js';
import { outsideSources, traktConnections } from './schema/index.js';

const USE = 'trakt';

// Each token stands beside its source alone (SPEC §10.5)
function encrypted(sourceId: number, { accessToken, refreshToken, expiresAt }: Tokens) {
  const access = encrypt(USE, accessToken, String(sourceId));
  const refresh = encrypt(USE, refreshToken, String(sourceId));
  return {
    accessNonce: access.nonce,
    accessCiphertext: access.ciphertext,
    accessAuthTag: access.authTag,
    refreshNonce: refresh.nonce,
    refreshCiphertext: refresh.ciphertext,
    refreshAuthTag: refresh.authTag,
    expiresAt,
  };
}

/** The viewer's Trakt source, if they have connected one. */
export async function traktSource(db: HouseholdDb, viewerId: number) {
  const [source] = await db
    .select({ id: outsideSources.id, name: outsideSources.name, signInAgainSince: traktConnections.signInAgainSince })
    .from(outsideSources)
    .innerJoin(traktConnections, eq(traktConnections.sourceId, outsideSources.id))
    .where(and(eq(outsideSources.viewerId, viewerId), eq(outsideSources.kind, 'trakt')));
  return source && { id: source.id, name: source.name, signInAgain: !!source.signInAgainSince };
}

/** How many accounts are connected, which a new client id would sign out. */
export const connectedAccounts = (db: HouseholdDb) => db.$count(outsideSources, eq(outsideSources.kind, 'trakt'));

/**
 * A new source with its connection, or for the account that is connected already, new tokens. False, and nothing
 * written, where the viewer has another account connected: what that one brought is not this one's.
 */
export const connectTrakt = (
  db: HouseholdDb,
  { viewerId, name, addedBy }: Pick<typeof outsideSources.$inferInsert, 'viewerId' | 'name' | 'addedBy'>,
  tokens: Tokens,
  redirectUri: string | null = null,
) =>
  db.transaction(async (tx) => {
    const source = and(eq(outsideSources.viewerId, viewerId), eq(outsideSources.kind, 'trakt'));
    // A second connect at the same moment meets the unique index
    const [held] = await tx.select({ id: outsideSources.id, name: outsideSources.name }).from(outsideSources).where(source).for('update');
    if (held && held.name !== name) return false;
    const id =
      held?.id ??
      (await tx.insert(outsideSources).values({ kind: 'trakt', viewerId, name, addedBy }).returning({ id: outsideSources.id }))[0]!.id;
    const values = { ...encrypted(id, tokens), redirectUri, signInAgainSince: null };
    await tx
      .insert(traktConnections)
      .values({ sourceId: id, ...values })
      .onConflictDoUpdate({ target: traktConnections.sourceId, set: values });
    return true;
  });

const update = (db: HouseholdDb, sourceId: number, values: Partial<typeof traktConnections.$inferInsert>) =>
  db.update(traktConnections).set(values).where(eq(traktConnections.sourceId, sourceId));

/** Notes that Trakt refused the access token that ends at `expiresAt`, unless another run has renewed it meanwhile. */
export const markSignInAgain = (db: HouseholdDb, sourceId: number, expiresAt: Date) =>
  db
    .update(traktConnections)
    .set({ signInAgainSince: new Date() })
    .where(and(eq(traktConnections.sourceId, sourceId), eq(traktConnections.expiresAt, expiresAt)));

/**
 * The connection with an access token that holds for `margin` milliseconds more, renewed by `renew` where it does not.
 * A refresh token is good once, so the row is held while it is used, and what it gives is stored at once. Nothing where
 * the account needs a new sign-in, which a refusal, or a token that cannot be read, makes it.
 */
export const withTokens = (
  db: HouseholdDb,
  sourceId: number,
  margin: number,
  renew: (refreshToken: string, redirectUri: string | null) => Promise<Tokens | null>,
) =>
  db.transaction(async (tx) => {
    // With no secret at all nothing is wrong with the tokens: this fails, and marks nothing
    loadAuthSecret();
    const [row] = await tx.select().from(traktConnections).where(eq(traktConnections.sourceId, sourceId)).for('update');
    if (!row || row.signInAgainSince) return undefined;
    const read = (nonce: Buffer, ciphertext: Buffer, authTag: Buffer) => decrypt(USE, { nonce, ciphertext, authTag }, String(sourceId));
    let expiresAt = row.expiresAt;
    let accessToken = read(row.accessNonce, row.accessCiphertext, row.accessAuthTag);
    const refreshToken = read(row.refreshNonce, row.refreshCiphertext, row.refreshAuthTag);
    const due = row.expiresAt.getTime() - Date.now() < margin;
    if (accessToken && refreshToken && due) {
      const tokens = await renew(refreshToken, row.redirectUri);
      if (tokens) await update(tx, sourceId, encrypted(sourceId, tokens));
      accessToken = tokens?.accessToken ?? null;
      expiresAt = tokens?.expiresAt ?? expiresAt;
    }
    if (!accessToken || !refreshToken) {
      await update(tx, sourceId, { signInAgainSince: new Date() });
      return undefined;
    }
    return { accessToken, expiresAt, historyReadTo: row.historyReadTo, wholeReadAt: row.wholeReadAt };
  });

/**
 * Stores what one read of the account gave, begun at `at`, in one write. `whole`: it read all of the history. Nothing
 * where the source was removed while it was read.
 */
export const storeTraktRead = (db: HouseholdDb, sourceId: number, read: ReadItem[], at: Date, whole: boolean) =>
  db.transaction(async (tx) => {
    const [held] = await tx.select({ id: outsideSources.id }).from(outsideSources).where(eq(outsideSources.id, sourceId)).for('no key update');
    const [row] = await tx.select().from(traktConnections).where(eq(traktConnections.sourceId, sourceId));
    if (!held || !row) return;
    await addItems(tx, sourceId, read);
    const times = read.flatMap((item) => (item.plays ?? []).map((play) => play.watchedAt.getTime()));
    const latest = times.reduce((max, time) => Math.max(max, time), row.historyReadTo?.getTime() ?? 0);
    await update(tx, sourceId, {
      historyReadTo: latest ? new Date(latest) : null,
      ...(whole && { wholeReadAt: at }),
    });
    await tx.update(outsideSources).set({ readAt: at }).where(eq(outsideSources.id, sourceId));
  });
