import { createHash } from 'node:crypto';

/** A list in an order made from the seed and the key of each entry alone. */
const shuffled =
  (seed: string) =>
  <T>(list: readonly T[], key: (one: T) => string): T[] =>
    list
      .map((one) => ({ one, at: createHash('sha256').update(`${seed}:${key(one)}`).digest('hex') }))
      .sort((a, b) => a.at.localeCompare(b.at))
      .map(({ one }) => one);

/** The cards of a comparison, ordered by the titles alone, so that no place in the order says which side held one. */
export const versionOrder = <Item extends { titleId: string }>(items: readonly Item[], viewerId: number) =>
  shuffled(`version:${viewerId}`)(items, (item) => item.titleId);

/**
 * The order the cards of one viewer and day are asked in: the rows take turns, each giving its titles and taking its
 * turn in an order made from the day, so that no row and no place comes first by right (SPEC §8.3).
 */
export function verdictOrder<Item extends { titleId: string; rowId: string }>(
  items: readonly Item[],
  day: string,
  viewerId: number,
): Item[] {
  const sorted = shuffled(`${day}:${viewerId}`);
  const rows = [...Map.groupBy(items, (item) => item.rowId)].map(([rowId, found]) => ({
    rowId,
    items: sorted(found, (item) => item.titleId),
  }));
  const ordered: Item[] = [];
  for (let turn = 0; ordered.length < items.length; turn++) {
    const giving = rows.filter((row) => row.items.length > turn);
    for (const row of sorted(giving, ({ rowId }) => `${turn}:${rowId}`)) ordered.push(row.items[turn]!);
  }
  return ordered;
}
