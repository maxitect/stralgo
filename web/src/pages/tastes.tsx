import type { tasteCardSchema, tasteLists } from '@schema/tastes';
import type { z } from 'zod';
import { Poster } from '@/components/poster';
import { Button } from '@/components/ui/button';
import { cn } from '@/lib/utils';
import { Answers } from '../deck/answers-sheet';
import { CategoryTitles } from '../deck/category-titles';
import { AGAIN } from '../deck/deck';
import { Find } from '../deck/find';
import { Card, DeckMain, Dock, Lists } from '../deck/layout';
import { preload } from '../deck/preload';
import { TasteChanges } from '../deck/taste-changes';
import { useDeck } from '../deck/use-deck';
import { useShown } from '../deck/use-shown';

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

const ANSWERS = [
  { value: 'favourite', label: 'All-time favourite' },
  { value: 'love', label: 'Love it' },
  { value: 'fine', label: 'Fine' },
  { value: 'less', label: 'Less of this', hint: 'rarely, surprise me' },
  { value: 'never', label: 'Never', hint: 'keep it out' },
];
const LABELS = { favourite: 'All-time favourite', love: 'Love it', fine: 'Fine', less: 'Less of this', never: 'Never', skip: 'Don’t know' };

const describe = (card: TasteCard) => ({ about: [card.meta, card.titles.join(', ')].filter(Boolean).join(' · ') });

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
  const deck = useDeck<TasteCard>({ kind: 'tastes', slug, lists: LISTS, prepare: (card) => preload(card, card.posters) });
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
  const wrongTitle = (one: TasteCard) =>
    one.correctable && <CategoryTitles key={one.id} slug={slug} card={one} onChange={deck.replace} />;
  const list = deck.list() as (typeof LISTS)[number];

  return (
    <DeckMain several>
      <TasteChanges slug={slug} />
      <Lists label="Ask about" lists={tabs} current={deck.list()} choose={deck.choose}>
        <Find
          key={list}
          deck={deck}
          slug={slug}
          {...SEARCHES[searched(list)]}
          answerField="answer"
          path={(query) => `search?list=${searched(list)}&q=${encodeURIComponent(query)}`}
          labels={LABELS}
          describe={describe}
          extra={wrongTitle}
          lookup={list === 'people' ? { subject: 'person', labels: Object.fromEntries(ANSWERS.map(({ value, label }) => [value, label])) } : undefined}
        />
      </Lists>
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
                className="aspect-2/3 max-h-full w-[calc((100%-1.25rem)/3)] object-cover"
              />
            ))}
          </div>
        }
      />
      <Dock>
        {earlier && (
          <h2 id="still" className="text-sm font-semibold text-muted-foreground">
            Does “{LABELS[earlier]}” still fit? Tap it to keep it.
          </h2>
        )}
        <div
          role="group"
          {...(earlier ? { 'aria-labelledby': 'still' } : { 'aria-label': 'Your answer' })}
          className="grid grid-cols-6 gap-2"
        >
          {ANSWERS.map(({ value, label, hint }) => (
            <Button
              key={value}
              variant="answer"
              data-answer={value}
              disabled={!card}
              aria-pressed={earlier && value === earlier}
              className={hint ? 'col-span-3' : 'col-span-2 text-[0.95rem]'}
              {...tap(() => deck.answer(value))}
            >
              {label}
              {hint && <span className="text-xs font-medium text-muted-foreground">{hint}</span>}
            </Button>
          ))}
        </div>
        <div className="flex justify-between gap-3 text-sm text-muted-foreground">
          {/* Two lines on every card of this tab in a wide window, or the buttons would move with the link */}
          <p className={cn(list === 'studios' && 'min-[900px]:min-h-10')}>“Never” keeps {NEVER[list]} out of your rows.</p>
          {/* In a line that is there anyway, so that it takes no height from the posters */}
          {card && wrongTitle(card)}
        </div>
        <div className="flex justify-between">
          <Button variant="quiet" disabled={!deck.canUndo()} {...tap(() => deck.undo())}>
            Undo
          </Button>
          <Answers deck={deck} field="answer" labels={LABELS} describe={describe} extra={wrongTitle} />
          {/* An earlier answer counts until it is looked at, so there is nothing to skip */}
          {!earlier && (
            <Button variant="quiet" data-answer="skip" disabled={!card} {...tap(() => deck.answer('skip'))}>
              Don’t know
            </Button>
          )}
        </div>
      </Dock>
    </DeckMain>
  );
}
