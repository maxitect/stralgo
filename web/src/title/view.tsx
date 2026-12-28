import { useCallback, useState } from 'react';
import { WatchTitle } from '@/components/put-on-tv';
import { Button } from '@/components/ui/button';
import { usePicked } from '@/lib/use-picked';
import { usePlaced } from '../category/place';
import type { Deck, Listed } from '../deck/deck';
import { Card, DeckMain, Dock, Foot } from '../deck/layout';
import { Picture } from '../deck/picture';
import { facts, given, note, type RateCard, RateAnswers, watched } from '../deck/rate-answers';
import { useShown } from '../deck/use-shown';
import { TitleCategories } from './categories';
import { FactLines } from './fact-lines';
import { ImdbName } from './imdb-name';
import { Why } from './why';

type Props = {
  card: Listed<RateCard>;
  deck: Deck<RateCard>;
  /** Gives the answer, or with nothing takes it back. */
  answer: (value: string | undefined) => void;
};

/** A title's own card: that of Rate, with the answer the viewer gave before (SPEC §8.3). */
export function TitleView({ card, deck, answer }: Props) {
  const { heading, tap } = useShown(card.id);
  // Told to a screen reader, and seen by one who wonders whether the tap was taken
  const [said, setSaid] = useState(false);
  const choose = (value: string | undefined) => {
    setSaid(!!value);
    answer(value);
  };
  const picked = usePicked();
  const unwanted = () => {
    if (!picked) return 'Wouldn’t watch it.';
    // No answer takes a title out of the household's own row (SPEC §2.3)
    const stays = picked.on && picked.items.some(({ titleId }) => titleId === card.id);
    return stays ? `Wouldn’t watch it. It stays in “${picked.name}”, which is the household’s.` : 'Wouldn’t watch it, so it leaves the rows.';
  };
  // An answer that takes it out of the rows stands in place of the reason to watch it
  const why = card.current === 'not_interested' ? unwanted() : note(card);
  // Its genres follow what is put right under _Categories_
  const [corrected, setCorrected] = useState<Pick<RateCard, 'id' | 'genres'>>();
  usePlaced(
    useCallback(
      (_, title) => {
        if (title === card.id) deck.one(title).then(({ id, genres }) => setCorrected({ id, genres }), () => {});
      },
      [card.id, deck],
    ),
  );
  const genres = corrected?.id === card.id ? corrected.genres : card.genres;
  return (
    <DeckMain className="[--picture:0px] min-[900px]:[--about:12.5rem]">
      <Card
        outbox={deck.outbox}
        empty={false}
        heading={heading}
        title={<ImdbName id={card.id} name={card.name} className="line-clamp-2" />}
        about={
          <>
            {[`${watched(card)}${facts({ ...card, genres })}`, card.current === card.opinion && given(card)].filter(Boolean).join(' · ')}
            <FactLines facts={card.facts} />
            {/* The picture makes room for a second line */}
            <Why key={card.id} id={card.id} note={why} />
          </>
        }
        posters={<Picture key={card.id} card={card} />}
      />
      <Dock>
        <WatchTitle id={card.id} type={card.type} />
        <RateAnswers card={card} chosen={card.current} heading="I’ve seen it" tap={tap} choose={choose} />
        <Foot
          start={
            <>
              <Button variant="quiet" disabled={!card.current} {...tap(() => choose(undefined))}>
                Take back
              </Button>
              <Button
                variant="quiet"
                data-answer="skip"
                aria-pressed={card.current ? card.current === 'skip' : undefined}
                className="aria-pressed:bg-primary aria-pressed:!px-3 aria-pressed:text-primary-foreground aria-pressed:no-underline"
                {...tap(() => choose('skip'))}
              >
                Skip
              </Button>
            </>
          }
          end={<TitleCategories id={card.id} />}
        />
        <p role="status" className="sr-only">
          {said ? 'Answer saved.' : ''}
        </p>
      </Dock>
    </DeckMain>
  );
}
