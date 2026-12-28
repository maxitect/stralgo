import type { verdictCardSchema } from '@schema/verdicts';
import type { z } from 'zod';
import { Button } from '@/components/ui/button';
import { Card, DeckMain, Dock, Foot } from '../deck/layout';
import { Picture, preloadPicture } from '../deck/picture';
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
        <h2 id="question" className="text-lg font-bold">
          Would you watch this?
        </h2>
        <p className="text-sm text-muted-foreground">Your answer changes no row by itself.</p>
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
        <div role="group" aria-labelledby="question" className="grid grid-cols-3 gap-2">
          {Object.entries(ANSWERS).map(([value, text]) => (
            <Button key={value} variant="answer" data-answer={value} disabled={!card} {...tap(() => deck.answer(value))}>
              {text}
            </Button>
          ))}
        </div>
        <Foot
          start={
            <>
              <Button variant="quiet" disabled={!deck.canUndo()} {...tap(() => deck.undo())}>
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
            <Button variant="quiet" data-answer="unknown" disabled={!card} {...tap(() => deck.answer('unknown'))}>
              Don’t know it
            </Button>
          }
        />
      </Dock>
    </DeckMain>
  );
}
