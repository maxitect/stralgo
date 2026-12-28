import type { describeServiceSchema } from '@schema/rate';
import { type ComponentProps, useState } from 'react';
import type { z } from 'zod';
import { Button } from '@/components/ui/button';
import { useLoad } from '@/lib/use-load';
import { CardList, type Shown } from './answers-sheet';
import type { DeckCard, Listed } from './deck';
import { RequestError } from './request';

type Props<Card extends DeckCard> = Omit<ComponentProps<typeof CardList<Card>>, 'cards' | 'onChange' | 'empty' | 'openGroup'> & {
  slug: string;
  query: string;
  answerField: 'opinion' | 'answer';
};

type ButtonProps<Card extends DeckCard> = Pick<Props<Card>, 'deck' | 'slug' | 'query' | 'answerField'> & {
  found: (cards: Listed<Card>[]) => void;
};

/** Said where a search by description finds nothing. */
export const NOT_NEAR = 'Nothing near enough to that description.';

/** The search by description of what was typed, which is sent nowhere until the button is tapped (SPEC §8.3). */
export function DescribeButton<Card extends DeckCard>({ deck, slug, query, answerField, found }: ButtonProps<Card>) {
  const { data } = useLoad<z.infer<typeof describeServiceSchema>>(`/api/rate/${slug}/describe`);
  const [searching, setSearching] = useState(false);
  const [refused, setRefused] = useState<string>();
  if (!data?.service) return null;

  const search = () => {
    setSearching(true);
    setRefused(undefined);
    const init = { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ q: query }) };
    deck.listed('describe', answerField, init).then(found, (error: unknown) => {
      setSearching(false);
      setRefused(
        error instanceof RequestError && error.status === 429
          ? 'That is enough searches by description for now. Try again later.'
          : 'The search by description did not work. Try again.',
      );
    });
  };

  return (
    <div>
      <Button variant="outline" className="min-h-11" disabled={searching} onClick={search}>
        {searching ? 'Searching…' : 'Search by description'}
      </Button>
      <p className="pt-1 text-sm wrap-anywhere text-muted-foreground">This sends “{query}” to {data.service}.</p>
      {refused && <p role="alert">{refused}</p>}
    </div>
  );
}

/** That search in a list of cards, and what it found. */
export function Described<Card extends DeckCard>({ query, answerField, ...list }: Props<Card> & { empty?: string }) {
  const [cards, setCards] = useState<Shown<Card>>();
  if (!cards) return <DescribeButton deck={list.deck} slug={list.slug} query={query} answerField={answerField} found={setCards} />;
  return (
    <section aria-label="Found by description">
      <CardList {...list} cards={cards} onChange={setCards} empty={NOT_NEAR} />
    </section>
  );
}
