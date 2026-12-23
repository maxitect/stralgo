import { createHash } from 'node:crypto';
import { answer, type ProfileInputs } from '../engine/profile.js';

// SPEC §9.2
const HOLD_OUT_ONE_IN = 4;
export const MIN_PAIRS = 10;

type ViewerId = ProfileInputs['viewers'][number]['id'];

/** By the title's hash, so that an answer stays on its side of the line as others are added. */
export const isHeldOut = (titleId: string) =>
  createHash('sha256').update(titleId).digest().readUInt32BE(0) % HOLD_OUT_ONE_IN === 0;

/** The viewer's answers, and the history without the titles held out, which leave whole. */
export function holdOut(inputs: ProfileInputs, viewerId: ViewerId) {
  const answers = inputs.titles.flatMap((title) => {
    const own = answer(title, viewerId);
    return own ? [{ titleId: title.titleId, opinion: own.opinion }] : [];
  });
  const held = answers.filter(({ titleId }) => isHeldOut(titleId));
  const isHeld = new Set(held.map(({ titleId }) => titleId));
  const titles = inputs.titles.filter((title) => !isHeld.has(title.titleId));
  return { answered: answers.length, held, visible: { ...inputs, titles } };
}

type Held = ReturnType<typeof holdOut>['held'];

/** Every pair a ranker should order, the title that belongs above first. */
export function orderedPairs(held: Held) {
  const of = (...opinions: Held[number]['opinion'][]) =>
    held.filter(({ opinion }) => opinions.includes(opinion)).map(({ titleId }) => titleId);
  const cross = (above: string[], below: string[]) =>
    above.flatMap((first) => below.map((second) => [first, second] as const));
  return {
    liked: cross(of('favourite', 'liked', 'interested'), of('disliked', 'not_interested')),
    favourite: cross(of('favourite'), of('liked')),
  };
}

/**
 * The share of pairs in the right order. A title left unranked comes after every ranked one, and two of them count
 * half, as chance would. Undefined for too few pairs.
 */
export function pairOrder(pairs: readonly (readonly [string, string])[], positions: ReadonlyMap<string, number>) {
  if (pairs.length < MIN_PAIRS) return undefined;
  const position = (titleId: string) => positions.get(titleId) ?? Infinity;
  const right = pairs.reduce((sum, [above, below]) => {
    const [first, second] = [position(above), position(below)];
    return sum + (first < second ? 1 : first === second ? 0.5 : 0);
  }, 0);
  return right / pairs.length;
}
