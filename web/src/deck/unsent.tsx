import { useEffect, useState } from 'react';
import { createOutbox, type Entry, isMine, type Kind, type Outbox } from './outbox';
import { type Me, whoIsSignedIn } from './me';
import { Status } from './status';

/** Whether the open page sends the queue itself: Home sends every one of its viewer, and a title's page the ratings. */
const sentByPage = (kind: string, slug: string, path: string, viewer: string | undefined) =>
  slug === viewer && (path === '/' || path.startsWith(`/${kind}/`) || (kind === 'rate' && path.startsWith('/title/')));

const KEY = /^(rate|tastes|verdicts):([^:]+):/;

/** The queues on this phone that hold an answer of the signed-in account, but for those the open page sends. */
export function waitingQueues(storage: Storage, me: Me, path: string, viewer: string | undefined) {
  const found = new Map<string, { kind: Kind; slug: string }>();
  for (const key of Object.keys(storage)) {
    const [, kind, of] = KEY.exec(key) ?? [];
    if (!kind || !of || sentByPage(kind, of, path, viewer)) continue;
    try {
      const entry = JSON.parse(storage.getItem(key)!) as Entry;
      if (!entry.by || !isMine(entry, me)) continue;
    } catch {
      continue;
    }
    found.set(`${kind}:${of}`, { kind: kind as Kind, slug: of });
  }
  return [...found.values()];
}

/**
 * Sends the answers that another page left waiting, such as one begun for somebody and left by switching back
 * (SPEC §8.3). It says only what cannot be saved.
 */
export function Unsent({ path, viewer }: { path: string; viewer: string | undefined }) {
  const [outboxes, setOutboxes] = useState<Outbox[]>([]);
  const [, setVersion] = useState(0);
  useEffect(() => {
    const me = whoIsSignedIn();
    let made: Outbox[] = [];
    try {
      made = waitingQueues(localStorage, me!, path, viewer).map((queue) =>
        createOutbox({
          ...queue,
          storage: () => localStorage,
          fetcher: (input, init) => fetch(input, init),
          onChange: () => setVersion((version) => version + 1),
        }),
      );
    } catch {
      // Without storage nothing waits
    }
    const send = () => made.forEach((outbox) => void outbox.pump());
    setOutboxes(made);
    send();
    addEventListener('online', send);
    return () => {
      removeEventListener('online', send);
      made.forEach((outbox) => outbox.stop());
    };
  }, [path, viewer]);
  const refused = outboxes.filter(({ state }) => state.withdrawn || state.theirs.length);
  return refused.map((outbox, i) => (
    <div key={i} className="mx-auto w-full max-w-[30rem] px-4 pb-2">
      <Status outbox={outbox} />
    </div>
  ));
}
