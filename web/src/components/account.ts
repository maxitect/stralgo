import type { nextSchema } from '@schema/accounts';
import { useState, useSyncExternalStore } from 'react';
import type { z } from 'zod';
import { postJson } from '@/lib/api';
import { backToYours, type Session } from './session';

/** Signs out, on this device or on all. Returns what to say when it could not. */
export async function signOut(path: 'sign-out' | 'sign-out-everywhere'): Promise<string | undefined> {
  const sent = await postJson<z.infer<typeof nextSchema>>(`/api/${path}`);
  if (!sent.ok) return `You may still be signed in. ${sent.error}`;
  backToYours();
  location.assign(sent.data.next);
}

/** The viewers that can be switched between, or none where there is nobody to switch to. */
export const switchable = (session: Session) =>
  session.viewers.some(({ slug }) => slug !== session.viewer) ? session.viewers : [];

const list = new Intl.ListFormat('en-GB');

/** What to do about the viewers that the admin cannot switch to yet, or nothing where there are none. */
export function notYet(names: readonly string[]): string | undefined {
  if (!names.length) return undefined;
  const who = names.length === 1 ? `${names[0]} has` : 'Each has';
  return `You can’t answer for ${list.format(names)} yet. ${who} to tap their own name at the top and turn on “Let the admin answer for me”.`;
}

/** Where the caller's own dossier is. */
export const dossierHref = (session: Session) => (session.viewer ? `/dossier#viewer-${session.viewer}` : '/dossier');

// The menu and More show one switch, so they hold one value
let allowed: boolean | undefined;
const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => void listeners.delete(listener);
};

/** _Let the admin answer for me_, or nothing where the caller has no such switch. */
export function useLetAdmin(session: Session) {
  const on = useSyncExternalStore(subscribe, () => allowed ?? session.letsAdmin);
  const [error, setError] = useState<string>();
  if (on === undefined) return undefined;
  const set = async (allow: boolean) => {
    const sent = await postJson('/api/let-admin', { allow });
    setError(sent.ok ? undefined : `Not changed. ${sent.error}`);
    if (!sent.ok) return;
    allowed = allow;
    for (const listener of listeners) listener();
  };
  return { on, set, error };
}
