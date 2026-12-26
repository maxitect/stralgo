import type { tasteCardSchema, tasteLists } from '@schema/tastes';
import { type FormEvent, useState } from 'react';
import type { z } from 'zod';
import { Poster } from '@/components/poster';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Answers, CardList, DeckSheet } from '../deck/answers-sheet';
import type { Deck, Listed } from '../deck/deck';
import { Card, DeckMain, Dock, Lists } from '../deck/layout';
import { preload } from '../deck/preload';
import { useDeck } from '../deck/use-deck';
import { useShown } from '../deck/use-shown';

type TasteCard = z.infer<typeof tasteCardSchema>;

const LISTS = ['concepts', 'people', 'studios'] satisfies (typeof tasteLists)[number][];
const TABS = { concepts: 'Genres and concepts', people: 'People', studios: 'Universes and studios' };

// An answer reaches the titles known to be theirs, so the line under the buttons promises no more
const NEVER = {
  concepts: 'a genre',
  people: 'their films and series',
  studios: 'what is known to be theirs',
};

const ANSWERS = [
  { value: 'love', label: 'Love it' },
  { value: 'fine', label: 'Fine' },
  { value: 'less', label: 'Less of this', hint: 'rarely, surprise me' },
  { value: 'never', label: 'Never', hint: 'keep it out' },
];
const LABELS = { love: 'Love it', fine: 'Fine', less: 'Less of this', never: 'Never', skip: 'Don’t know' };

const describe = (card: TasteCard) => ({ about: [card.meta, card.titles.join(', ')].filter(Boolean).join(' · ') });

const WAITING = {
  end: ['Nothing left to ask about.', 'Your answers are in the list, where any of them can be changed.'],
  offline: ['Can’t reach the server', 'Trying again.'],
  loading: ['Loading…', ' '],
} as const;

// Universes, studios and channels are filled in over several days, so an empty tab is not the last word
const NONE_YET = ['Nothing to ask about for now.', 'More appear as the catalogue fills in. Your answers are in the list.'] as const;

/** The search for a person who was not asked about. */
function FindPerson({ deck }: { deck: Deck<TasteCard> }) {
  const [open, setOpen] = useState(false);
  const [cards, setCards] = useState<Listed<TasteCard>[] | 'loading' | 'failed'>();
  const search = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const query = String(new FormData(event.currentTarget).get('q') ?? '').trim();
    if (!query) return;
    setCards('loading');
    deck.listed(`search?q=${encodeURIComponent(query)}`, 'answer').then(setCards, () => setCards('failed'));
  };
  return (
    <DeckSheet
      trigger={
        <Button variant="quiet" disabled={!deck.ready()}>
          Find a person
        </Button>
      }
      open={open}
      onOpenChange={setOpen}
      title="Find a person"
      description="Actor, director or creator."
    >
      <form onSubmit={search} className="flex gap-2">
        <Input type="search" name="q" maxLength={100} aria-label="Name of an actor, director or creator" />
        <Button type="submit" className="shrink-0">
          Search
        </Button>
      </form>
      {cards && (
        <CardList
          deck={deck}
          cards={cards}
          onChange={setCards}
          labels={LABELS}
          describe={describe}
          empty="No one by that name. Only the people of titles in the catalogue are listed."
        />
      )}
    </DeckSheet>
  );
}

export default function TastesPage({ slug }: { slug: string }) {
  const deck = useDeck<TasteCard>({ kind: 'tastes', slug, lists: LISTS, prepare: (card) => preload(card, card.posters) });
  const card = deck.card();
  const { heading, tap } = useShown(card?.id);
  const count = deck.count();
  const waiting = card ? undefined : deck.waiting();
  const [title, about] = card
    ? [card.name, card.meta]
    : waiting === 'end' && deck.list() === 'studios'
      ? NONE_YET
      : WAITING[waiting!];
  const people = deck.list() === 'people';

  return (
    <DeckMain several>
      <Lists label="Ask about" lists={TABS} current={deck.list()} choose={deck.choose} />
      <Card
        outbox={deck.outbox}
        empty={!card}
        heading={heading}
        title={title}
        about={
          <>
            {about}
            {card && count !== undefined ? ` · ${count} answered` : ''}
            {card && card.titles.length > 0 && (
              <span className="block truncate min-[900px]:line-clamp-2 min-[900px]:whitespace-normal">
                {card.titles.join(', ')}
              </span>
            )}
          </>
        }
        posters={
          <div className="absolute inset-0 flex items-end justify-center gap-2.5 min-[900px]:items-center min-[900px]:justify-end">
            {card?.posters.map((source, index) => (
              <Poster
                key={source}
                src={source}
                name={card.titles[index] ?? ''}
                className="aspect-2/3 max-h-full w-[28%] object-cover min-[900px]:w-[calc((100%-1.25rem)/3)]"
              />
            ))}
          </div>
        }
      />
      <Dock>
        <div role="group" aria-label="Your answer" className="grid grid-cols-2 gap-2">
          {ANSWERS.map(({ value, label, hint }) => (
            <Button
              key={value}
              variant="answer"
              data-answer={value}
              disabled={!card}
              {...tap(() => deck.answer(value))}
            >
              {label}
              {hint && <span className="text-xs font-medium text-muted-foreground">{hint}</span>}
            </Button>
          ))}
        </div>
        <div className="flex items-center justify-between gap-2">
          <p className="text-sm text-muted-foreground">
            “Never” keeps {NEVER[deck.list() as keyof typeof NEVER]} out of your rows.
          </p>
          {people && <FindPerson deck={deck} />}
        </div>
        <div className="flex justify-between">
          <Button variant="quiet" disabled={!deck.canUndo()} {...tap(() => deck.undo())}>
            Undo
          </Button>
          <Answers deck={deck} field="answer" labels={LABELS} describe={describe} />
          <Button variant="quiet" data-answer="skip" disabled={!card} {...tap(() => deck.answer('skip'))}>
            Don’t know
          </Button>
        </div>
      </Dock>
    </DeckMain>
  );
}
