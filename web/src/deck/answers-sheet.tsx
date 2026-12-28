import type { searchGroupSchema } from '@schema/search';
import { type Dispatch, Fragment, type SetStateAction, useRef, useState } from 'react';
import type { z } from 'zod';
import { Poster } from '@/components/poster';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from '@/components/ui/sheet';
import { useTitleOverlay } from '../title/overlay';
import { TitleName, TitlePicture } from '../title/links';
import { TitleSheet } from '../title/sheet';
import { CloseOnly, GroupHeading } from '../search/groups';
import type { Deck, DeckCard, Listed } from './deck';
import { Status } from './status';

/** `set` answers the card, or with nothing takes the answer back. `read` puts it as the server now has it. */
export type CardView<Card> = (
  card: Listed<Card>,
  set: (answer: string | undefined) => void,
  read: (card: Listed<Card>) => void,
) => React.ReactNode;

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
  /** A title's own card, where the list is of titles. */
  view?: CardView<Card>;
};

/** What a list has to show. */
export type Shown<Card> = Listed<Card>[] | 'loading' | 'failed';

const TAKE_BACK = 'take-back';

/** The group of a search that a card was found in, where a search gave it one. */
export const groupOf = (card: object) => (card as { group?: z.infer<typeof searchGroupSchema> }).group;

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
  view,
  openGroup,
}: Props<Card> & {
  cards: Shown<Card>;
  empty: string;
  onChange: Dispatch<SetStateAction<Shown<Card> | undefined>>;
  /** Reads the next of one of its groups, after those it has. */
  openGroup?: (key: string, from: number) => void;
}) {
  const overlay = useTitleOverlay();
  const before = useRef(new Map<string, string | undefined>());
  const { theirs } = deck.outbox.state;
  if (cards === 'loading') return <p className="text-muted-foreground">Loading…</p>;
  if (cards === 'failed') return <p role="alert">Can’t load this. Close it and try again.</p>;
  if (!cards.length) return <p className="text-muted-foreground">{empty}</p>;
  // Where the viewer has answered themselves, that answer stands
  const standing = (card: Listed<Card>) =>
    theirs.some(({ id }) => id === card.id) && before.current.has(card.id) ? before.current.get(card.id) : card.current;
  // The list may have changed, or closed, since the card was drawn
  const change = (id: string, to: (card: Listed<Card>) => Listed<Card>) =>
    onChange((shown) => (Array.isArray(shown) ? shown.map((one) => (one.id === id ? to(one) : one)) : shown));
  const answer = (card: Listed<Card>, current: string | undefined) => {
    if (!before.current.has(card.id)) before.current.set(card.id, card.current);
    if (current) {
      deck.set(card, current);
      onAnswer?.(card, current);
    } else deck.takeBack(card);
    change(card.id, (one) => ({ ...one, current }));
  };
  const read = (fresh: Listed<Card>) => {
    before.current.delete(fresh.id);
    // Whole, but for its place in a search: a field the server leaves out no longer holds
    change(fresh.id, (one) => ({ ...fresh, ...(groupOf(one) && { group: groupOf(one) }) }));
  };
  // Names alone are a plain list. A title found in two ways stands in two groups
  const headed = cards.some((card) => groupOf(card) && groupOf(card)!.kind !== 'titles');
  return (
    <>
      {theirs.length > 0 && <Status outbox={deck.outbox} />}
      {cards.every((card) => groupOf(card)?.close) && <CloseOnly />}
      <ul>
        {cards.map((listed, at) => {
          const group = groupOf(listed);
          const first = group?.key !== (at ? groupOf(cards[at - 1]!)?.key : undefined);
          const last = group && groupOf(cards[at + 1] ?? {})?.key !== group.key;
          const has = group ? cards.filter((one) => groupOf(one)?.key === group.key).length : 0;
          const card = { ...listed, current: standing(listed) };
          const { poster, about } = describe(card);
          const set = (value: string) => answer(card, value === TAKE_BACK ? undefined : value);
          const image = poster && <Poster src={poster} name="" className="h-18 w-12 shrink-0" />;
          return (
            <Fragment key={`${group?.key} ${card.id}`}>
            {group && first && headed && (
              <li>
                <GroupHeading group={group} />
              </li>
            )}
            <li className="flex items-center gap-3 border-b py-3">
              {view && image ? <TitlePicture open={() => overlay.open(card.id)}>{image}</TitlePicture> : image}
              <span className="min-w-0 flex-1">
                {view ? <TitleName name={card.name} open={() => overlay.open(card.id)} /> : <b className="font-semibold">{card.name}</b>}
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
            {last && has < group.total && openGroup && (
              <li>
                <Button variant="quiet" className="min-h-11" onClick={() => openGroup(group.key, has)}>
                  {`Show more of ${group.total}`}
                  <span className="sr-only">: {group.label}</span>
                </Button>
              </li>
            )}
            </Fragment>
          );
        })}
        {view && (
          <TitleSheet overlay={overlay}>
            {(id) => {
              const card = cards.find((one) => one.id === id);
              return card && view({ ...card, current: standing(card) }, (value) => answer(card, value), read);
            }}
          </TitleSheet>
        )}
      </ul>
    </>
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
  const [cards, setCards] = useState<Shown<Card> | undefined>('loading');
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
      {cards && <CardList {...props} cards={cards} onChange={setCards} empty="No answers yet." />}
    </DeckSheet>
  );
}
