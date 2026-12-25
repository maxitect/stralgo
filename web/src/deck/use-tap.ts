import { type MouseEvent, type PointerEvent, type RefObject, useState } from 'react';

// A second tap sooner than this was not meant: nobody has read the next card yet
const MIN_GAP_MS = 350;

/** Whether a tap was meant for the card on screen: the one that was there when the finger went down. */
export function createTapGuard(shown: () => string | undefined) {
  let lastTap = -Infinity;
  // Kept until the next finger: with two on one button, the second click must not pass unchecked
  const down = new WeakMap<object, string | undefined>();
  return {
    down: (button: object) => void down.set(button, shown()),
    allow(button: object, { detail, timeStamp }: { detail: number; timeStamp: number }) {
      // `detail` is 0 for a key press, which has no finger
      if (detail && down.has(button) && down.get(button) !== shown()) return false;
      if (timeStamp - lastTap < MIN_GAP_MS) return false;
      lastTap = timeStamp;
      return true;
    },
  };
}

/** The handlers of a button that answers about the card whose id `shown` holds. */
export function useTap(shown: RefObject<string | undefined>) {
  const [guard] = useState(() => createTapGuard(() => shown.current));
  return (act: () => void) => ({
    onPointerDown: (event: PointerEvent) => guard.down(event.currentTarget),
    onClick: (event: MouseEvent) => {
      if (guard.allow(event.currentTarget, event.nativeEvent)) act();
    },
  });
}
