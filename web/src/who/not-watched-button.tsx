import { useState } from 'react';
import { Button } from '@/components/ui/button';
import { DeckSheet } from '../deck/answers-sheet';
import type { Deck, DeckCard } from '../deck/deck';
import { useShown } from '../deck/use-shown';
import { AnswerButtons } from './answer-buttons';
import { notWatched, undoNotWatched } from './not-watched';
import { type Person, whoQuestion } from './options';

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

  const asked = others && whoQuestion(card.name, { viewers: others, known: [] });
  return (
    <>
      <DeckSheet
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
        open={!!others}
        onOpenChange={(open) => !open && setOthers(undefined)}
        title={`Who did watch ${card.name}?`}
        description={`Somebody did: ${card.marked ? 'it was marked as watched' : 'the title was played'}.`}
      >
        {others && asked && (
          <AnswerButtons
            options={asked.options}
            combine={asked.combine}
            three={others.length > 2}
            busy={busy}
            tap={tap}
            choose={send}
          />
        )}
      </DeckSheet>
      {failed && (
        <p role="alert" className="text-sm text-destructive">
          {failed}
        </p>
      )}
    </>
  );
}
