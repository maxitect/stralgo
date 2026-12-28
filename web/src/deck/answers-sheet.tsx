import { useState } from 'react';
import { Poster } from '@/components/poster';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from '@/components/ui/sheet';
import type { Deck, DeckCard, Listed } from './deck';

type Props<Card extends DeckCard> = {
  deck: Deck<Card>;
  labels: Record<string, string>;
  /** Whether a card can be given an answer. */
  allows?: (card: Card, answer: string) => boolean;
  describe: (card: Card) => { poster?: string; about: string };
  /** What else can be done with a card, under what is said of it. */
  extra?: (card: Card) => React.ReactNode;
  /** Told of each answer given in the list. */
  onAnswer?: (card: Card, answer: string) => void;
};

const TAKE_BACK = 'take-back';

/** A list of cards, each with its answer to change or take back. */
export function CardList<Card extends DeckCard>({
  deck,
  cards,
  labels,
  allows,
  describe,
  extra,
  onAnswer,
  empty,
  onChange,
}: Props<Card> & { cards: Listed<Card>[] | 'loading' | 'failed'; empty: string; onChange: (cards: Listed<Card>[]) => void }) {
  if (cards === 'loading') return <p className="text-muted-foreground">Loading…</p>;
  if (cards === 'failed') return <p role="alert">Can’t load this. Close it and try again.</p>;
  if (!cards.length) return <p className="text-muted-foreground">{empty}</p>;
  return (
    <ul>
      {cards.map((card) => {
        const { poster, about } = describe(card);
        const set = (answer: string) => {
          const current = answer === TAKE_BACK ? undefined : answer;
          if (current) {
            deck.set(card, current);
            onAnswer?.(card, current);
          } else deck.takeBack(card);
          onChange(cards.map((one) => (one.id === card.id ? { ...one, current } : one)));
        };
        return (
          <li key={card.id} className="flex items-center gap-3 border-b py-3">
            {poster && <Poster src={poster} name="" className="h-18 w-12 shrink-0" />}
            <span className="min-w-0 flex-1">
              <b className="font-semibold">{card.name}</b>
              <span className="block text-sm text-muted-foreground">
                {about} {extra?.(card)}
              </span>
            </span>
            <select
              aria-label={card.name}
              value={card.current ?? ''}
              onChange={(event) => set(event.target.value)}
              className="min-h-11 max-w-[50%] shrink-0 rounded-md border border-input bg-card px-2"
            >
              {!card.current && (
                <option value="" disabled>
                  No answer
                </option>
              )}
              {Object.entries(labels)
                .filter(([value]) => value === card.current || !allows || allows(card, value))
                .map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              {card.current && <option value={TAKE_BACK}>Take back</option>}
            </select>
          </li>
        );
      })}
    </ul>
  );
}

/** A sheet and the button that opens it, where the focus returns when it closes. */
export const DeckSheet = ({
  trigger,
  open,
  onOpenChange,
  title,
  description,
  quiet,
  children,
}: {
  /** Absent where the sheet opens by itself. */
  trigger?: React.ReactNode;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  title: string;
  description: string;
  /** Opens with the focus on the sheet itself, so that a field in it does not bring up a phone's keyboard. */
  quiet?: boolean;
  children: React.ReactNode;
}) => (
  <Sheet open={open} onOpenChange={onOpenChange}>
    {trigger && <SheetTrigger asChild>{trigger}</SheetTrigger>}
    <SheetContent
      side="bottom"
      onOpenAutoFocus={(event) => {
        if (!quiet) return;
        event.preventDefault();
        (event.currentTarget as HTMLElement).focus();
      }}
      className="outline-hidden max-h-[85dvh] overflow-y-auto rounded-t-lg bg-popover px-4 pb-[calc(1rem+env(safe-area-inset-bottom,0px))] min-[900px]:inset-y-0 min-[900px]:right-0 min-[900px]:left-auto min-[900px]:max-h-none min-[900px]:w-104 min-[900px]:max-w-none min-[900px]:rounded-none min-[900px]:border-l"
    >
      <SheetHeader className="px-0 pb-0 min-[900px]:pr-10">
        <SheetTitle>{title}</SheetTitle>
        <SheetDescription>{description}</SheetDescription>
      </SheetHeader>
      {children}
    </SheetContent>
  </Sheet>
);

/** The button that opens the viewer's own answers, the latest first. */
export function Answers<Card extends DeckCard>(props: Props<Card> & { field: 'opinion' | 'answer' }) {
  const [open, setOpen] = useState(false);
  const [cards, setCards] = useState<Listed<Card>[] | 'loading' | 'failed'>('loading');
  const show = (opening: boolean) => {
    setOpen(opening);
    if (!opening) return;
    setCards('loading');
    props.deck.listed('answers', props.field).then(
      (found) => setCards(found.filter(({ current }) => current)),
      () => setCards('failed'),
    );
  };
  return (
    <DeckSheet
      trigger={
        <Button variant="quiet" disabled={!props.deck.ready()}>
          Your answers
        </Button>
      }
      open={open}
      onOpenChange={show}
      title="Your answers"
      description="Change any of them."
    >
      <CardList {...props} cards={cards} onChange={setCards} empty="No answers yet." />
    </DeckSheet>
  );
}
