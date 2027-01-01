import { and, asc, eq, inArray, isNotNull } from 'drizzle-orm';
import { loadOpinion } from './opinions.js';
import { outsideItems, outsideRatings, outsideReplacedOpinions, outsideSources, titleOpinions } from './schema/index.js';
import type { HouseholdDb } from './index.js';

type Answer = Omit<typeof titleOpinions.$inferSelect, 'householdId'>;
type Replaced = Omit<typeof outsideReplacedOpinions.$inferSelect, 'householdId'>;
type Key = Pick<Answer, 'titleId' | 'viewerId'>;
/** An item of a source of the viewer, with the date its rating was last applied with. */
type Held = { itemId: number; sourceId: number; titleId: string; appliedAt: Date | null };

const answerKey = ({ titleId, viewerId }: Key) => and(eq(titleOpinions.titleId, titleId), eq(titleOpinions.viewerId, viewerId));

/** Whether the answer reads as a source's rather than a person's, as `sourceWritten` does. */
const sourceLike = ({ givenBy, confirmedAt, updatedAt }: Answer | Replaced) =>
  !givenBy && (confirmedAt ?? updatedAt).getTime() === updatedAt.getTime();

/**
 * The items whose rating carries the answer's date. Sources that rated a title on one day all do, and one that has
 * recorded what it replaced is the one that wrote, so it comes first.
 */
const holders = <Item extends Held & { replaced: Replaced | null }>(items: Item[], answer: Answer | Replaced) =>
  sourceLike(answer)
    ? items
        .filter(({ appliedAt }) => appliedAt?.getTime() === answer.updatedAt.getTime())
        .sort((a, b) => Number(!a.replaced) - Number(!b.replaced))
    : [];

const answerIn = ({ opinion, createdAt, updatedAt, confirmedAt, givenBy }: Answer | Replaced) => ({ opinion, createdAt, updatedAt, confirmedAt, givenBy });

/** The deepest of what the items replaced: what stood before any of them. */
const deepest = (items: { replaced: Replaced | null }[]) =>
  items.flatMap(({ replaced }) => (replaced ? [replaced] : [])).sort((a, b) => a.updatedAt.getTime() - b.updatedAt.getTime())[0];

/**
 * The person's answer under one that sources wrote, whichever of them recorded it. There is one at most: a source that
 * writes over a person's word clears what was recorded before (`recordReplaced`).
 */
const personsUnder = (items: { replaced: Replaced | null }[]) =>
  items.flatMap(({ replaced }) => (replaced && !replaced.fromItemId ? [replaced] : []))[0];

/** The viewer's items of the titles, and what each replaced. */
async function readHeld(tx: HouseholdDb, viewerId: number, titleIds: string[]) {
  return tx
    .select({
      itemId: outsideItems.id,
      sourceId: outsideSources.id,
      titleId: outsideItems.titleId,
      appliedAt: outsideRatings.appliedAt,
      replaced: outsideReplacedOpinions,
    })
    .from(outsideItems)
    .innerJoin(outsideSources, eq(outsideSources.id, outsideItems.sourceId))
    .leftJoin(outsideRatings, eq(outsideRatings.itemId, outsideItems.id))
    .leftJoin(outsideReplacedOpinions, eq(outsideReplacedOpinions.itemId, outsideItems.id))
    .where(and(eq(outsideSources.viewerId, viewerId), inArray(outsideItems.titleId, titleIds)))
    .orderBy(asc(outsideItems.id))
    .then((rows) => rows.map((row) => ({ ...row, titleId: row.titleId! })));
}

const keep = (tx: HouseholdDb, row: Replaced) =>
  tx.insert(outsideReplacedOpinions).values(row).onConflictDoUpdate({ target: outsideReplacedOpinions.itemId, set: row });

/**
 * Records what an item's rating has just written over. `standing` is the answer that was there, read and locked before
 * the write, and the item still carries the date of its last rating. A source's own earlier answer is not recorded, nor
 * is one that itself replaced an answer of this source: what stays recorded is the last that was not its own. A person's
 * answer that no other item has recorded is never given up for a source's.
 */
export async function recordReplaced(tx: HouseholdDb, { itemId, sourceId, ...key }: Key & { itemId: number; sourceId: number }, standing: Answer | undefined) {
  const items = await readHeld(tx, key.viewerId, [key.titleId]);
  const held = standing ? holders(items, standing) : [];
  // Written over a person's word, a deletion too: what any source had replaced before it is no longer theirs
  if (!held.length) await tx.delete(outsideReplacedOpinions).where(inArray(outsideReplacedOpinions.itemId, items.map((one) => one.itemId)));
  if (!standing) return;
  const other = held.find((one) => one.sourceId !== sourceId);
  const self = held.find((one) => one.sourceId === sourceId);
  if (self && (!other || (self.replaced && !other.replaced))) return;
  const byId = new Map(items.map((one) => [one.itemId, one]));
  const seen = new Set<number>();
  for (let from = other && byId.get(other.itemId); from && !seen.has(from.itemId); from = byId.get(from.replaced?.fromItemId ?? 0)) {
    if (from.sourceId === sourceId) return;
    seen.add(from.itemId);
  }
  if (held.length && personsUnder(items)?.itemId === itemId && !personsUnder(items.filter((one) => one.itemId !== itemId))) return;
  await keep(tx, { itemId, ...answerIn(standing), fromItemId: other?.itemId ?? null });
}

/**
 * Writes a source's new value of a rating over the answer it wrote itself, and says whether anything changed. One given
 * or changed by a person, or written by another source, stays. Of sources that rated on one day, the one that has
 * recorded what it replaced is the writer.
 */
export async function correctAnswer(tx: HouseholdDb, sourceId: number, standing: Answer, opinion: Answer['opinion']): Promise<boolean> {
  const held = holders(await readHeld(tx, standing.viewerId, [standing.titleId]), standing);
  const self = held.find((one) => one.sourceId === sourceId);
  if (!self || (!self.replaced && held[0]!.replaced) || standing.opinion === opinion) return false;
  await tx.update(titleOpinions).set({ opinion }).where(answerKey(standing));
  return true;
}

/** A rating that changed at its source changes what others recorded as its answer. */
export const followRating = (tx: HouseholdDb, itemId: number, opinion: Answer['opinion'], ratedAt: Date) =>
  tx
    .update(outsideReplacedOpinions)
    .set({ opinion, createdAt: ratedAt, updatedAt: ratedAt, confirmedAt: ratedAt })
    .where(eq(outsideReplacedOpinions.fromItemId, itemId));

/** The person's answer that a source's answer to the title stands on, if a source wrote the one that stands. */
export async function readPersonsUnder(tx: HouseholdDb, standing: Answer): Promise<Answer | undefined> {
  const items = await readHeld(tx, standing.viewerId, [standing.titleId]);
  const under = holders(items, standing).length ? personsUnder(items) : undefined;
  return under && { titleId: standing.titleId, viewerId: standing.viewerId, ...answerIn(under) };
}

/**
 * Takes back the answer the source wrote for a title its viewer did not watch, and returns it. A person's answer under
 * it comes back; another source's does not.
 */
export async function withdrawAnswer(tx: HouseholdDb, sourceId: number, key: Key): Promise<Answer | undefined> {
  const [standing] = await tx.select().from(titleOpinions).where(answerKey(key)).for('update');
  if (!standing) return undefined;
  const items = await readHeld(tx, key.viewerId, [key.titleId]);
  if (!holders(items, standing).some((one) => one.sourceId === sourceId)) return undefined;
  const under = await readPersonsUnder(tx, standing);
  await tx.delete(titleOpinions).where(answerKey(key));
  if (under) await loadOpinion(tx, under);
  return standing;
}

/**
 * Puts back a source's answer that was taken with its mark, unless a newer one stands or no source holds it any more.
 * `under` is the person's answer it stood on, where that is not the one that stands now. What the sources recorded is
 * made to say so again, since one of them may be gone.
 */
export async function restoreAnswer(tx: HouseholdDb, answer: Answer, under?: Answer): Promise<void> {
  const [standing = under] = await tx.select().from(titleOpinions).where(answerKey(answer)).for('update');
  const items = await readHeld(tx, answer.viewerId, [answer.titleId]);
  const [writer] = holders(items, answer);
  if (!writer) {
    if (standing) await loadOpinion(tx, standing);
    return;
  }
  if (!(await loadOpinion(tx, answer))) return;
  const recorded = personsUnder(items);
  if (JSON.stringify(recorded && answerIn(recorded)) === JSON.stringify(standing && answerIn(standing))) return;
  await recordReplaced(tx, { ...writer, viewerId: answer.viewerId }, standing);
}

/**
 * Before a source goes: takes the answers it wrote that nobody has changed and no other source holds, puts back what they
 * replaced, and hands what it recorded to whoever still needs it, so that two sources removed in either order end where
 * the viewer was before both. What a removed source's answer was recorded as goes with its item. While a source's answer
 * stands, one of the sources left has the person's answer under it.
 */
export async function undoRatings(tx: HouseholdDb, viewerId: number, sourceId: number) {
  const titlesOfSource = await tx
    .selectDistinct({ titleId: outsideItems.titleId })
    .from(outsideItems)
    .where(and(eq(outsideItems.sourceId, sourceId), isNotNull(outsideItems.titleId)));
  const titleIds = titlesOfSource.map(({ titleId }) => titleId!);
  const items = Map.groupBy(await readHeld(tx, viewerId, titleIds), (one) => one.titleId);
  const answers = await tx
    .select()
    .from(titleOpinions)
    .where(and(eq(titleOpinions.viewerId, viewerId), inArray(titleOpinions.titleId, titleIds)))
    .for('update');

  const moved: Replaced[] = [];
  const gone: { answer: Answer; under: Replaced | undefined }[] = [];
  for (const titleId of titleIds) {
    const all = items.get(titleId) ?? [];
    const own = all.filter((one) => one.sourceId === sourceId);
    const rest = all.filter((one) => one.sourceId !== sourceId);
    const sourceOf = (itemId: number | null) => all.find((one) => one.itemId === itemId)?.sourceId;
    const under = deepest(own);
    const handOn = (to: Held) => {
      if (under && sourceOf(under.fromItemId) !== to.sourceId) moved.push({ ...under, itemId: to.itemId });
    };

    for (const one of rest) {
      const { replaced } = one;
      if (!replaced || sourceOf(replaced.fromItemId) !== sourceId) continue;
      const holder = holders(rest, replaced).find((other) => other.sourceId !== one.sourceId);
      if (!holder) handOn(one);
      else {
        moved.push({ ...replaced, fromItemId: holder.itemId });
        // It saw the answer of the same day, and so stands on what that one replaced
        if (!holder.replaced) handOn(holder);
      }
    }

    const answer = answers.find((one) => one.titleId === titleId);
    if (!answer || !holders(all, answer).length) continue;
    const holder = holders(rest, answer)[0];
    const persons = personsUnder(all);
    const back = holder ? undefined : (under ?? persons);
    if (!holder) gone.push({ answer, under: back });
    else if (!holder.replaced && holders(own, answer).length) handOn(holder);

    const keeper = holder?.itemId ?? back?.fromItemId;
    const left = rest.map((one) => ({ replaced: moved.findLast(({ itemId }) => itemId === one.itemId) ?? one.replaced }));
    if (persons && keeper && !personsUnder(left)) moved.push({ ...persons, itemId: keeper });
  }

  for (const row of moved) await keep(tx, row);
  for (const { answer, under } of gone) {
    await tx.delete(titleOpinions).where(answerKey(answer));
    if (under) await loadOpinion(tx, { titleId: answer.titleId, viewerId, ...answerIn(under) });
  }
}
