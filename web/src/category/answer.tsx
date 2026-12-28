import type { subjectCardSchema } from '@schema/title-search';
import { useEffect, useState, useSyncExternalStore } from 'react';
import type { z } from 'zod';
import { Button } from '@/components/ui/button';
import { getJson } from '@/lib/api';
import { Status } from '../deck/status';
import type { Deck, Listed } from '../deck/deck';
import { TASTE_ANSWERS } from '../deck/taste-answers';
import { preloadTastes } from '../deck/taste-pictures';
import { makeDeck, runDeck } from '../deck/use-deck';

type Card = z.infer<typeof subjectCardSchema>;

// Kept for as long as the page is open, so that an answer goes on being sent
const decks = new Map<string, Deck<Card>>();

function ownDeck(slug: string) {
  const kept = decks.get(slug);
  if (kept) return kept;
  const deck = makeDeck<Card>({ kind: 'tastes', slug, lists: [], prepare: preloadTastes });
  decks.set(slug, deck);
  runDeck(deck);
  return deck;
}

/** The viewer's own answer about one person or category, to give or change there (SPEC §8.3). */
export function SubjectAnswer({ slug, subject }: { slug: string; subject: string }) {
  const deck = ownDeck(slug);
  useSyncExternalStore(deck.subscribe, deck.version);
  const [card, setCard] = useState<Listed<Card> | 'loading' | 'failed'>('loading');
  const { withdrawn, theirs } = deck.outbox.state;
  // The answers given here, each over the one before, and how many had been refused when the first was
  const [given, setGiven] = useState<{ before: (string | undefined)[]; refused: number }>({ before: [], refused: withdrawn });
  // Their own answer stands, which the card has to show again
  const own = theirs.filter(({ id }) => id === subject).length;
  useEffect(() => {
    let gone = false;
    getJson<Card>(`/api/search/${slug}/card?${new URLSearchParams({ subject })}`).then(
      (found) => !gone && setCard({ ...found, current: found.answer }),
      () => !gone && setCard('failed'),
    );
    return () => void (gone = true);
  }, [slug, subject, own]);
  if (card === 'loading') return <p className="text-muted-foreground">Loading…</p>;
  if (card === 'failed') return <p role="alert">Can’t load your answer. Reload the page to try again.</p>;
  // Once the leave is taken back none is saved, so the last ones given are those refused: what stood before them stands.
  // Those refused may be of other categories too
  const refused = Math.min(withdrawn - given.refused, given.before.length);
  const current = refused ? given.before.at(-refused) : card.current;
  const answer = (value: string | undefined) => {
    setGiven(withdrawn > given.refused ? { before: [current], refused: withdrawn } : { ...given, before: [...given.before, current] });
    if (value) deck.set({ ...card, current }, value);
    else deck.takeBack(card);
    setCard({ ...card, current: value });
  };
  return (
    <div className="flex flex-col gap-2">
      {/* Where they have answered it themselves, what is given for them is not saved */}
      <Status outbox={deck.outbox} />
      <div role="group" aria-label="Your answer" className="grid grid-cols-6 gap-2">
        {TASTE_ANSWERS.map(({ value, label, hint }) => (
          <Button
            key={value}
            variant="answer"
            aria-pressed={current === value}
            className={hint ? 'col-span-3' : 'col-span-2 text-[0.95rem]'}
            onClick={() => answer(value)}
          >
            {label}
            {hint && <span className="text-xs font-medium">{hint}</span>}
          </Button>
        ))}
      </div>
      <div className="flex min-h-11 items-center justify-between gap-3 text-sm text-muted-foreground">
        <span>{card.givenBy ? `Answered by ${card.givenBy}` : ''}</span>
        <Button variant="quiet" disabled={!current} onClick={() => answer(undefined)}>
          Take back
        </Button>
      </div>
    </div>
  );
}
