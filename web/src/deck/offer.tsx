import type { tasteAnswerSchema, tasteCardSchema, tasteOfferedSchema, tasteOfferSchema } from '@schema/tastes';
import { useEffect, useRef, useState } from 'react';
import type { z } from 'zod';
import { Notice } from '@/components/notice';
import { Poster } from '@/components/poster';
import { Button } from '@/components/ui/button';
import { getJson, postJson } from '@/lib/api';

type TasteCard = z.infer<typeof tasteCardSchema>;
/** What the viewer keeps turning down, and may have kept out (SPEC §8.3). */
export type Offered = TasteCard & { offer: NonNullable<TasteCard['offer']> };
export const isOffered = (card: TasteCard | undefined): card is Offered => card?.offer !== undefined;

export const offerWords = ({ name, offer: { refused, asked } }: Offered) =>
  `You turned down ${refused} of the ${asked} you answered in “${name}”. Keep them out?`;
export const neverWords = ({ offer: { keepsOut } }: Offered) =>
  `“Never” keeps ${keepsOut} titles out of your rows. You won’t be asked about them again.`;

const SAID = {
  never: (name: string) => `“${name}” is kept out. You won’t be asked about it again.`,
  less: (name: string) => `There will be less of “${name}” in your rows.`,
  keep: () => 'We’ll keep asking.',
};
type OfferAnswer = keyof typeof SAID;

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
    /** Another card was answered. `room`: nothing else stands in the place of the offer. */
    next(room: boolean) {
      setShown(room ? waiting : undefined);
      setSaid(undefined);
      setError(undefined);
      if (!room || !waiting) return;
      setWaiting(undefined);
      offerShown(slug, waiting.id, 'rate');
    },
    answer: (answer: OfferAnswer) => shown && void send(shown, answer),
    undo: () => shown && void send(shown, null),
  };
}

export function OfferLine({ offer }: { offer: ReturnType<typeof useOffer> }) {
  const { shown, said, busy, error } = offer;
  if (!shown) return null;
  if (said) return <Notice bad={!!error}>{error ?? SAID[said](shown.name)}</Notice>;
  const button = (answer: OfferAnswer, label: string) => (
    <Button type="button" variant="outline" data-offer={answer} disabled={busy} className="h-auto min-h-11 px-1 leading-tight whitespace-normal max-[389px]:text-[0.8rem]" onClick={() => offer.answer(answer)}>
      {label}
    </Button>
  );
  return (
    <section aria-label="What you keep turning down" className="flex flex-col gap-1.5 rounded-lg border bg-secondary p-2">
      <p role="status" className="line-clamp-3 text-sm leading-snug font-semibold break-words">
        {offerWords(shown)}
      </p>
      {/* On a low phone they would push the answers to the card off the page */}
      <div className="flex gap-1.5 max-[899px]:[@media(max-height:740px)]:hidden">
        {shown.posters.map((source, index) => (
          <Poster key={source} src={source} name={shown.titles[index] ?? ''} className="aspect-2/3 h-14 object-cover" />
        ))}
      </div>
      <p className="text-xs leading-snug text-muted-foreground">“Never” takes out {shown.offer.keepsOut} titles and stops the questions.</p>
      {error && <p role="alert" className="text-sm text-destructive">{error}</p>}
      <div role="group" aria-label="Your answer to this" className="grid grid-cols-3 gap-2">
        {button('never', 'Never')}
        {button('less', 'Less of this')}
        {button('keep', 'No, keep asking')}
      </div>
    </section>
  );
}
