import { createContext } from 'react';

/** What a page's frame is: a title opened over a page is not a second main landmark. */
export const MainTag = createContext<'main' | 'div'>('main');
