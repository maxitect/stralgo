import type { describeServiceSchema } from '@schema/rate';
import { type ComponentProps, useState } from 'react';
import type { z } from 'zod';
import { Button } from '@/components/ui/button';
import { useLoad } from '@/lib/use-load';
import { CardList } from './answers-sheet';
import type { DeckCard, Listed } from './deck';
import { RequestError } from './request';

type Props<Card extends DeckCard> = Omit<ComponentProps<typeof CardList<Card>>, 'cards' | 'onChange' | 'empty' | 'openGroup'> & {
  slug: string;
  query: string;
  answerField: 'opinion' | 'answer';
};

/** The search by description of what was typed, which is sent nowhere until the button is tapped (SPEC §8.3). */
export function Described<Card extends DeckCard>({ query, answerField, ...list }: Props<Card> & { empty?: string }) {
  const { data } = useLoad<z.infer<typeof describeServiceSchema>>(`/api/rate/${list.slug}/describe`);
  const [cards, setCards] = useState<Listed<Card>[] | 'loading'>();
  const [refused, setRefused] = useState<string>();
  if (!data?.service) return null;

  const search = () => {
    setCards('loading');
    setRefused(undefined);
    const init = { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ q: query }) };
    list.deck.listed('describe', answerField, init).then(setCards, (error: unknown) => {
      setCards(undefined);
      setRefused(
        error instanceof RequestError && error.status === 429
          ? 'That is enough searches by description for now. Try again later.'
          : 'The search by description did not work. Try again.',
      );
    });
  };

  if (Array.isArray(cards))
    return (
      <section aria-label="Found by description">
        <CardList {...list} cards={cards} onChange={setCards} empty="Nothing near enough to that description." />
      </section>
    );
  return (
    <div>
      <Button variant="outline" className="min-h-11" disabled={cards === 'loading'} onClick={search}>
        {cards === 'loading' ? 'Searching…' : 'Search by description'}
      </Button>
      <p className="pt-1 text-sm wrap-anywhere text-muted-foreground">This sends “{query}” to {data.service}.</p>
      {refused && <p role="alert">{refused}</p>}
    </div>
  );
}
