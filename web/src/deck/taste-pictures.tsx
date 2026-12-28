import { useState } from 'react';
import { Poster } from '@/components/poster';
import { preload } from './preload';

type Pictured = { name: string; titles: string[]; posters: string[]; photo?: string };

// The room is at least three quarters as high as it is wide: a second row of posters fits. The classes below say the same
const fitsTwoRows = (room: HTMLElement) => room.clientHeight >= 0.75 * room.clientWidth;
// Where pictures stand, as last drawn: what is loaded ahead goes by it
let room: HTMLElement | null = null;
const measured = (element: HTMLElement | null) => void (room = element ?? room);

// Known before the card is shown, so that the posters show at once and the photo is not asked for again
const withoutPhoto = new WeakSet<Pictured>();

// A room not drawn has no size: a wide window before its first card, where six fit
const shownPosters = ({ posters }: Pictured) => posters.slice(0, !room?.clientWidth || fitsTwoRows(room) ? 6 : 3);

/** The photo or the posters the card is to show. */
export function preloadTastes(card: Pictured) {
  if (!card.photo) return preload(card, shownPosters(card));
  preload(card, [card.photo], () => {
    withoutPhoto.add(card);
    preload(card, shownPosters(card));
  });
}

/** Up to six posters, in one row or two as the height allows. Four stand two by two, five as three and two. */
function Posters({ card }: { card: Pictured }) {
  const two = card.posters.length > 3;
  return (
    <div className="flex size-full items-end justify-center min-[900px]:items-center min-[900px]:justify-end">
      <div
        style={{ '--two': card.posters.length === 4 ? 2 : 3 } as React.CSSProperties}
        className={`flex w-[calc(var(--w)*var(--per)+(var(--per)-1)*0.625rem)] shrink-0 flex-wrap justify-center gap-2.5 [--per:3] [--w:min((100cqw-1.25rem)/3,100cqh*2/3)] ${two ? '[@container(max-aspect-ratio:4/3)]:[--per:var(--two)] [@container(max-aspect-ratio:4/3)]:[--w:min((100cqw-1.25rem)/3,(100cqh-0.625rem)/3)]' : ''}`}
      >
        {card.posters.map((source, index) => (
          <Poster
            key={source}
            src={source}
            name={card.titles[index] ?? ''}
            className={`aspect-2/3 w-(--w) object-cover ${index < 3 ? '' : 'hidden [@container(max-aspect-ratio:4/3)]:grid'}`}
          />
        ))}
      </div>
    </div>
  );
}

/**
 * What a card of _Tastes_ shows: the photo of a person known by face, or else posters. On a phone the photo goes from
 * edge to edge and no taller than wide, as the art on _Rate_. Where the room is low it is narrower, so that a portrait
 * is never cut to less than the face.
 */
export function TastePictures({ card }: { card?: Pictured }) {
  const [failed, setFailed] = useState(() => !!card && withoutPhoto.has(card));
  return (
    <div ref={measured} className="absolute inset-0 @container-size">
      {card?.photo && !failed ? (
        <img
          referrerPolicy="no-referrer"
          src={card.photo}
          alt={card.name}
          onError={() => setFailed(true)}
          className="absolute bottom-0 left-1/2 aspect-square max-h-full w-[calc(100cqw+2rem)] max-w-none -translate-x-1/2 object-cover object-[50%_28%] max-[899px]:[@container(min-aspect-ratio:5/4)]:w-[110cqh] max-[899px]:[@container(min-aspect-ratio:5/4)]:rounded-md min-[30rem]:rounded-md min-[900px]:inset-0 min-[900px]:m-auto min-[900px]:aspect-2/3 min-[900px]:w-[min(100cqw,100cqh*2/3)] min-[900px]:translate-x-0"
        />
      ) : (
        card && <Posters card={card} />
      )}
    </div>
  );
}
