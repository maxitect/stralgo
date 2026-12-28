import type { sessionSchema } from '@schema/session';
import type { z } from 'zod';

export type Session = z.infer<typeof sessionSchema>;
export type Viewer = Session['viewers'][number];

// The viewer the admin is answering for, until "Back to yours". A slug, and nothing about the session
const KEY = 'answering-for';

/** Without storage, or with it full, a page that names no viewer is the caller's own. */
function kept<T>(use: (storage: Storage) => T): T | undefined {
  try {
    return use(sessionStorage);
  } catch {
    return undefined;
  }
}

/** Whose pages these are: the address's viewer, else the one being answered for, else the caller's own. */
export function currentViewer(session: Session, path: string): Viewer | undefined {
  const find = (slug: string | null | undefined) => session.viewers.find((one) => one.slug === slug);
  // The notification centre is the caller's alone
  if (path === '/notifications') return find(session.viewer);
  const named = find(/^\/(?:rate|tastes|verdicts)\/([^/]+)/.exec(path)?.[1]);
  if (named) {
    if (named.slug === session.viewer) backToYours();
    else kept((storage) => storage.setItem(KEY, named.slug));
  }
  return named ?? find(kept((storage) => storage.getItem(KEY))) ?? find(session.viewer);
}

export const backToYours = () => kept((storage) => storage.removeItem(KEY));

/** Where switching to a viewer leads: the same page for them, or _Rate_ where the page has no other. */
export function switchTo(session: Session, slug: string, path: string): string {
  if (slug === session.viewer) backToYours();
  else kept((storage) => storage.setItem(KEY, slug));
  const own = /^\/(rate|tastes|verdicts)(?:\/|$)/.exec(path)?.[1];
  if (own) return `/${own}/${slug}`;
  return path === '/' || path === '/watch' || path.startsWith('/title/') ? path : `/rate/${slug}`;
}
