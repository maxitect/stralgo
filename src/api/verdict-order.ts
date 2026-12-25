import { createHash } from 'node:crypto';

/**
 * The order the cards of one viewer and day are asked in: the rows take turns, each giving its titles and taking its
 * turn in an order made from the day, so that no row and no place comes first by right (SPEC §8.3).
 */
export function verdictOrder<Item extends { titleId: string; rowId: string }>(
  items: readonly Item[],
  day: string,
  viewerId: number,
): Item[] {
  const hash = (key: string) => createHash('sha256').update(`${day}:${viewerId}:${key}`).digest('hex');
  const sorted = <T>(list: readonly T[], key: (one: T) => string) =>
    list
      .map((one) => ({ one, at: hash(key(one)) }))
      .sort((a, b) => a.at.localeCompare(b.at))
      .map(({ one }) => one);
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
