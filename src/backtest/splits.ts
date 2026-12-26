import { createHash } from 'node:crypto';
import type { ProfileInputs } from '../engine/profile.js';
import { foldOf } from './opinion-order.js';
import type { Data } from './run.js';
import { HIDDEN_COUNT, splitHistory } from './split.js';

// SPEC §9.2, the full test
export const OPEN_FOLDS = [0, 2, 3] as const;
export const SEALED_FOLD = 1;
const WINDOWS = 4;

/** Half of a quarter: `eighthOf(id) % 4` is `foldOf(id)`. */
export const eighthOf = (titleId: string) => createHash('sha256').update(titleId).digest().readUInt32BE(0) % 8;

/** The half of quarter 3 that the full test never reads, kept for the embeddings (T071). */
export const isReserved = (titleId: string) => eighthOf(titleId) === 7;

/**
 * `open` reads neither the sealed quarter's answers nor the reserved ones. `sealed`, for the one final run, adds the
 * sealed quarter's. `reserve` is T071's own final run: it scores the reserved half alone, and the full test never
 * runs it.
 */
export type Phase = 'open' | 'sealed' | 'reserve';

export const answersHidden = (phase: Phase) => (titleId: string) => {
  // The other half of the reserved half's quarter would be scored with it
  if (phase === 'reserve') return foldOf(titleId) === SEALED_FOLD || eighthOf(titleId) === 3;
  return isReserved(titleId) || (phase === 'open' && foldOf(titleId) === SEALED_FOLD);
};

export const scoredFolds = (phase: Phase): readonly number[] =>
  phase === 'open' ? OPEN_FOLDS : [phase === 'sealed' ? SEALED_FOLD : 3];

/** The history without any viewer's answer on the titles that match. A title known only by its answers goes too. */
export function stripAnswers(inputs: ProfileInputs, matches: (titleId: string) => boolean): ProfileInputs {
  return {
    ...inputs,
    titles: inputs.titles.flatMap((title) => {
      if (!matches(title.titleId) || !title.opinions?.length) return [title];
      return title.item || title.seen.length ? [{ ...title, opinions: [] }] : [];
    }),
  };
}

export const phaseData = <T extends Data>(data: T, phase: Phase): T => ({
  ...data,
  inputs: stripAnswers(data.inputs, answersHidden(phase)),
});

/** Other vectors through the whole engine: taste, clusters and diversity all read them from here (T071). */
export function withVectors<T extends Data>(data: T, vectors: ReadonlyMap<string, Float32Array>): T {
  const titles = data.inputs.titles.map((title) => {
    const vector = vectors.get(title.titleId);
    return { ...title, vector: vector && Array.from(vector) };
  });
  return { ...data, vectors, inputs: { ...data.inputs, titles } };
}

/**
 * The viewer's windows of recent watches, the latest first. Each is split from what was visible before the one after
 * it, so that no window sees anything later than its own cutoff.
 */
export function windows(inputs: ProfileInputs, viewer: Parameters<typeof splitHistory>[1]) {
  const found: NonNullable<ReturnType<typeof splitHistory>['split']>[] = [];
  let visible = inputs;
  while (found.length < WINDOWS) {
    const { split } = splitHistory(visible, viewer);
    // As many finished titles as a window hides are left behind it
    if (!split || splitHistory(split.visible, viewer).finished < HIDDEN_COUNT) break;
    found.push(split);
    visible = split.visible;
  }
  return found;
}
