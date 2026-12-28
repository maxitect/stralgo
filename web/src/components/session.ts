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

/** The address of a title or a category is the same for everybody, so its entry of the history says whom it is for. */
const isShared = (path: string) => /^\/(?:title|category)\//.test(path);
const carried = () => (history.state as { viewer?: unknown } | null)?.viewer;

function carry(viewer: string) {
  try {
    history.replaceState({ ...history.state, viewer }, '');
  } catch {
    // With no history to write in, a reload reads the kept viewer
  }
}

/** Whether a title's or a category's page was opened for somebody whom the caller does not answer for (any more). */
export function openedForAnother(session: Session, path: string): boolean {
  const slug = isShared(path) ? carried() : undefined;
  return typeof slug === 'string' && !session.viewers.some((one) => one.slug === slug);
}

/**
 * Whose pages these are: the address's viewer, else the one being answered for, else the caller's own. A page that is
 * shared stays with the one it was first shown for.
 */
export function currentViewer(session: Session, path: string): Viewer | undefined {
  const find = (slug: string | null | undefined) => session.viewers.find((one) => one.slug === slug);
  // The notification centre is the caller's alone
  if (path === '/notifications') return find(session.viewer);
  const named = find(/^\/(?:rate|tastes|verdicts|outside)\/([^/]+)/.exec(path)?.[1]);
  if (named) {
    if (named.slug === session.viewer) backToYours();
    else kept((storage) => storage.setItem(KEY, named.slug));
  }
  const shared = isShared(path);
  const held = shared ? carried() : undefined;
  if (typeof held === 'string') return find(held) ?? find(session.viewer);
  const viewer = named ?? find(kept((storage) => storage.getItem(KEY))) ?? find(session.viewer);
  if (shared && viewer) carry(viewer.slug);
  return viewer;
}

export const backToYours = () => kept((storage) => storage.removeItem(KEY));

/** Where switching to a viewer leads: the same page for them, or _Rate_ where the page has no other. */
export function switchTo(session: Session, slug: string, path: string): string {
  if (slug === session.viewer) backToYours();
  else kept((storage) => storage.setItem(KEY, slug));
  const own = /^\/(rate|tastes|verdicts|outside)(?:\/|$)/.exec(path)?.[1];
  if (own) return `/${own}/${slug}`;
  // The same address again, so what its entry says has to change with the viewer
  if (isShared(path)) carry(slug);
  return path === '/' || path === '/watch' || isShared(path) ? path : `/rate/${slug}`;
}
