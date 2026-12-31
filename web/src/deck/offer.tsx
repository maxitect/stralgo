import type { tasteAnswerSchema, tasteCardSchema, tasteOfferedSchema, tasteOfferSchema } from '@schema/tastes';
import { useEffect, useRef, useState } from 'react';
import type { z } from 'zod';
import { Notice } from '@/components/notice';
import { Poster } from '@/components/poster';
import { Button } from '@/components/ui/button';
import { getJson, postJson } from '@/lib/api';
import { cn } from '@/lib/utils';
import { answerNever, type CheckCard, undoNever } from './still-never';

type TasteCard = z.infer<typeof tasteCardSchema>;
/** What the viewer keeps turning down, and may have kept out (SPEC §8.3). */
export type Offered = TasteCard & { offer: NonNullable<TasteCard['offer']> };
export const isOffered = (card: TasteCard | undefined): card is Offered => card?.offer !== undefined;

/** A _never_ that the viewer's own answers speak against. */
export type Doubted = TasteCard & { doubt: NonNullable<TasteCard['doubt']> };
export const isDoubted = (card: TasteCard | undefined): card is Doubted => card?.doubt !== undefined;
/** The _never_ that keeps out `kept`, a title they have just said they would watch. */
type Keeping = Pick<TasteCard, 'id' | 'name'> & { kept: string };

export function doubtWords({ id, name, doubt: { liked, seen, wanted } }: Doubted) {
  const of = `${id.startsWith('p') ? 'with' : 'in'} “${name}”`;
  if (!liked) return `You would watch ${wanted} titles ${of}. Still never?`;
  return `You liked ${liked} of the ${seen} you have seen ${of}${wanted ? `, and would watch ${wanted} more` : ''}. Still never?`;
}
export const keepingWords = ({ name, kept }: Omit<Keeping, 'id'>) => `“${kept}” stays out of your rows while “${name}” is a “Never”.`;

export const offerWords = ({ name, offer: { refused, asked } }: Offered) =>
  `You turned down ${refused} of the ${asked} you answered in “${name}”. Keep them out?`;
// All of it in one sentence, for the little room that `Rate` has between two cards
const lineWords = ({ name, offer: { refused, asked, keepsOut } }: Offered) =>
  `You turned down ${refused} of ${asked} in “${name}”. Keep ${keepsOut} titles out and stop asking?`;
export const neverWords = ({ offer: { keepsOut } }: Offered) =>
  `“Never” keeps ${keepsOut} titles out of your rows. You won’t be asked about them again.`;

const SAID = {
  never: (name: string) => `“${name}” is kept out. You won’t be asked about it again.`,
  less: (name: string) => `There will be less of “${name}” in your rows.`,
  keep: () => 'We’ll keep asking.',
  still: (name: string) => `“${name}” is still kept out.`,
  back: (name: string) => `“${name}” is no longer a “Never”.`,
};
type OfferAnswer = keyof typeof SAID;

// On a lower or narrower phone the line would push the answers to the card under another finger. `Tastes` has it there
const ROOM = '(min-width: 360px) and (min-height: 640px), (min-width: 900px)';
// In a wide window it lies on the foot of the picture, or by itself where there is no card, and moves nothing
const PLACE =
  'min-[900px]:absolute min-[900px]:right-full min-[900px]:bottom-0 min-[900px]:mr-8 min-[900px]:w-(--panel) min-[1200px]:mr-12 min-[900px]:[[data-empty]~*>&]:static min-[900px]:[[data-empty]~*>&]:mr-0 min-[900px]:[[data-empty]~*>&]:w-auto';

/** Tells the server that a page showed it, so that it is not told again that day. */
export const offerShown = (slug: string, subject: string, kind: z.infer<typeof tasteOfferedSchema>['kind'], page: z.infer<typeof tasteOfferedSchema>['page']) =>
  void postJson(`/api/tastes/${slug}/offer`, { subject, kind, page } satisfies z.input<typeof tasteOfferedSchema>);

/** The offer of `Rate`, which stands between two cards: `next` brings it once, and after that puts it away. */
export function useOffer(slug: string, onChange: () => void) {
  const [waiting, setWaiting] = useState<Offered | Doubted>();
  const [shown, setShown] = useState<Offered | Doubted | Keeping>();
  const [said, setSaid] = useState<OfferAnswer>();
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const clock = useRef({ offset: 0, last: 0 });

  useEffect(() => {
    let gone = false;
    // Without it the page asks as it did
    getJson<z.infer<typeof tasteOfferSchema>>(`/api/tastes/${slug}/offer`).then(
      ({ now, card }) => {
        clock.current.offset = now - Date.now();
        if (!gone && (isOffered(card) || isDoubted(card))) setWaiting(card);
      },
      () => {},
    );
    return () => void (gone = true);
  }, [slug]);

  function post(card: NonNullable<typeof shown>, answer: OfferAnswer | null) {
    if (!('offer' in card)) {
      return answer === 'still' || answer === 'less' || answer === 'back' ? answerNever(slug, card.id, answer) : undoNever(slug, card.id);
    }
    const { offset, last } = clock.current;
    const at = Math.max(Date.now() + offset, last + 1);
    clock.current.last = at;
    const given = answer === 'still' || answer === 'back' ? null : answer;
    return postJson(`/api/tastes/${slug}`, { subject: card.id, answer: given, at, everyLevel: true } satisfies z.input<typeof tasteAnswerSchema>);
  }

  async function send(card: NonNullable<typeof shown>, answer: OfferAnswer | null) {
    if (busy) return;
    setBusy(true);
    setError(undefined);
    const sent = await post(card, answer);
    setBusy(false);
    if (!sent.ok) return setError(sent.error);
    setSaid(answer ?? undefined);
    settled(card.id);
    onChange();
  }

  // What waits was read when the page opened, before they spoke of the same
  const settled = (subject: string) => setWaiting((one) => (one?.id === subject ? undefined : one));

  return {
    shown,
    said,
    busy,
    error,
    settled,
    /** Says what keeps a title out that they would watch, where there is room for it. */
    keeps({ name, check }: CheckCard) {
      if (!matchMedia(ROOM).matches) return false;
      setShown({ ...check, kept: name });
      setSaid(undefined);
      setError(undefined);
      return true;
    },
    /** Another card was answered. `room`: nothing else stands in the place of the offer. `loved`: it may be of the group. */
    next(room: boolean, loved = false) {
      const stale = loved && isOffered(waiting);
      if (stale) setWaiting(undefined);
      const now = room && !stale && matchMedia(ROOM).matches ? waiting : undefined;
      setShown(now);
      setSaid(undefined);
      setError(undefined);
      if (!now) return;
      setWaiting(undefined);
      offerShown(slug, now.id, isDoubted(now) ? 'doubted' : 'refused', 'rate');
    },
    answer: (answer: OfferAnswer) => shown && void send(shown, answer),
    undo: () => shown && void send(shown, null),
  };
}

export function OfferLine({ offer }: { offer: ReturnType<typeof useOffer> }) {
  const { shown, said, busy, error } = offer;
  if (!shown) return null;
  if (said) {
    return (
      <div className={PLACE}>
        <Notice bad={!!error}>{error ?? SAID[said](shown.name)}</Notice>
      </div>
    );
  }
  const button = (answer: OfferAnswer, label: string) => (
    <Button type="button" variant="outline" data-offer={answer} disabled={busy} className="h-auto min-h-11 px-1 leading-tight whitespace-normal max-[389px]:text-[0.8rem]" onClick={() => offer.answer(answer)}>
      {label}
    </Button>
  );
  return (
    <section aria-label={'offer' in shown ? 'What you keep turning down' : 'Is it still never?'} className={cn('flex flex-col gap-1 rounded-lg border bg-secondary p-1.5', PLACE)}>
      <p role="status" className="line-clamp-3 text-sm leading-snug font-semibold break-words">
        {'offer' in shown ? lineWords(shown as Offered) : 'doubt' in shown ? doubtWords(shown as Doubted) : keepingWords(shown as Keeping)}
      </p>
      {/* On a low phone they would push the answers to the card off the page */}
      {'posters' in shown && (
        <div className="flex gap-1.5 max-[899px]:[@media(max-height:740px)]:hidden">
          {shown.posters.map((source, index) => (
            <Poster key={source} src={source} name={shown.titles[index] ?? ''} className="aspect-2/3 h-14 object-cover" />
          ))}
        </div>
      )}
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <div role="group" aria-label="Your answer to this" className="grid auto-cols-fr grid-flow-col gap-2">
        {'offer' in shown && button('never', 'Never')}
        {'doubt' in shown && button('still', 'Still never')}
        {button('less', 'Less of this')}
        {'offer' in shown ? button('keep', 'No, keep asking') : button('back', 'Take it back')}
      </div>
    </section>
  );
}
