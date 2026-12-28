import { useEffect, useState, useSyncExternalStore } from 'react';
import { createDeck, type Deck, type DeckCard } from './deck';
import type { Kind } from './outbox';

const STALE_MS = 5 * 60 * 1000;

type Options<Card> = { kind: Kind; slug: string; lists: readonly string[]; prepare: (card: Card) => void };

export const makeDeck = <Card extends DeckCard>(options: Options<Card>) =>
  createDeck<Card>({ ...options, storage: () => localStorage, fetcher: (input, init) => fetch(input, init) });

/** Has a deck load its cards and send its answers, until what this gives is called. */
export function runDeck<Card extends DeckCard>(deck: Deck<Card>) {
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
}

/** The deck of one page, which keeps sending while the page is open. */
export function useDeck<Card extends DeckCard>(options: Options<Card>) {
  const [deck] = useState(() => makeDeck(options));
  useSyncExternalStore(deck.subscribe, deck.version);
  useEffect(() => runDeck(deck), [deck]);
  return deck;
}
