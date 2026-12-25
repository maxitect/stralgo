/**
 * Saves one answer of the Rate or Tastes page, or with no `write` undoes it, tapped at `at` on the phone
 * (SPEC §8.3).
 */
export function answerSaver() {
  // When each answer was last taken back: a request that was still on its way must not bring it back. Kept only
  // until a restart, which outlasts any request
  const undone = new Map<string, number>();
  return async (
    key: string,
    at: number,
    write: ((at: Date) => Promise<unknown>) | null,
    remove: (at: Date) => Promise<unknown>,
  ) => {
    // A phone's clock running ahead must not outrank later answers
    const tapped = new Date(Math.min(at, Date.now()));
    if (!write) {
      undone.set(key, Math.max(tapped.getTime(), undone.get(key) ?? 0));
      await remove(tapped);
    } else if (tapped.getTime() > (undone.get(key) ?? 0)) {
      await write(tapped);
    }
  };
}

export type Save = ReturnType<typeof answerSaver>;
