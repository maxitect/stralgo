import { createContext } from 'react';

/** Whose answers a title opened from this page shows and takes, if anyone's. */
export const TitleViewer = createContext<{ slug?: string; /** The name, where the caller answers for somebody else. */ answeringFor?: string; /** They have an account, so what is not for them is theirs to say. */ account?: true }>({});
