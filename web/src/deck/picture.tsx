import { useState } from 'react';
import { Poster } from '@/components/poster';
import { useWideWindow, wideWindow } from '@/lib/use-wide-window';
import { preload } from './preload';

type Pictured = { name: string; poster: string; art: string };

// Known before the card is shown, so that its poster shows at once and the art is not asked for again
const withoutArt = new WeakSet<Pictured>();

/** The picture the card is to show, and the poster of one whose art fails. */
export function preloadPicture(card: Pictured) {
  if (wideWindow.matches) return preload(card, [card.poster]);
  preload(card, [card.art], () => {
    withoutArt.add(card);
    preload(card, [card.poster]);
  });
}

/**
 * What a card about one title shows. On a phone, art from edge to edge and no taller than wide, since more would cut
 * away most of it, or the poster of a title that has none. In a wide window the poster, cut to its frame so that the
 * corners are round.
 */
export function Picture({ card }: { card: Pictured }) {
  const wide = useWideWindow();
  const [noArt, setNoArt] = useState(() => withoutArt.has(card));
  if (wide || noArt) {
    return (
      <Poster
        src={card.poster}
        name={card.name}
        className="absolute inset-0 size-full overflow-hidden min-[900px]:m-auto min-[900px]:aspect-2/3 min-[900px]:h-auto min-[900px]:w-[min(100cqw,100cqh*2/3)] min-[900px]:object-cover"
      />
    );
  }
  return (
    <img
      referrerPolicy="no-referrer"
      src={card.art}
      alt={card.name}
      onError={() => setNoArt(true)}
      className="absolute bottom-0 -left-4 aspect-square max-h-full w-[calc(100%+2rem)] max-w-none object-cover object-[50%_25%] min-[30rem]:rounded-md"
    />
  );
}
