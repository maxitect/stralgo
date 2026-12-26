/** One judged pair: whether the title is about the category. */
export type Label = { titleId: string; category: string; about: boolean };
/** The categories a model put each title in. A title it did not answer for is not in the map. */
export type Named = ReadonlyMap<string, ReadonlySet<string>>;
type Share = { hits: number; total: number; share: number; low: number; high: number };

/** A share with its 95% Wilson interval. An empty one is not a number. */
export function wilson(hits: number, total: number): Share {
  const z = 1.96;
  const share = hits / total;
  const middle = share + z ** 2 / (2 * total);
  const spread = z * Math.sqrt((share * (1 - share)) / total + z ** 2 / (4 * total ** 2));
  const scale = 1 + z ** 2 / total;
  return { hits, total, share, low: (middle - spread) / scale, high: (middle + spread) / scale };
}

function counts(labels: readonly Label[], named: Named) {
  let right = 0;
  let wrong = 0;
  let missed = 0;
  for (const { titleId, category, about } of labels) {
    const names = named.get(titleId);
    if (!names) continue;
    if (names.has(category) && about) right += 1;
    else if (names.has(category)) wrong += 1;
    else if (about) missed += 1;
  }
  return { right, wrong, missed };
}

/** Precision and recall on the labelled pairs alone: a category that nobody judged for a title counts nowhere. */
export function score(labels: readonly Label[], named: Named): { precision: Share; recall: Share } {
  const { right, wrong, missed } = counts(labels, named);
  return { precision: wilson(right, right + wrong), recall: wilson(right, right + missed) };
}

export function scoreByCategory(labels: readonly Label[], named: Named): Map<string, ReturnType<typeof score>> {
  const groups = Map.groupBy(labels, ({ category }) => category);
  return new Map([...groups].map(([category, group]) => [category, score(group, named)]));
}

/** The means over the categories, which count alike however many labels they have. */
export function meanOverCategories(labels: readonly Label[], named: Named) {
  const scores = [...scoreByCategory(labels, named).values()];
  const mean = (kind: 'precision' | 'recall') => {
    const shares = scores.map((each) => each[kind].share).filter((share) => !Number.isNaN(share));
    return shares.reduce((sum, share) => sum + share, 0) / shares.length;
  };
  return { precision: mean('precision'), recall: mean('recall') };
}
