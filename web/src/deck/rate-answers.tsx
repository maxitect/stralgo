import type { rateCardSchema } from '@schema/rate';
import type { ReactNode } from 'react';
import type { z } from 'zod';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { ratingText } from '../title/facts';
import { ON_SCALE, SCALE, SEEN } from './seen';

/** What the answers to a title about the viewer's watching are, on Rate and on a title's own card. */
export type RateCard = z.infer<typeof rateCardSchema>;

export const UNSEEN = { interested: 'I’d watch it', not_interested: 'Wouldn’t watch it' };
// Every answer, as the list of answers names it
export const LABELS = { ...SEEN, ...UNSEEN, skip: 'Skipped' };

// A title the viewer is known to have seen is offered the seen answers alone, whatever they rated it
export const allows = (card: RateCard, answer: string) => !(card.seen && answer in UNSEEN);

// Who watched a played title that was not this viewer's watch, so that the question is clear
export const watched = ({ watchedBy }: RateCard) => {
  if (!watchedBy) return '';
  return watchedBy.length
    ? `${new Intl.ListFormat('en-GB').format(watchedBy)} watched it. `
    : 'Nobody has said who watched it. ';
};

// Where another has rated it, the card says who and not how. It says too that they watched it, if no more than that
export const raters = (card: RateCard) => {
  const { ratedBy, watchedBy } = card;
  if (!ratedBy) return watched(card);
  const others = watchedBy?.some((name) => !ratedBy.includes(name)) || watchedBy?.length === 0 ? watched(card) : '';
  return `${others}Rated by ${new Intl.ListFormat('en-GB').format(ratedBy)}. `;
};

export const facts = (card: RateCard) =>
  [card.type === 'series' ? 'Series' : 'Film', card.year, card.genres.slice(0, 3).join(', ')].filter(Boolean).join(' · ');

// A title one has just said they have seen is not recommended. Of a stored answer the server knows: one loves it, and
// the others may want to see it (SPEC §6.1)
export const note = (card: RateCard & { current?: string }) => {
  const { current, opinion, seen } = card;
  if (current === opinion) return card.note;
  if (current && current in SEEN) return 'Seen, so it is not recommended.';
  // A rating that has been taken back or turned into an unseen answer no longer says it was seen
  return !seen && opinion && opinion in SEEN ? undefined : card.note;
};

// An answer somebody else gave for the viewer says so
export const given = ({ givenBy }: RateCard) => givenBy && `Answered by ${givenBy}`;

/** A row of the search. */
export const describeResult = (card: RateCard) => {
  const why = note(card);
  // A note that begins with the play says already that nobody has said who watched
  const who = card.watchedBy?.length === 0 && why?.startsWith('Played') ? '' : watched(card).trim();
  return {
    poster: card.poster,
    about: [ratingText(card.facts.rating), who, facts(card), why, given(card)].filter(Boolean).join(' · '),
  };
};

/** A row of the viewer's answers. */
export const describeAnswer = (card: RateCard) => ({
  poster: card.poster,
  about: [ratingText(card.facts.rating), `${watched(card)}${facts(card)}`, given(card)].filter(Boolean).join(' · '),
});

type Props = {
  card: RateCard | undefined;
  /** The answer that shows as chosen. */
  chosen: string | undefined;
  /** What is asked above the seen answers. */
  heading: string;
  tap: (act: () => void) => object;
  choose: (answer: string) => void;
  /** "I didn’t watch this" or "Still never": stands beside the unseen answers, or in their place for a title that was seen. */
  notWatched?: ReactNode;
};

/** The seen answers as a scale, and under them those of a title not seen. */
export function RateAnswers({ card, chosen, heading, tap, choose, notWatched }: Props) {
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
            aria-pressed={chosen ? value === chosen : undefined}
            className={text}
            {...tap(() => choose(value))}
          >
            {name}
          </Button>
        ))}
        {more}
      </div>
    </>
  );

  return (
    <>
      {group(heading, 'seen', SEEN, SCALE, ON_SCALE)}
      {card?.seen
        ? notWatched
        : group(
            'I haven’t seen it',
            'unseen',
            UNSEEN,
            // The third answer to a title behind a "Never" makes the row no higher than on the card after it
            cn('grid gap-2', notWatched ? 'grid-cols-3' : 'grid-cols-2', card?.check && '[&_button]:py-0'),
            undefined,
            notWatched,
          )}
    </>
  );
}
