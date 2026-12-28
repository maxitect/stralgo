import type { rateCardSchema, rateLists } from '@schema/rate';
import { type ReactNode, useState } from 'react';
import type { z } from 'zod';
import { Notice } from '@/components/notice';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { Answers } from '../deck/answers-sheet';
import { AGAIN } from '../deck/deck';
import { Find } from '../deck/find';
import { Card, DeckMain, Dock, Lists } from '../deck/layout';
import { Picture, preloadPicture } from '../deck/picture';
import { ON_SCALE, SCALE, SEEN } from '../deck/seen';
import { useDeck } from '../deck/use-deck';
import { useShown } from '../deck/use-shown';
import { AskWho } from '../who/ask-who';
import { NotWatched } from '../who/not-watched-button';

type RateCard = z.infer<typeof rateCardSchema>;

const LISTS = ['discover', 'library', AGAIN] satisfies typeof rateLists;
const TABS = { discover: 'Discover', library: 'From the library' };

const UNSEEN = { interested: 'I’d watch it', not_interested: 'Wouldn’t watch it' };
// Every answer, as the list of answers names it
const LABELS = { ...SEEN, ...UNSEEN, skip: 'Skipped' };

// A title the viewer has seen is offered the seen answers alone
const allows = (card: RateCard, answer: string) => !(card.seen && answer in UNSEEN);

// Who watched a played title that was not this viewer's watch, so that the question is clear
const watched = ({ watchedBy }: RateCard) => {
  if (!watchedBy) return '';
  return watchedBy.length
    ? `${new Intl.ListFormat('en-GB').format(watchedBy)} watched it. `
    : 'Nobody has said who watched it. ';
};

const facts = (card: RateCard) =>
  [card.type === 'series' ? 'Series' : 'Film', card.year, card.genres.join(', ')].filter(Boolean).join(' · ');

// A title one has seen is not recommended, and the search says so
const note = (card: RateCard & { current?: string }) =>
  card.current && card.current in SEEN ? 'Seen, so it is not recommended.' : card.note;

const WAITING = {
  end: ['You have rated everything we had to ask.', 'More titles arrive as the catalogue grows.'],
  offline: ['Can’t reach the server', 'Trying again.'],
  loading: ['Loading…', ' '],
} as const;

export default function RatePage({ slug }: { slug: string }) {
  const deck = useDeck<RateCard>({ kind: 'rate', slug, lists: LISTS, prepare: preloadPicture });
  const card = deck.card();
  const { heading, tap } = useShown(card?.id);
  const count = deck.count();
  const left = deck.left(AGAIN);
  const tabs = left ? { ...TABS, [AGAIN]: `Look again (${left})` } : TABS;
  const earlier = card?.earlier;
  const reason = card?.marked ? 'Marked as watched in Stremio. ' : '';
  const [title, about] = card ? [card.name, `${reason}${watched(card)}${facts(card)}`] : WAITING[deck.waiting()];
  const [asking, setAsking] = useState<RateCard>();
  // "Not seen" is also an answer to "did you watch this?", and where nobody has said who did, it asks
  const answered = (one: RateCard, answer: string) => {
    if (answer in UNSEEN && one.watchedBy?.length === 0) setAsking(one);
  };

  // Beside the two unseen answers it takes no height of its own from the card
  const notWatched = card?.played && !card.watchedBy?.length && (card.marked || deck.list() === 'library') && (
    <NotWatched key={card.id} slug={slug} card={card} deck={deck} />
  );

  const group = (label: string, id: string, answers: Record<string, string>, columns: string, text = 'text-[0.95rem]', more?: ReactNode) => (
    <>
      <h2 id={id} className="text-sm font-semibold text-muted-foreground">
        {label}
      </h2>
      <div role="group" aria-labelledby={id} className={columns}>
        {Object.entries(answers).map(([value, name]) => (
          <Button
            key={value}
            variant="answer"
            data-answer={value}
            disabled={!card || !allows(card, value)}
            aria-pressed={earlier && value === earlier}
            className={text}
            {...tap(() => {
              deck.answer(value);
              answered(card!, value);
            })}
          >
            {name}
          </Button>
        ))}
        {more}
      </div>
    </>
  );

  return (
    <DeckMain>
      <Lists label="Which titles" lists={tabs} current={deck.list()} choose={deck.choose}>
        <Find
          deck={deck}
          slug={slug}
          title="Search films and series"
          field="Name of a film or series"
          answerField="opinion"
          path={(query) => `search?q=${encodeURIComponent(query)}`}
          labels={LABELS}
          allows={allows}
          describe={(one) => ({ poster: one.poster, about: [watched(one).trim(), facts(one), note(one)].filter(Boolean).join(' · ') })}
          onAnswer={answered}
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
        posters={card && <Picture key={card.id} card={card} />}
      />
      <Dock>
        {deck.undoError() && <Notice bad>{deck.undoError()}</Notice>}
        {group(earlier ? `Does “${SEEN[earlier]}” still fit? Tap it to keep it.` : 'I’ve seen it', 'seen', SEEN, SCALE, ON_SCALE)}
        {card?.seen
          ? notWatched
          : group('I haven’t seen it', 'unseen', UNSEEN, cn('grid gap-2', notWatched ? 'grid-cols-3' : 'grid-cols-2'), undefined, notWatched)}
        <div className="flex justify-between">
          <Button variant="quiet" disabled={!deck.canUndo()} {...tap(() => deck.undo())}>
            Undo
          </Button>
          <Answers
            deck={deck}
            field="opinion"
            labels={LABELS}
            allows={allows}
            describe={(one) => ({ poster: one.poster, about: `${watched(one)}${facts(one)}` })}
            onAnswer={answered}
          />
          {/* An earlier answer counts until it is looked at, so there is nothing to skip */}
          {!earlier && (
            <Button variant="quiet" data-answer="skip" disabled={!card} {...tap(() => deck.answer('skip'))}>
              Don’t know it, skip
            </Button>
          )}
        </div>
      </Dock>
      {asking && <AskWho key={asking.id} slug={slug} card={asking} deck={deck} close={() => setAsking(undefined)} />}
    </DeckMain>
  );
}
