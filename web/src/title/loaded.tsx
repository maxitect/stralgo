import { useEffect, useState, useSyncExternalStore } from 'react';
import { Loading } from '@/components/load';
import { Page } from '@/components/shell';
import type { Deck, Listed } from '../deck/deck';
import { preloadPicture } from '../deck/picture';
import { type RateCard, UNSEEN } from '../deck/rate-answers';
import { makeDeck, runDeck } from '../deck/use-deck';
import { AskWho } from '../who/ask-who';
import { TitleView } from './view';

type Props = {
  id: string;
  slug: string;
  deck: Deck<RateCard>;
  onAnswered?: (value: string | undefined) => void;
};

/** A title's card read from the server by its id, its answers going through `deck`. */
export function LoadedTitle({ id, slug, deck, onAnswered }: Props) {
  const [card, setCard] = useState<Listed<RateCard> | 'failed'>();
  const [asking, setAsking] = useState<RateCard>();
  const [tries, setTries] = useState(0);
  // Their own answer stands, which the card has to show again
  const refused = deck.outbox.state.theirs.filter((one) => one.id === id).length;
  useEffect(() => {
    let gone = false;
    setCard(undefined);
    deck.one(id).then(
      (found) => {
        if (gone) return;
        preloadPicture(found);
        setCard(found);
      },
      () => !gone && setCard('failed'),
    );
    return () => void (gone = true);
  }, [deck, id, tries, refused]);

  if (!card || card === 'failed') {
    return (
      <Page>
        {card === 'failed' && <h1>No title to show</h1>}
        <Loading failed={card === 'failed'} retry={() => setTries(tries + 1)} />
      </Page>
    );
  }
  const answer = (value: string | undefined) => {
    if (value) deck.set(card, value);
    else deck.takeBack(card);
    setCard({ ...card, current: value });
    onAnswered?.(value);
    // "Not seen" is also an answer to "did you watch this?", and where nobody has said who did, it asks
    if (value && value in UNSEEN && card.watchedBy?.length === 0) setAsking(card);
  };
  const asked = () => {
    setAsking(undefined);
    // Somebody may be named now, which the card has to say. The answer just given may still be on its way
    deck.one(id).then(
      (found) => setCard((last) => (last && last !== 'failed' && last.id === found.id ? { ...found, current: last.current } : last)),
      () => {},
    );
  };
  return (
    <>
      <TitleView slug={slug} card={card} deck={deck} answer={answer} read={setCard} />
      {asking && <AskWho key={asking.id} slug={slug} card={asking} deck={deck} close={asked} />}
    </>
  );
}

// Kept for as long as the page is open, so that an answer goes on being sent once its card is closed
const decks = new Map<string, Deck<RateCard>>();

/** For answers given away from _Rate_. */
export function ownDeck(slug: string) {
  const kept = decks.get(slug);
  if (kept) return kept;
  // No list of questions: it sends answers about titles opened one at a time
  const deck = makeDeck<RateCard>({ kind: 'rate', slug, lists: [], prepare: preloadPicture });
  decks.set(slug, deck);
  runDeck(deck);
  return deck;
}

/** For a page that has no deck of its own. */
export function OwnTitle({ id, slug, onAnswered }: Pick<Props, 'id' | 'slug' | 'onAnswered'>) {
  const deck = ownDeck(slug);
  useSyncExternalStore(deck.subscribe, deck.version);
  return <LoadedTitle id={id} slug={slug} deck={deck} onAnswered={onAnswered} />;
}
