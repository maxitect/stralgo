import type { tasteAnswerSchema, tasteCardSchema, tasteOfferedSchema, tasteOfferSchema } from '@schema/tastes';
import { useEffect, useRef, useState } from 'react';
import type { z } from 'zod';
import { Notice } from '@/components/notice';
import { Poster } from '@/components/poster';
import { Button } from '@/components/ui/button';
import { getJson, postJson } from '@/lib/api';
import { cn } from '@/lib/utils';

type TasteCard = z.infer<typeof tasteCardSchema>;
/** What the viewer keeps turning down, and may have kept out (SPEC §8.3). */
export type Offered = TasteCard & { offer: NonNullable<TasteCard['offer']> };
export const isOffered = (card: TasteCard | undefined): card is Offered => card?.offer !== undefined;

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
};
type OfferAnswer = keyof typeof SAID;

// On a lower or narrower phone the line would push the answers to the card under another finger. `Tastes` has it there
const ROOM = '(min-width: 360px) and (min-height: 640px), (min-width: 900px)';
// In a wide window it lies on the foot of the picture, or by itself where there is no card, and moves nothing
const PLACE =
  'min-[900px]:absolute min-[900px]:right-full min-[900px]:bottom-0 min-[900px]:mr-8 min-[900px]:w-(--panel) min-[1200px]:mr-12 min-[900px]:[[data-empty]~*>&]:static min-[900px]:[[data-empty]~*>&]:mr-0 min-[900px]:[[data-empty]~*>&]:w-auto';

/** Tells the server that a page showed it, so that it is not told again that day. */
export const offerShown = (slug: string, subject: string, page: z.infer<typeof tasteOfferedSchema>['page']) =>
  void postJson(`/api/tastes/${slug}/offer`, { subject, page });

/** The offer of `Rate`, which stands between two cards: `next` brings it once, and after that puts it away. */
export function useOffer(slug: string, onChange: () => void) {
  const [waiting, setWaiting] = useState<Offered>();
  const [shown, setShown] = useState<Offered>();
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
        if (!gone && isOffered(card)) setWaiting(card);
      },
      () => {},
    );
    return () => void (gone = true);
  }, [slug]);

  async function send(card: Offered, answer: OfferAnswer | null) {
    if (busy) return;
    setBusy(true);
    setError(undefined);
    const { offset, last } = clock.current;
    const at = Math.max(Date.now() + offset, last + 1);
    clock.current.last = at;
    const sent = await postJson(`/api/tastes/${slug}`, { subject: card.id, answer, at, everyLevel: true } satisfies z.input<typeof tasteAnswerSchema>);
    setBusy(false);
    if (!sent.ok) return setError(sent.error);
    setSaid(answer ?? undefined);
    onChange();
  }

  return {
    shown,
    said,
    busy,
    error,
    /** Another card was answered. `room`: nothing else stands in the place of the offer. `loved`: it may be of the group. */
    next(room: boolean, loved = false) {
      if (loved) setWaiting(undefined);
      const now = room && !loved && matchMedia(ROOM).matches ? waiting : undefined;
      setShown(now);
      setSaid(undefined);
      setError(undefined);
      if (!now) return;
      setWaiting(undefined);
      offerShown(slug, now.id, 'rate');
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
    <section aria-label="What you keep turning down" className={cn('flex flex-col gap-1 rounded-lg border bg-secondary p-1.5', PLACE)}>
      <p role="status" className="line-clamp-3 text-sm leading-snug font-semibold break-words">
        {lineWords(shown)}
      </p>
      {/* On a low phone they would push the answers to the card off the page */}
      <div className="flex gap-1.5 max-[899px]:[@media(max-height:740px)]:hidden">
        {shown.posters.map((source, index) => (
          <Poster key={source} src={source} name={shown.titles[index] ?? ''} className="aspect-2/3 h-14 object-cover" />
        ))}
      </div>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <div role="group" aria-label="Your answer to this" className="grid grid-cols-3 gap-2">
        {button('never', 'Never')}
        {button('less', 'Less of this')}
        {button('keep', 'No, keep asking')}
      </div>
    </section>
  );
}
