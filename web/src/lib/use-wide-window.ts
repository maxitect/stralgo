import { useSyncExternalStore } from 'react';

/** The width from which a page takes its desktop layout. The same 900px as in the classes. */
export const wideWindow = matchMedia('(min-width: 900px)');

const watch = (changed: () => void) => {
  wideWindow.addEventListener('change', changed);
  return () => wideWindow.removeEventListener('change', changed);
};

export const useWideWindow = () => useSyncExternalStore(watch, () => wideWindow.matches);
