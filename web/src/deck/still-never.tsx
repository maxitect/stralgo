import type { neverAnswerSchema, neverUndoSchema } from '@schema/tastes';
import { useState } from 'react';
import type { z } from 'zod';
import { Button } from '@/components/ui/button';
import { postJson } from '@/lib/api';
import type { RateCard } from './rate-answers';
import { useShown } from './use-shown';

type NeverAnswer = z.infer<typeof neverAnswerSchema>['answer'];

/** Says of a _never_ that it holds, or not. `title`: the one it was asked by (SPEC §8.3). */
export const answerNever = (slug: string, subject: string, answer: NeverAnswer, title?: string) =>
  postJson(`/api/tastes/${slug}/never`, { subject, answer, title } satisfies z.input<typeof neverAnswerSchema>);
export const undoNever = (slug: string, subject: string) =>
  postJson(`/api/tastes/${slug}/never/undo`, { subject } satisfies z.input<typeof neverUndoSchema>);

export type CheckCard = RateCard & { check: NonNullable<RateCard['check']> };
export const isCheck = (card: RateCard | undefined): card is CheckCard => card?.check !== undefined;

export const checkWords = ({ check }: CheckCard) => `You said never to “${check.name}”. This one looks like you all the same. `;

/** "Still never" on a title asked about behind a _never_, which leaves the title unanswered. */
export function StillNever({ slug, card, done }: { slug: string; card: CheckCard; done: () => void }) {
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState<string>();
  const { tap } = useShown(card.id);

  async function send() {
    if (busy) return;
    setBusy(true);
    setFailed(undefined);
    const sent = await answerNever(slug, card.check.id, 'still', card.id);
    setBusy(false);
    if (!sent.ok) return setFailed(sent.error);
    done();
  }

  return (
    <>
      <Button variant="answer" data-answer="still" disabled={busy} className="text-[0.95rem]" {...tap(() => void send())}>
        Still never
      </Button>
      {failed && (
        <p role="alert" className="col-span-full text-sm text-destructive">
          {failed}
        </p>
      )}
    </>
  );
}
