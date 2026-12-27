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
 * runs it. `all` hides nothing and scores every quarter, for a test that seals its own answers (T076).
 */
export type Phase = 'open' | 'sealed' | 'reserve' | 'all';

export const answersHidden = (phase: Phase) => (titleId: string) => {
  if (phase === 'all') return false;
  // The other half of the reserved half's quarter would be scored with it
  if (phase === 'reserve') return foldOf(titleId) === SEALED_FOLD || eighthOf(titleId) === 3;
  return isReserved(titleId) || (phase === 'open' && foldOf(titleId) === SEALED_FOLD);
};

export const scoredFolds = (phase: Phase): readonly number[] =>
  phase === 'all' ? [0, 1, 2, 3] : phase === 'open' ? OPEN_FOLDS : [phase === 'sealed' ? SEALED_FOLD : 3];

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

/** The history without the answers that match, each viewer's on their own. A title known only by them goes too. */
export function sealAnswers(inputs: ProfileInputs, sealed: (titleId: string, viewerId: number) => boolean): ProfileInputs {
  return {
    ...inputs,
    titles: inputs.titles.flatMap((title) => {
      const opinions = (title.opinions ?? []).filter((one) => !sealed(title.titleId, one.viewerId));
      if (opinions.length === (title.opinions?.length ?? 0)) return [title];
      return title.item || title.seen.length || opinions.length ? [{ ...title, opinions }] : [];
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
 * it, so that no window sees anything later than its own cutoff. `behind` finished titles at least are left behind.
 */
export function windows(
  inputs: ProfileInputs,
  viewer: Parameters<typeof splitHistory>[1],
  { size, behind, most }: { size: number; behind: number; most: number } = { size: HIDDEN_COUNT, behind: HIDDEN_COUNT, most: WINDOWS },
) {
  const found: NonNullable<ReturnType<typeof splitHistory>['split']>[] = [];
  let visible = inputs;
  while (found.length < most) {
    const { split } = splitHistory(visible, viewer, size);
    if (!split || splitHistory(split.visible, viewer).finished < behind) break;
    found.push(split);
    visible = split.visible;
  }
  return found;
}
