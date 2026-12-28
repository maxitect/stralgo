import { useState } from 'react';
import { Button } from '@/components/ui/button';
import type { Deck, DeckCard } from '../deck/deck';
import { useShown } from '../deck/use-shown';
import { notWatched, undoNotWatched } from './not-watched';
import type { Person } from './options';
import { WhoDidSheet } from './who-did-sheet';

type Props<Card extends DeckCard> = { slug: string; card: Card & { marked?: boolean }; deck: Deck<Card> };

/** "I didn't watch this" on a played title of the library list, asking who did when nobody else is on it. */
export function NotWatched<Card extends DeckCard>({ slug, card, deck }: Props<Card>) {
  const [others, setOthers] = useState<Person[]>();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string>();
  const { tap } = useShown(card.id);

  async function send(instead?: string[]) {
    setBusy(true);
    setFailed(undefined);
    const sent = await notWatched(slug, card.id, instead);
    setBusy(false);
    if (!sent.ok) return setFailed(sent.error);
    if (sent.data.others) return setOthers(sent.data.others);
    setOthers(undefined);
    deck.drop(card.id, () => undoNotWatched(slug, card.id));
  }

  return (
    <>
      <WhoDidSheet
        card={card}
        others={others}
        trigger={
          <Button
            variant="answer"
            disabled={busy}
            onClick={(event) => {
              // The sheet opens only once the server says it has to ask
              event.preventDefault();
              void send();
            }}
          >
            I didn’t watch this
          </Button>
        }
        busy={busy}
        tap={tap}
        choose={send}
        close={() => setOthers(undefined)}
      />
      {failed && (
        <p role="alert" className="col-span-full text-sm text-destructive">
          {failed}
        </p>
      )}
    </>
  );
}
