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

/** What a label's category is now. Two that share a name here were split, and are scored as one. */
const MOVED: Record<string, string> = {
  biography: 'true-stories',
  'true-story': 'true-stories',
  school: 'growing-up',
  'coming-of-age': 'growing-up',
  magic: 'fantasy',
};
const SPLIT = 'survival';
const SPLIT_INTO = ['disasters', 'survival-stories'];

/**
 * Labels made on the list as it was, for the list as it is. One that a title is not about half of a merged category
 * says nothing of the whole, unless the other half says the same. `known`: the slugs of today.
 */
export function labelsForToday(labels: readonly Label[], known: ReadonlySet<string>): Label[] {
  const halves = Map.groupBy(Object.entries(MOVED), ([, now]) => now);
  const byPair = Map.groupBy(
    labels.map((one) => ({ ...one, now: MOVED[one.category] ?? one.category })),
    (one) => `${one.titleId} ${one.now}`,
  );
  return [...byPair.values()].flatMap((group): Label[] => {
    const { titleId, now } = group[0]!;
    if (!known.has(now) && now !== SPLIT) return [];
    if (group.some(({ about }) => about)) return [{ titleId, category: now, about: true }];
    const said = new Set(group.map(({ category }) => category));
    // Fantasy kept its slug and its meaning, so its own label decides
    const both = now !== 'fantasy' && halves.get(now)?.every(([old]) => said.has(old));
    return said.has(now) || both ? [{ titleId, category: now, about: false }] : [];
  });
}

/** What the model named, in the categories the labels are scored in. */
export const namedForLabels = (named: Named): Map<string, Set<string>> =>
  new Map([...named].map(([titleId, slugs]) => [titleId, new Set([...slugs, ...(SPLIT_INTO.some((one) => slugs.has(one)) ? [SPLIT] : [])])]));

/** The pairs on which label and model differ, for titles the model answered for. */
export const disputed = (labels: readonly Label[], named: Named): Label[] =>
  labels.filter(({ titleId, category, about }) => named.has(titleId) && named.get(titleId)!.has(category) !== about);
