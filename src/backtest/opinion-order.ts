import { createHash } from 'node:crypto';
import { answer, type ProfileInputs } from '../engine/profile.js';

// SPEC §9.2
const HOLD_OUT_ONE_IN = 4;
export const MIN_PAIRS = 10;
const VOTE_BANDS = 4;

type ViewerId = ProfileInputs['viewers'][number]['id'];

export const FOLDS = HOLD_OUT_ONE_IN;

/** By the title's hash, so that an answer stays in its fold as others are added. */
export const foldOf = (titleId: string) => createHash('sha256').update(titleId).digest().readUInt32BE(0) % FOLDS;

/** The fold the report holds out. */
export const isHeldOut = (titleId: string) => foldOf(titleId) === 0;

/** What is held out: a fold, or the titles that match. */
export type Held = number | ((titleId: string) => boolean);

/** The viewer's answers, and the history without the titles that are held out, which leave whole. */
export function holdOut(inputs: ProfileInputs, viewerId: ViewerId, out: Held = 0) {
  const matches = typeof out === 'number' ? (titleId: string) => foldOf(titleId) === out : out;
  const answers = inputs.titles.flatMap((title) => {
    const own = answer(title, viewerId);
    return own ? [{ titleId: title.titleId, opinion: own.opinion }] : [];
  });
  const held = answers.filter(({ titleId }) => matches(titleId));
  const isHeld = new Set(held.map(({ titleId }) => titleId));
  const titles = inputs.titles.filter((title) => !isHeld.has(title.titleId));
  return { answered: answers.length, held, visible: { ...inputs, titles } };
}

type Answers = ReturnType<typeof holdOut>['held'];

/** Every pair a ranker should order, the title that belongs above first. */
export function orderedPairs(held: Answers) {
  const of = (...opinions: Answers[number]['opinion'][]) =>
    held.filter(({ opinion }) => opinions.includes(opinion)).map(({ titleId }) => titleId);
  const cross = (above: string[], below: string[]) =>
    above.flatMap((first) => below.map((second) => [first, second] as const));
  return {
    liked: cross(of('favourite', 'loved', 'liked', 'interested'), of('disliked', 'not_interested')),
    favourite: cross(of('favourite'), of('loved', 'liked')),
  };
}

/**
 * The share of pairs in the right order. A title left unranked comes after every ranked one, and two of them count
 * half, as chance would. Undefined for too few pairs.
 */
export function pairOrder(pairs: readonly (readonly [string, string])[], positions: ReadonlyMap<string, number>) {
  if (pairs.length < MIN_PAIRS) return undefined;
  return pairs.reduce((sum, pair) => sum + pairScore(pair, positions), 0) / pairs.length;
}

/** 1 when the pair is in the right order, 0 when not, and a half when neither title is ranked. */
export function pairScore([above, below]: readonly [string, string], positions: ReadonlyMap<string, number>) {
  const first = positions.get(above) ?? Infinity;
  const second = positions.get(below) ?? Infinity;
  return first < second ? 1 : first === second ? 0.5 : 0;
}

/**
 * Shares the titles evenly between bands of similar IMDb votes. A pair is alike when both are in one band, where the
 * votes say little about which belongs above.
 */
export function voteBands(titleIds: readonly string[], ratings: ReadonlyMap<string, { voteCount: number }>) {
  const votes = (titleId: string) => ratings.get(titleId)!.voteCount;
  const ordered = titleIds.toSorted((a, b) => votes(a) - votes(b) || a.localeCompare(b));
  const bands = new Map(ordered.map((titleId, index) => [titleId, Math.floor((index * VOTE_BANDS) / ordered.length)]));
  return { alike: ([a, b]: readonly [string, string]) => bands.get(a) === bands.get(b) };
}
