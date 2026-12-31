import type { verdictCardSchema } from '@schema/verdicts';
import { useEffect, useRef, useState } from 'react';
import type { z } from 'zod';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { Card, DeckMain, Dock, Foot } from '../deck/layout';
import { Picture, preloadPicture } from '../deck/picture';
import { ON_SCALE, SCALE, SEEN } from '../deck/seen';
import { useDeck } from '../deck/use-deck';
import { useShown } from '../deck/use-shown';
import { FactLines } from '../title/fact-lines';
import { ImdbName } from '../title/imdb-name';

type VerdictCard = z.infer<typeof verdictCardSchema>;

const LISTS = ['today'];
const ANSWERS = { yes: 'Yes', maybe: 'Maybe', no: 'No' };

const facts = (card: VerdictCard) =>
  [card.type === 'series' ? 'Series' : 'Film', card.year, card.genres.slice(0, 3).join(', ')].filter(Boolean).join(' · ');

const WAITING = {
  end: ['You have judged all of today’s titles.', 'New ones come with the next rows.'],
  offline: ['Can’t reach the server', 'Trying again.'],
  loading: ['Loading…', ' '],
} as const;

export default function VerdictsPage({ slug, theirs }: { slug: string; theirs?: boolean }) {
  const deck = useDeck<VerdictCard>({
    kind: 'verdicts',
    slug,
    lists: LISTS,
    prepare: preloadPicture,
  });
  const card = deck.card();
  const { heading, tap } = useShown(card?.id);
  // The card whose levels stand in the place of the answers
  const [levelsFor, setLevelsFor] = useState<string>();
  const rating = !!card && levelsFor === card.id;
  const question = useRef<HTMLHeadingElement>(null);
  const turned = useRef(rating);
  // The button that was tapped is hidden now, so the keyboard would be left nowhere
  useEffect(() => {
    if (turned.current !== rating) question.current?.focus();
    turned.current = rating;
  }, [rating]);
  const answer = (verdict: string, level?: string) => {
    setLevelsFor(undefined);
    deck.answer(verdict, level);
  };
  const count = deck.count();
  const [title, message] = card ? [card.name, ''] : WAITING[deck.waiting()];
  const about = card ? (
    <>
      {facts(card)}
      {count !== undefined && ` · ${count} answered`}
      <FactLines facts={card.facts} />
      {card.reason && <span className="mt-1 line-clamp-3 text-foreground min-[900px]:line-clamp-5">{card.reason}</span>}
    </>
  ) : (
    message
  );

  return (
    <DeckMain className="min-[900px]:[--about:14rem]">
      <div className="min-[900px]:relative min-[900px]:z-10 min-[900px]:col-start-2 min-[900px]:row-start-3 min-[900px]:has-[~[data-empty]]:col-start-1 min-[900px]:has-[~[data-empty]]:text-center">
        <h2 ref={question} tabIndex={-1} id="question" className="text-lg font-bold">
          {rating ? 'How was it?' : 'Would you watch this?'}
        </h2>
        <p className="text-sm text-muted-foreground">
          {rating ? 'Once rated, it leaves the rows.' : 'Your answer changes no row by itself.'}
        </p>
      </div>
      <Card
        outbox={deck.outbox}
        empty={!card}
        heading={heading}
        title={card ? <ImdbName key={card.id} id={card.id.slice(card.id.indexOf(':') + 1)} name={title} className="line-clamp-2" /> : title}
        about={about}
        posters={card && <Picture key={card.id} card={card} />}
      />
      <Dock>
        {/* One on the other, so that both take the room of the taller and nothing moves between them. A button that
            transitions its visibility would show both for a moment */}
        <div className="grid **:transition-colors">
          <div className={cn('col-start-1 row-start-1 flex flex-col gap-1.5', rating && 'invisible')}>
            <div role="group" aria-labelledby="question" className="grid grid-cols-3 gap-2">
              {Object.entries(ANSWERS).map(([value, text]) => (
                <Button key={value} variant="answer" data-answer={value} disabled={!card} {...tap(() => answer(value))}>
                  {text}
                </Button>
              ))}
            </div>
            <Button variant="answer" disabled={!card} {...tap(() => setLevelsFor(card?.id))}>
              I’ve seen it
            </Button>
          </div>
          <div className={cn('col-start-1 row-start-1 flex flex-col gap-1.5', !rating && 'invisible')}>
            <div role="group" aria-labelledby="question" className={cn(SCALE, 'flex-1')}>
              {Object.entries(SEEN).map(([level, text]) => (
                <Button
                  key={level}
                  variant="answer"
                  data-answer={level}
                  className={cn('h-full', ON_SCALE)}
                  {...tap(() => answer('seen', level))}
                >
                  {text}
                </Button>
              ))}
            </div>
            <Button variant="quiet" {...tap(() => setLevelsFor(undefined))}>
              Back
            </Button>
          </div>
        </div>
        <Foot
          start={
            <>
              <Button
                variant="quiet"
                disabled={!deck.canUndo()}
                {...tap(() => {
                  setLevelsFor(undefined);
                  deck.undo();
                })}
              >
                Undo
              </Button>
              {/* "Not for me" is for one's own rows, and theirs to say */}
              {theirs ? null : card ? (
                <Button variant="quiet" asChild>
                  <a href={`/dismiss?${new URLSearchParams({ q: card.name })}`}>Not for me</a>
                </Button>
              ) : (
                <Button variant="quiet" disabled>
                  Not for me
                </Button>
              )}
            </>
          }
          end={
            <Button variant="quiet" data-answer="unknown" disabled={!card || rating} {...tap(() => answer('unknown'))}>
              Don’t know it
            </Button>
          }
        />
      </Dock>
    </DeckMain>
  );
}
