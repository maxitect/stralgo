import type { pickedSchema } from '@schema/picked';
import { useEffect, useSyncExternalStore } from 'react';
import type { z } from 'zod';
import { getJson, postJson } from './api';

export type Picked = z.infer<typeof pickedSchema>;

// One read for every button on a page, so that all of them say the same
let picked: Picked | undefined;
let reading: Promise<void> | undefined;
const listeners = new Set<() => void>();

const read = () =>
  (reading ??= getJson<Picked>('/api/picked')
    .then(
      (found) => {
        picked = found;
        for (const tell of listeners) tell();
      },
      // The buttons stay as they were, and the next that is shown reads again
      () => {},
    )
    .finally(() => (reading = undefined)));

const subscribe = (tell: () => void) => {
  listeners.add(tell);
  return () => void listeners.delete(tell);
};

/** The household's own row, or nothing while it is being read. */
export function usePicked() {
  const data = useSyncExternalStore(subscribe, () => picked);
  useEffect(() => void read(), []);
  return data;
}

/** Puts a title in the row or takes it out. Gives what to say where that failed. */
export async function setPicked(title: string, on: boolean): Promise<string | undefined> {
  const sent = await postJson('/api/picked', { title, on });
  if (!sent.ok) return sent.error;
  await readPicked();
  return undefined;
}

/** Reads the row again after something else changed it. */
export async function readPicked(): Promise<void> {
  // A read that began before the change says nothing of it
  await reading;
  await read();
}
