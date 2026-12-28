import { DeckSheet } from '../deck/answers-sheet';
import type { DeckCard } from '../deck/deck';
import { AnswerButtons } from './answer-buttons';
import { type Person, whoQuestion } from './options';

type Props = {
  card: DeckCard & { marked?: boolean };
  /** The viewers who can have watched it, once the server has said. */
  others: Person[] | undefined;
  trigger?: React.ReactNode;
  busy: boolean;
  tap: React.ComponentProps<typeof AnswerButtons>['tap'];
  choose: (slugs: string[]) => void;
  close: () => void;
  children?: React.ReactNode;
};

/** "Who did watch it?", of a viewer who says they did not (SPEC §5.4). */
export function WhoDidSheet({ card, others, trigger, busy, tap, choose, close, children }: Props) {
  const asked = others && whoQuestion(card.name, { viewers: others, known: [] });
  return (
    <DeckSheet
      trigger={trigger}
      open={!!others}
      onOpenChange={(open) => !open && close()}
      title={`Who did watch ${card.name}?`}
      description={`${card.marked ? 'It was marked as watched' : 'The title was played'}. A rating somebody else gave it stays.`}
    >
      {others && asked && (
        <AnswerButtons
          options={asked.options}
          combine={asked.combine}
          three={others.length > 2}
          busy={busy}
          tap={tap}
          choose={choose}
        />
      )}
      {children}
    </DeckSheet>
  );
}
