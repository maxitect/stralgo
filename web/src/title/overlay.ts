import { useCallback, useEffect, useId, useRef, useState } from 'react';

/**
 * A title opened over a page, with an entry of its own in the history and the address of its page, so that the back
 * gesture closes it. The page under it stays as it is, with its list, its place and its words.
 */
export function useTitleOverlay() {
  const owner = useId();
  const [id, setId] = useState<string>();
  const opener = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const moved = ({ state }: PopStateEvent) => setId(state?.owner === owner ? (state.title as string) : undefined);
    addEventListener('popstate', moved);
    return () => removeEventListener('popstate', moved);
  }, [owner]);

  const open = useCallback(
    (title: string) => {
      opener.current = document.activeElement as HTMLElement | null;
      history.pushState({ owner, title }, '', `/title/${title}`);
      setId(title);
    },
    [owner],
  );
  // Closed at once, so that a second tap finds no button and leaves no second entry
  const close = useCallback(() => {
    setId(undefined);
    history.back();
  }, []);
  return { id, open, close, restoreFocus: () => opener.current?.focus() };
}

export type TitleOverlay = ReturnType<typeof useTitleOverlay>;
