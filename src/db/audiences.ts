import { and, asc, eq, inArray } from 'drizzle-orm';
import { getDb } from './index.js';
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

async function replaceAudience(titleId: string, viewerIds: number[], source: Source, confidence: number | null, db: Db = getDb()) {
  if (!viewerIds.length) throw new Error('An audience needs at least one viewer');
  const active = await activeViewerIds(db);
  if (active.length === 1) return false;
  if (!viewerIds.every((id) => active.includes(id))) throw new Error('An audience holds active viewers only');

  return db.transaction(async (tx) => {
    // Concurrent writes to one title take turns, so a manual audience cannot land between the check and the delete
    await tx.select({ id: titles.imdbId }).from(titles).where(eq(titles.imdbId, titleId)).for('no key update');
    if (source !== 'manual') {
      const [manual] = await tx
        .select({ titleId: titleAudiences.titleId })
        .from(titleAudiences)
        .where(and(eq(titleAudiences.titleId, titleId), eq(titleAudiences.source, 'manual')));
      if (manual) return false;
    }
    await tx.delete(titleAudiences).where(eq(titleAudiences.titleId, titleId));
    await tx.insert(titleAudiences).values({ titleId, source, confidence });
    await tx.insert(titleAudienceViewers).values([...new Set(viewerIds)].map((viewerId) => ({ titleId, viewerId })));
    return true;
  });
}

/** Replaces the title's audience with the household's answer. */
export const writeManualAudience = (titleId: string, viewerIds: number[], db?: Db) =>
  replaceAudience(titleId, viewerIds, 'manual', null, db);

/** Replaces the title's audience with a guess or an automatic label. A manual audience is left as it is, and returns false. */
export const writeProposedAudience = (
  titleId: string,
  viewerIds: number[],
  source: Exclude<Source, 'manual'>,
  confidence: number | null = null,
) => replaceAudience(titleId, viewerIds, source, confidence);
