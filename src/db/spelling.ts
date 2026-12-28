// SPEC §8.3: how far a typed word may stand from one of a name, and how well a name answers what was typed
import { params } from '../engine/params.js';

/** How a name answers a query, the best first. Every one but `close` holds what was typed. */
export const rank = { exact: 0, same: 1, start: 2, wordStart: 3, inside: 4, words: 5, close: 6 } as const;
export type Match = { rank: (typeof rank)[keyof typeof rank]; typos: number };

/** A query, folded as names are, and its words with "&" read as "and" and numbers as figures (`search_words`). */
export type Query = { fold: string; words: string[] };
/** The words of names that each word of a query may stand for, each with how many typos apart: 0 also where it only starts it. */
export type Variants = ReadonlyMap<string, number>[];

// Words that a name may hold or leave out without being another name
export const small: ReadonlySet<string> = new Set(['and', 'the', 'of', 'a', 'an']);

/** The places of the words that a name must answer: all but the small ones, unless there is nothing else. */
export function needed(words: readonly string[]): number[] {
  const places = words.map((_, place) => place);
  const telling = places.filter((place) => !small.has(words[place]!));
  return telling.length ? telling : places;
}

/** Forgive less the shorter the word is. A number is taken as typed: 1999 is not 1998. */
export function allowedTypos(word: string): number {
  if (/^\d+$/.test(word) || word.length < params.search_typo_letters) return 0;
  return word.length < params.search_two_typos_letters ? 1 : 2;
}

/** Letters too many, too few, wrong, or two neighbours swapped, each counting as one (optimal string alignment). */
export function distance(a: string, b: string): number {
  let before: number[] = [];
  let above = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const row = [i];
    for (let j = 1; j <= b.length; j++) {
      let cost = Math.min(above[j]! + 1, row[j - 1]! + 1, above[j - 1]! + (a[i - 1] === b[j - 1] ? 0 : 1));
      if (i > 1 && j > 1 && a[i - 1] === b[j - 2] && a[i - 2] === b[j - 1]) cost = Math.min(cost, before[j - 2]! + 1);
      row[j] = cost;
    }
    before = above;
    above = row;
  }
  return above[b.length]!;
}

/** A name's words, each two neighbours as one, and all as one, as `search_terms` gives them. */
export const terms = (words: readonly string[]) => [
  ...words,
  ...words.slice(1).map((word, place) => words[place]! + word),
  ...(words.length > 2 ? [words.join('')] : []),
];

/** Each word of the query found among the name's, with the typos that takes, or nothing where one is not. */
function typosAmong(name: readonly string[], query: Query, variants: Variants): number | undefined {
  const held = terms(name);
  let typos = 0;
  for (const place of needed(query.words)) {
    const found = held.flatMap((term) => variants[place]!.get(term) ?? []);
    if (!found.length) return undefined;
    typos += Math.min(...found);
  }
  return typos;
}

/** `joined`: the variants of the query's words written as one, for a name that does so. */
export function match(fold: string, words: readonly string[], query: Query, variants: Variants, joined?: Variants): Match | undefined {
  const typed = query.fold;
  const found = (at: Match['rank']) => ({ rank: at, typos: 0 });
  if (fold === typed) return found(rank.exact);
  const [mine, theirs] = [query.words.join(''), words.join('')];
  if (mine === theirs || typed.replaceAll(' ', '') === fold.replaceAll(' ', '')) return found(rank.same);
  if (fold.startsWith(typed)) return found(rank.start);
  if (` ${fold}`.includes(` ${typed}`)) return found(rank.wordStart);
  if (fold.includes(typed)) return found(rank.inside);
  const apart = [typosAmong(words, query, variants)];
  if (joined) apart.push(typosAmong(words, { fold: mine, words: [mine] }, joined));
  const typos = Math.min(...apart.flatMap((one) => one ?? []));
  if (typos === Infinity) return undefined;
  return typos ? { rank: rank.close, typos } : found(rank.words);
}
