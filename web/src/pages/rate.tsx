import type { rateCardSchema, rateLists } from '@schema/rate';
import type { z } from 'zod';
import { Notice } from '@/components/notice';
import { Poster } from '@/components/poster';
import { Button } from '@/components/ui/button';
import { Answers } from '../deck/answers-sheet';
import { Find } from '../deck/find';
import { Card, DeckMain, Dock, Lists, ONE_POSTER } from '../deck/layout';
import { preload } from '../deck/preload';
import { useDeck } from '../deck/use-deck';
import { useShown } from '../deck/use-shown';
import { NotWatched } from '../who/not-watched-button';

type RateCard = z.infer<typeof rateCardSchema>;

const LISTS = ['discover', 'library'] satisfies typeof rateLists;
const TABS = { discover: 'Discover', library: 'From the library' };

const SEEN = { favourite: 'All-time favourite', liked: 'Liked it', disliked: 'Didn’t like it' };
const UNSEEN = { interested: 'I’d watch it', not_interested: 'Wouldn’t watch it' };
// Every answer, as the list of answers names it
const LABELS = { ...SEEN, ...UNSEEN, skip: 'Skipped' };

// A title that was played is offered the seen answers alone
const allows = (card: RateCard, answer: string) => !(card.played && answer in UNSEEN);

const facts = (card: RateCard) =>
  [card.type === 'series' ? 'Series' : 'Film', card.year, card.genres.join(', ')].filter(Boolean).join(' · ');

// A title one has seen is not recommended, and the search says so
const note = (card: RateCard & { current?: string }) =>
  card.current && card.current in SEEN ? 'Seen, so it is not recommended. It still shapes what you get.' : card.note;

const WAITING = {
  end: ['You have rated everything we had to ask.', 'More titles arrive as the catalogue grows.'],
  offline: ['Can’t reach the server', 'Trying again.'],
  loading: ['Loading…', ' '],
} as const;

export default function RatePage({ slug }: { slug: string }) {
  const deck = useDeck<RateCard>({ kind: 'rate', slug, lists: LISTS, prepare: (card) => preload(card, [card.poster]) });
  const card = deck.card();
  const { heading, tap } = useShown(card?.id);
  const count = deck.count();
  const [title, about] = card ? [card.name, facts(card)] : WAITING[deck.waiting()];

  const group = (label: string, id: string, answers: Record<string, string>, columns: string) => (
    <>
      <h2 id={id} className="text-sm font-semibold text-muted-foreground">
        {label}
      </h2>
      <div role="group" aria-labelledby={id} className={columns}>
        {Object.entries(answers).map(([value, text]) => (
          <Button
            key={value}
            variant="answer"
            data-answer={value}
            disabled={!card || !allows(card, value)}
            className="text-[0.95rem]"
            {...tap(() => deck.answer(value))}
          >
            {text}
          </Button>
        ))}
      </div>
    </>
  );

  return (
    <DeckMain>
      <Lists label="Which titles" lists={TABS} current={deck.list()} choose={deck.choose}>
        <Find
          deck={deck}
          slug={slug}
          title="Search films and series"
          field="Name of a film or series"
          answerField="opinion"
          path={(query) => `search?q=${encodeURIComponent(query)}`}
          labels={LABELS}
          allows={allows}
          describe={(one) => ({ poster: one.poster, about: [facts(one), note(one)].filter(Boolean).join(' · ') })}
          empty="Nothing by that name in the catalogue."
          lookup={{ subject: 'title', labels: { ...SEEN, ...UNSEEN } }}
        />
      </Lists>
      <Card
        outbox={deck.outbox}
        empty={!card}
        heading={heading}
        title={title}
        about={`${about}${card && count !== undefined ? ` · ${count} answered` : ''}`}
        posters={card && <Poster key={card.id} src={card.poster} name={card.name} className={ONE_POSTER} />}
      />
      <Dock>
        {deck.undoError() && <Notice bad>{deck.undoError()}</Notice>}
        {group('I’ve seen it', 'seen', SEEN, 'grid grid-cols-3 gap-2')}
        {!card?.played && group('I haven’t seen it', 'unseen', UNSEEN, 'grid grid-cols-2 gap-2')}
        {card?.played && deck.list() === 'library' && <NotWatched key={card.id} slug={slug} card={card} deck={deck} />}
        <div className="flex justify-between">
          <Button variant="quiet" disabled={!deck.canUndo()} {...tap(() => deck.undo())}>
            Undo
          </Button>
          <Answers deck={deck} field="opinion" labels={LABELS} allows={allows} describe={(one) => ({ poster: one.poster, about: facts(one) })} />
          <Button variant="quiet" data-answer="skip" disabled={!card} {...tap(() => deck.answer('skip'))}>
            Don’t know it, skip
          </Button>
        </div>
      </Dock>
    </DeckMain>
  );
}
