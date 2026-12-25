import { useEffect, useState, useSyncExternalStore } from 'react';
import { createOutbox, type Kind } from './outbox';
import { Status } from './status';

function createWaiting(kind: Kind, slug: string) {
  let version = 0;
  const listeners = new Set<() => void>();
  const outbox = createOutbox({
    kind,
    slug,
    storage: () => localStorage,
    fetcher: (input, init) => fetch(input, init),
    onChange: () => {
      version += 1;
      for (const listener of listeners) listener();
    },
  });
  return {
    outbox,
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    version: () => version,
  };
}

function Sender({ kind, slug }: { kind: Kind; slug: string }) {
  const [waiting] = useState(() => createWaiting(kind, slug));
  useSyncExternalStore(waiting.subscribe, waiting.version);
  useEffect(() => {
    const send = () => void waiting.outbox.pump();
    addEventListener('online', send);
    send();
    return () => {
      removeEventListener('online', send);
      waiting.outbox.stop();
    };
  }, [waiting]);
  return <Status outbox={waiting.outbox} />;
}

/** Sends what the viewer's Rate, Tastes and verdict pages left on this phone, for a page that asks nothing. */
export const Waiting = ({ slug }: { slug: string }) => (
  <>
    <Sender key={`rate:${slug}`} kind="rate" slug={slug} />
    <Sender key={`tastes:${slug}`} kind="tastes" slug={slug} />
    <Sender key={`verdicts:${slug}`} kind="verdicts" slug={slug} />
  </>
);
