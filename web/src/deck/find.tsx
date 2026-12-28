import { Search } from 'lucide-react';
import { type FormEvent, useRef, useState } from 'react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { CardList, DeckSheet, groupOf } from './answers-sheet';
import type { Deck, DeckCard, Listed } from './deck';
import { Described } from './described';
import { Lookup, type Subject } from './lookup';

type Props<Card extends DeckCard> = {
  deck: Deck<Card>;
  slug: string;
  title: string;
  /** What the server calls an answer on this page. */
  answerField: 'opinion' | 'answer';
  /** What the search field asks for. */
  field: string;
  /** The API's search for a query, under the page's own address. */
  path: (query: string) => string;
  labels: Record<string, string>;
  allows?: (card: Card, answer: string) => boolean;
  describe: (card: Listed<Card>) => { poster?: string; about: string };
  extra?: (card: Card) => React.ReactNode;
  onAnswer?: (card: Card, answer: string) => void;
  /** A title's own card, where titles are searched for. */
  view?: (card: Listed<Card>, set: (answer: string | undefined) => void) => React.ReactNode;
  empty: string;
  /** Given where what is not found can be looked up at TMDB, with the answers one can be added with. */
  lookup?: {
    subject: Subject;
    labels: Record<string, string>;
    title?: (id: string, answered: (value: string | undefined) => void) => React.ReactNode;
  };
  /** Given where a title can be searched for by description. */
  byDescription?: boolean;
};

/** The search for what was not asked about, opened by the button beside the tabs. */
export function Find<Card extends DeckCard>({ deck, slug, title, answerField, field, path, lookup, byDescription, ...list }: Props<Card>) {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const latest = useRef('');
  const [cards, setCards] = useState<Listed<Card>[] | 'loading' | 'failed'>();
  const search = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const words = String(new FormData(event.currentTarget).get('q') ?? '').trim();
    if (!words) return;
    latest.current = words;
    setQuery(words);
    setCards('loading');
    // An answer to earlier words is dropped
    const show = (next: Listed<Card>[] | 'failed') => latest.current === words && setCards(next);
    deck.listed(path(words), answerField).then(show, () => show('failed'));
  };
  const openGroup = (key: string, from: number) =>
    void deck.listed(`${path(query)}&${new URLSearchParams({ group: key, from: String(from) })}`, answerField).then(
      (found) =>
        setCards((shown) => {
          // The words have changed, or it was tapped twice
          if (latest.current !== query || !Array.isArray(shown)) return shown;
          if (shown.filter((card) => groupOf(card)?.key === key).length !== from) return shown;
          // After the last of its group
          const end = shown.findLastIndex((card) => groupOf(card)?.key === key) + 1;
          return [...shown.slice(0, end), ...found, ...shown.slice(end)];
        }),
      () => {},
    );
  return (
    <DeckSheet
      trigger={
        <Button variant="outline" aria-label={title} disabled={!deck.ready()} className="h-auto w-11 shrink-0 px-0">
          <Search aria-hidden className="size-5" />
        </Button>
      }
      open={open}
      onOpenChange={(opening) => {
        setOpen(opening);
        if (!opening) setCards(undefined);
      }}
      title={title}
      description="Answer any of them. Your rows follow a while after your last answer."
    >
      <form onSubmit={search} className="flex gap-2">
        <Input type="search" name="q" maxLength={100} aria-label={field} placeholder={field} />
        <Button type="submit" className="shrink-0">
          Search
        </Button>
      </form>
      {cards && <CardList deck={deck} cards={cards} onChange={setCards} openGroup={openGroup} {...list} />}
      {byDescription && Array.isArray(cards) && (
        <Described key={`described ${query}`} deck={deck} slug={slug} query={query} answerField={answerField} {...list} />
      )}
      {lookup && Array.isArray(cards) && <Lookup key={query} deck={deck} slug={slug} query={query} {...lookup} />}
    </DeckSheet>
  );
}
