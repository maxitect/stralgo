import { useCallback, useContext, useEffect, useId, useRef, useState } from 'react';
import { tabToCarry } from '@/lib/tabs';
import { TitleViewer } from './viewer';

// Those whose list is on the page, so that they can show a title
const shown = new Set<unknown>();

/**
 * Loads the page that the address names, where going back or forward leads to one that is not on the screen: from a
 * title's page that was reloaded to the list it was opened from, or to a title whose list was closed.
 */
export function followAddress() {
  const loaded = location.pathname;
  addEventListener('popstate', ({ state }) => {
    if (location.pathname !== loaded && !shown.has(state?.owner)) location.reload();
  });
}

/** Says that the list of an overlay is on the page. */
export function useListed(owner: string) {
  useEffect(() => {
    shown.add(owner);
    return () => void shown.delete(owner);
  }, [owner]);
}

/**
 * A title opened over a page, with an entry of its own in the history and the address of its page, so that the back
 * gesture closes it. The page under it stays as it is, with its list, its place and its words.
 */
export function useTitleOverlay() {
  const owner = useId();
  const { slug } = useContext(TitleViewer);
  const [id, setId] = useState<string>();
  const opener = useRef<HTMLElement | null>(null);

  useEffect(() => {
    const moved = ({ state }: PopStateEvent) => {
      if (state?.owner !== owner) return setId(undefined);
      // Opened for somebody else than these pages are now of: it is loaded as their title's page
      if (state.viewer !== slug) return location.reload();
      setId(state.title as string);
    };
    addEventListener('popstate', moved);
    return () => removeEventListener('popstate', moved);
  }, [owner, slug]);

  const open = useCallback(
    /** `row`: the row of the home board it was opened from, which its page explains. */
    (title: string, row?: string) => {
      opener.current = document.activeElement as HTMLElement | null;
      // The tab, the row and the viewer are for the title's page, should this entry be loaded as one
      history.pushState({ owner, title, viewer: slug, row, tab: tabToCarry(location.pathname, history.state) }, '', `/title/${title}`);
      setId(title);
    },
    [owner, slug],
  );
  // Closed at once, so that a second tap finds no button and leaves no second entry
  const close = useCallback(() => {
    setId(undefined);
    history.back();
  }, []);
  return { owner, id, open, close, restoreFocus: () => opener.current?.focus() };
}

export type TitleOverlay = ReturnType<typeof useTitleOverlay>;
