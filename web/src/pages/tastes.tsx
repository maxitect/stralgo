import type { tasteCardSchema, tasteLists } from '@schema/tastes';
import { useEffect } from 'react';
import type { z } from 'zod';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { categoryPage } from '../category/place';
import { Answers } from '../deck/answers-sheet';
import { AGAIN } from '../deck/deck';
import { Find } from '../deck/find';
import { Card, DeckMain, Dock, Foot, Lists } from '../deck/layout';
import { isOffered, neverWords, offerShown, offerWords } from '../deck/offer';
import { TASTE_ANSWERS, TASTE_LABELS } from '../deck/taste-answers';
import { preloadTastes, TastePictures } from '../deck/taste-pictures';
import { useDeck } from '../deck/use-deck';
import { useShown } from '../deck/use-shown';
import { ImdbName } from '../title/imdb-name';

type TasteCard = z.infer<typeof tasteCardSchema>;

const LISTS = ['concepts', 'people', 'studios', AGAIN] satisfies (typeof tasteLists)[number][];
const TABS = { concepts: 'Genres and concepts', people: 'People', studios: 'Universes and studios' };

// An answer reaches the titles known to be theirs, so the line under the buttons promises no more
const NEVER = {
  concepts: 'a genre',
  people: 'their films and series',
  studios: 'what is known to be theirs',
  [AGAIN]: 'it',
};

// The first of the titles, however many the card has posters of
const named = (card: TasteCard) => card.titles.slice(0, 3).join(', ');
const describe = (card: TasteCard) => ({
  poster: card.photo,
  about: [card.roles, card.meta, named(card), card.givenBy && `Answered by ${card.givenBy}`].filter(Boolean).join(' · '),
});

// The answers to what they keep turning down, the last two where they stand on every card
const OFFER_ANSWERS = [{ value: 'keep', label: 'No, keep asking', hint: 'leave it as it is' }, ...TASTE_ANSWERS.filter(({ hint }) => hint)];

const WAITING = {
  end: ['Nothing left to ask about.', 'Your answers are in the list, where any of them can be changed.'],
  offline: ['Can’t reach the server', 'Trying again.'],
  loading: ['Loading…', ' '],
} as const;

const SEARCHES = {
  concepts: { title: 'Search genres and concepts', field: 'Name of a genre or concept', empty: 'No genre or concept by that name.' },
  people: {
    title: 'Search people',
    field: 'Name of an actor, director or creator',
    empty: 'No one by that name in the catalogue.',
  },
  studios: {
    title: 'Search universes and studios',
    field: 'Name of a universe, studio or channel',
    empty: 'Nothing by that name in the catalogue.',
  },
};
// The list of the earlier answers has no search of its own
const searched = (list: string) => (list in SEARCHES ? (list as keyof typeof SEARCHES) : 'concepts');

// Universes, studios and channels are filled in over several days, so an empty tab is not the last word
const NONE_YET = ['Nothing to ask about for now.', 'More appear as the catalogue fills in. Your answers are in the list.'] as const;

export default function TastesPage({ slug }: { slug: string }) {
  const deck = useDeck<TasteCard>({ kind: 'tastes', slug, lists: LISTS, prepare: preloadTastes });
  const card = deck.card();
  const { heading, tap } = useShown(card?.id);
  const count = deck.count();
  const left = deck.left(AGAIN);
  const tabs = left ? { ...TABS, [AGAIN]: `Look again (${left})` } : TABS;
  const earlier = card?.earlier;
  const waiting = card ? undefined : deck.waiting();
  const [title, about] = card
    ? [card.name, card.meta]
    : waiting === 'end' && deck.list() === 'studios'
      ? NONE_YET
      : WAITING[waiting!];
  const offered = isOffered(card) ? card : undefined;
  const offeredId = offered?.id;
  useEffect(() => {
    if (offeredId) offerShown(slug, offeredId, 'tastes');
  }, [slug, offeredId]);
  const wrongTitle = (one: TasteCard) =>
    one.correctable && (
      <a
        href={categoryPage(one.id)}
        className="-mt-1.5 -mb-3 self-start rounded-md pt-1.5 pb-3 whitespace-nowrap underline underline-offset-3 hover:text-foreground"
      >
        Wrong title?
      </a>
    );
  const list = deck.list() as (typeof LISTS)[number];

  return (
    <DeckMain several className="[--picture:4.5rem]">
      <Lists label="Ask about" lists={tabs} current={deck.list()} choose={deck.choose}>
        <Find
          key={list}
          deck={deck}
          slug={slug}
          {...SEARCHES[searched(list)]}
          answerField="answer"
          path={(query) => `search?list=${searched(list)}&q=${encodeURIComponent(query)}`}
          labels={TASTE_LABELS}
          describe={describe}
          extra={wrongTitle}
          lookup={list === 'people' ? { subject: 'person', labels: Object.fromEntries(TASTE_ANSWERS.map(({ value, label }) => [value, label])) } : undefined}
        />
      </Lists>
      <Card
        outbox={deck.outbox}
        empty={!card}
        heading={heading}
        title={card?.imdbId ? <ImdbName key={card.id} id={card.imdbId} name={card.name} className="line-clamp-2" /> : title}
        about={
          <>
            {card?.roles && `${card.roles} · `}
            {offered ? <strong className="block text-foreground">{offerWords(offered)}</strong> : about}
            {card && !offered && count !== undefined ? ` · ${count} answered` : ''}
            {card && card.titles.length > 0 && (
              <span className="block truncate min-[900px]:line-clamp-2 min-[900px]:whitespace-normal">
                {named(card)}
              </span>
            )}
          </>
        }
        posters={<TastePictures key={card?.id} card={card} />}
      />
      <Dock>
        {earlier && (
          <h2 id="still" className="text-sm font-semibold text-muted-foreground">
            Does “{TASTE_LABELS[earlier]}” still fit? Tap it to keep it.
          </h2>
        )}
        <div
          role="group"
          {...(earlier ? { 'aria-labelledby': 'still' } : { 'aria-label': 'Your answer' })}
          className="grid grid-cols-6 gap-2"
        >
          {(offered ? OFFER_ANSWERS : TASTE_ANSWERS).map(({ value, label, hint }) => (
            <Button
              key={value}
              variant="answer"
              data-answer={value}
              disabled={!card}
              aria-pressed={earlier && value === earlier}
              className={value === 'keep' ? 'col-span-6' : hint ? 'col-span-3' : 'col-span-2 text-[0.95rem]'}
              {...tap(() => deck.answer(value))}
            >
              {label}
              {hint && <span className="text-xs font-medium text-muted-foreground">{hint}</span>}
            </Button>
          ))}
        </div>
        <div className="flex justify-between gap-3 text-sm text-muted-foreground">
          {/* Two lines on every card of this tab in a wide window, or the buttons would move with the link */}
          <p className={cn(list === 'studios' && 'min-[900px]:min-h-10')}>{offered ? neverWords(offered) : `“Never” keeps ${NEVER[list]} out of your rows.`}</p>
          {/* In a line that is there anyway, so that it takes no height from the posters */}
          {card && wrongTitle(card)}
        </div>
        <Foot
          start={
            <>
              <Button variant="quiet" disabled={!deck.canUndo()} {...tap(() => deck.undo())}>
                Undo
              </Button>
              <Answers deck={deck} field="answer" labels={TASTE_LABELS} describe={describe} extra={wrongTitle} />
            </>
          }
          // An earlier answer counts until it is looked at, so there is nothing to skip
          end={
            !earlier && !offered && (
              <Button variant="quiet" data-answer="skip" disabled={!card} {...tap(() => deck.answer('skip'))}>
                Don’t know
              </Button>
            )
          }
        />
      </Dock>
    </DeckMain>
  );
}
