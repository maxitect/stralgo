import { useEffect, useState } from 'react';
import type { Deck, DeckCard } from '../deck/deck';
import { useShown } from '../deck/use-shown';
import { notWatched, undoNotWatched } from './not-watched';
import type { Person } from './options';
import { WhoDidSheet } from './who-did-sheet';

type Props<Card extends DeckCard> = { slug: string; card: Card & { marked?: boolean }; deck: Deck<Card>; close: () => void };

/**
 * "I haven't seen it" about a title nobody has said who watched: the answer is given, and this asks who did. Left
 * unanswered, or offline, Home still asks.
 */
export function AskWho<Card extends DeckCard>({ slug, card, deck, close }: Props<Card>) {
  const [others, setOthers] = useState<Person[]>();
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string>();
  const { tap } = useShown(card.id);

  useEffect(() => {
    let gone = false;
    // With nobody named, the server says who can have watched, or takes the viewer out where somebody has said since
    void notWatched(slug, card.id).then((sent) => {
      if (gone) return;
      if (sent.ok && sent.data.others) return setOthers(sent.data.others);
      if (sent.ok) deck.alsoUndo(card.id, () => undoNotWatched(slug, card.id));
      close();
    });
    return () => void (gone = true);
  }, [slug, card.id]);

  async function choose(instead: string[]) {
    setBusy(true);
    setFailed(undefined);
    const sent = await notWatched(slug, card.id, instead);
    setBusy(false);
    if (!sent.ok) return setFailed(sent.error);
    deck.alsoUndo(card.id, () => undoNotWatched(slug, card.id));
    close();
  }

  return (
    <WhoDidSheet card={card} others={others} busy={busy} tap={tap} choose={choose} close={close}>
      {failed && (
        <p role="alert" className="text-sm text-destructive">
          {failed}
        </p>
      )}
    </WhoDidSheet>
  );
}
