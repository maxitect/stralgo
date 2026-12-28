import type { subjectCardSchema } from '@schema/title-search';
import { useState, useSyncExternalStore } from 'react';
import type { z } from 'zod';
import { Poster } from '@/components/poster';
import { Button } from '@/components/ui/button';
import { getJson } from '@/lib/api';
import { DeckSheet } from '../deck/answers-sheet';
import { CategoryTitles } from '../deck/category-titles';
import { Status } from '../deck/status';
import type { Deck, Listed } from '../deck/deck';
import { TASTE_ANSWERS } from '../deck/taste-answers';
import { preloadTastes } from '../deck/taste-pictures';
import { makeDeck, runDeck } from '../deck/use-deck';

type Card = z.infer<typeof subjectCardSchema>;

// Kept for as long as the page is open, so that an answer goes on being sent once its sheet is closed
const decks = new Map<string, Deck<Card>>();

function ownDeck(slug: string) {
  const kept = decks.get(slug);
  if (kept) return kept;
  const deck = makeDeck<Card>({ kind: 'tastes', slug, lists: [], prepare: preloadTastes });
  decks.set(slug, deck);
  runDeck(deck);
  return deck;
}

/** What `Tastes` knows of one person or category, with the answers to give there (SPEC §8.3). */
function Subject({ slug, subject }: { slug: string; subject: string }) {
  const deck = ownDeck(slug);
  useSyncExternalStore(deck.subscribe, deck.version);
  const [card, setCard] = useState<Listed<Card> | 'loading' | 'failed'>('loading');
  const [asked, setAsked] = useState(false);
  if (!asked) {
    setAsked(true);
    getJson<Card>(`/api/search/${slug}/card?${new URLSearchParams({ subject })}`).then(
      (found) => setCard({ ...found, current: found.answer }),
      () => setCard('failed'),
    );
  }
  if (card === 'loading') return <p className="text-muted-foreground">Loading…</p>;
  if (card === 'failed') return <p role="alert">Can’t load this. Close it and try again.</p>;
  const answer = (value: string | undefined) => {
    if (value) deck.set(card, value);
    else deck.takeBack(card);
    setCard({ ...card, current: value });
  };
  return (
    <div className="flex flex-col gap-3">
      {/* Where they have answered it themselves, what is given for them is not saved */}
      <Status outbox={deck.outbox} />
      <p className="text-sm text-muted-foreground">
        {[card.meta, ...card.titles.slice(0, 3), card.givenBy && `Answered by ${card.givenBy}`].filter(Boolean).join(' · ')}
      </p>
      <ul className="flex justify-center gap-2" aria-hidden="true">
        {(card.photo ? [card.photo] : card.posters.slice(0, 3)).map((src) => (
          <li key={src} className="w-24">
            <Poster src={src} name="" className="aspect-2/3 w-full object-cover" />
          </li>
        ))}
      </ul>
      <div role="group" aria-label="Your answer" className="grid grid-cols-6 gap-2">
        {TASTE_ANSWERS.map(({ value, label, hint }) => (
          <Button
            key={value}
            variant="answer"
            aria-pressed={card.current === value}
            className={hint ? 'col-span-3' : 'col-span-2 text-[0.95rem]'}
            onClick={() => answer(value)}
          >
            {label}
            {hint && <span className="text-xs font-medium">{hint}</span>}
          </Button>
        ))}
      </div>
      <div className="flex justify-between gap-3 text-sm text-muted-foreground">
        {card.current && (
          <Button variant="quiet" onClick={() => answer(undefined)}>
            Take back
          </Button>
        )}
        {card.correctable && <CategoryTitles slug={slug} card={card} onChange={(next) => setCard({ ...next, current: card.current })} />}
      </div>
    </div>
  );
}

/** The button on a group found by a person or a category, and the sheet it opens. */
export function SubjectButton({ slug, subject, name }: { slug: string; subject: string; name: string }) {
  const [open, setOpen] = useState(false);
  return (
    <DeckSheet
      trigger={
        <Button variant="outline" aria-label={`Answer: ${name}`} className="min-h-11 shrink-0">
          Answer
        </Button>
      }
      open={open}
      onOpenChange={setOpen}
      quiet
      title={name}
      description="Your rows follow a while after your last answer."
    >
      <Subject slug={slug} subject={subject} />
    </DeckSheet>
  );
}
