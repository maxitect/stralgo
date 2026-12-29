import { useState } from 'react';
import { Button } from '@/components/ui/button';
import type { DeckCard } from '../deck/deck';
import { useShown } from '../deck/use-shown';
import { notWatched } from './not-watched';
import type { Person } from './options';
import { WhoDidSheet } from './who-did-sheet';

type Props = { slug: string; card: DeckCard & { marked?: boolean }; disabled?: boolean; done: () => void };

/** "I didn't watch this" on a played title or one a source marked, asking who did when a play is left to nobody. */
export function NotWatched({ slug, card, disabled, done }: Props) {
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
    done();
  }

  return (
    <>
      <WhoDidSheet
        card={card}
        others={others}
        trigger={
          <Button
            variant="answer"
            disabled={busy || disabled}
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
