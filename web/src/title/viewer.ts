import { createContext } from 'react';

/** Whose answers a title opened from this page shows and takes: the slug, or none. */
export const TitleViewer = createContext<string | undefined>(undefined);
