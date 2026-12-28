import type { Deck, DeckCard } from './deck';

/** Waits until no answer about a title is still to be sent, so that what the server says of it counts them all. */
export const saved = <Card extends DeckCard>(deck: Deck<Card>, id: string) =>
  new Promise<void>((done) => {
    const sent = () => !deck.outbox.entries.some(({ title }) => title === id);
    if (sent()) return done();
    const stop = deck.subscribe(() => {
      if (!sent()) return;
      stop();
      done();
    });
  });
