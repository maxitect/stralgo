import { useEffect, useState, useSyncExternalStore } from 'react';
import { createDeck, type DeckCard } from './deck';
import type { Kind } from './outbox';

const STALE_MS = 5 * 60 * 1000;

type Options<Card> = { kind: Kind; slug: string; lists: readonly string[]; prepare: (card: Card) => void };

/** The deck of one page, which keeps sending while the page is open. */
export function useDeck<Card extends DeckCard>(options: Options<Card>) {
  const [deck] = useState(() =>
    createDeck<Card>({ ...options, storage: () => localStorage, fetcher: (input, init) => fetch(input, init) }),
  );
  useSyncExternalStore(deck.subscribe, deck.version);

  useEffect(() => {
    let hiddenAt: number | undefined;
    const visibility = () => {
      if (document.visibilityState === 'hidden') hiddenAt = Date.now();
      else {
        void deck.outbox.pump();
        if (hiddenAt && Date.now() - hiddenAt > STALE_MS) deck.refresh();
      }
    };
    const online = () => void deck.outbox.pump();
    // The phone keeps the answers, so nothing is lost by leaving to sign in, unless it could not store them
    const unload = (event: BeforeUnloadEvent) => {
      const { entries, state } = deck.outbox;
      if (entries.length && (!state.shutOut || state.unstored)) event.preventDefault();
    };
    document.addEventListener('visibilitychange', visibility);
    addEventListener('online', online);
    addEventListener('beforeunload', unload);
    deck.start();
    return () => {
      document.removeEventListener('visibilitychange', visibility);
      removeEventListener('online', online);
      removeEventListener('beforeunload', unload);
      deck.stop();
    };
  }, [deck]);

  return deck;
}
