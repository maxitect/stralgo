import type { sessionSchema } from '@schema/session';
import type { z } from 'zod';

export type Session = z.infer<typeof sessionSchema>;
export type Viewer = Session['viewers'][number];

// The viewer the admin is answering for, until "Back to yours". A slug, and nothing about the session
const KEY = 'answering-for';

/** Whose pages these are: the address's viewer, else the one being answered for, else the caller's own. */
export function currentViewer(session: Session, path: string): Viewer | undefined {
  const find = (slug: string | null | undefined) => session.viewers.find((one) => one.slug === slug);
  const named = find(/^\/(?:rate|tastes)\/([^/]+)/.exec(path)?.[1]);
  if (named) {
    if (named.slug === session.viewer) sessionStorage.removeItem(KEY);
    else sessionStorage.setItem(KEY, named.slug);
  }
  return named ?? find(sessionStorage.getItem(KEY)) ?? find(session.viewer);
}

export const backToYours = () => sessionStorage.removeItem(KEY);
