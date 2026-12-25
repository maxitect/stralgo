import { and, asc, eq, inArray } from 'drizzle-orm';
import { getDb } from './index.js';
import type { Tx } from './opinions.js';
import { titleAudiences, titleAudienceViewers, titles, viewers } from './schema/index.js';

type Source = (typeof titleAudiences.$inferSelect)['source'];

/** The pool, or a transaction to join. */
type Db = Pick<ReturnType<typeof getDb>, 'select' | 'transaction'>;

const activeViewerIds = async (db: Pick<Db, 'select'> = getDb()) =>
  (await db.select({ id: viewers.id }).from(viewers).where(eq(viewers.active, true)).orderBy(asc(viewers.position))).map(
    ({ id }) => id,
  );

/**
 * The audience of each given title, as active viewer ids in configuration order. An unlabelled title has no entry.
 * With one active viewer every title is theirs, with no source (SPEC §4.5).
 */
export async function readAudiences(
  titleIds: string[],
  // A transaction passes itself: a second connection could be one the pool no longer has
  db: Pick<Db, 'select'> = getDb(),
): Promise<Map<string, { viewerIds: number[]; source: Source | null }>> {
  const active = await activeViewerIds(db);
  if (active.length === 1) return new Map(titleIds.map((titleId) => [titleId, { viewerIds: active, source: null }]));

  const rows = await db
    .select({ titleId: titleAudiences.titleId, viewerId: titleAudienceViewers.viewerId, source: titleAudiences.source })
    .from(titleAudiences)
    .innerJoin(titleAudienceViewers, eq(titleAudienceViewers.titleId, titleAudiences.titleId))
    .innerJoin(viewers, eq(viewers.id, titleAudienceViewers.viewerId))
    .where(and(eq(viewers.active, true), inArray(titleAudiences.titleId, titleIds)))
    .orderBy(asc(viewers.position));
  const audiences = new Map<string, { viewerIds: number[]; source: Source }>();
  for (const { titleId, viewerId, source } of rows) {
    const audience = audiences.get(titleId) ?? { viewerIds: [], source };
    audience.viewerIds.push(viewerId);
    audiences.set(titleId, audience);
  }
  return audiences;
}

type Stored = { audience: typeof titleAudiences.$inferInsert; viewerIds: number[] };

/** The audience as it is stored, with any viewer who is no longer active. */
export async function readStoredAudience(titleId: string, db: Pick<Db, 'select'>): Promise<Stored | undefined> {
  const [audience] = await db.select().from(titleAudiences).where(eq(titleAudiences.titleId, titleId));
  if (!audience) return undefined;
  const found = await db
    .select({ viewerId: titleAudienceViewers.viewerId })
    .from(titleAudienceViewers)
    .where(eq(titleAudienceViewers.titleId, titleId));
  return { audience, viewerIds: found.map(({ viewerId }) => viewerId) };
}

/** Puts an audience in place of the stored one, or none. The caller holds the title's lock. */
export async function replaceAudience(titleId: string, stored: Stored | undefined, tx: Tx) {
  await tx.delete(titleAudiences).where(eq(titleAudiences.titleId, titleId));
  if (!stored) return;
  await tx.insert(titleAudiences).values(stored.audience);
  await tx.insert(titleAudienceViewers).values([...new Set(stored.viewerIds)].map((viewerId) => ({ titleId, viewerId })));
}

/** Replaces the title's audience with the household's answer. Every audience starts as one (SPEC §4.5). */
export async function writeManualAudience(titleId: string, viewerIds: number[], db: Db = getDb()) {
  if (!viewerIds.length) throw new Error('An audience needs at least one viewer');
  const active = await activeViewerIds(db);
  if (active.length === 1) return;
  if (!viewerIds.every((id) => active.includes(id))) throw new Error('An audience holds active viewers only');

  await db.transaction(async (tx) => {
    // Concurrent writes to one title take turns
    await tx.select({ id: titles.imdbId }).from(titles).where(eq(titles.imdbId, titleId)).for('no key update');
    await replaceAudience(titleId, { audience: { titleId, source: 'manual' }, viewerIds }, tx);
  });
}

/** When the household last answered for the title, in milliseconds. Undefined with no manual audience. */
export async function decidedAt(titleId: string, db: Pick<Db, 'select'> = getDb()): Promise<number | undefined> {
  const [row] = await db
    .select({ at: titleAudiences.decidedAt })
    .from(titleAudiences)
    .where(and(eq(titleAudiences.titleId, titleId), eq(titleAudiences.source, 'manual')));
  return row?.at.getTime();
}
