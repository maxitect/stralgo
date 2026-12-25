import { useLayoutEffect, useRef } from 'react';
import { useTap } from './use-tap';

/** For the card on screen: the handlers of the buttons that answer it, and focus that is never left nowhere. */
export function useShown(id: string | undefined) {
  const shown = useRef(id);
  const heading = useRef<HTMLHeadingElement>(null);
  const answered = useRef(false);
  const tap = useTap(shown);
  useLayoutEffect(() => {
    shown.current = id;
    // A button that went with the card it answered takes the keyboard's place with it
    if (answered.current && document.activeElement === document.body) heading.current?.focus();
    answered.current = false;
  }, [id]);
  return {
    heading,
    tap: (act: () => void) =>
      tap(() => {
        answered.current = true;
        act();
      }),
  };
}
