import { useContext, useState } from 'react';
import { Button } from '@/components/ui/button';
import type { Deck, Listed } from '../deck/deck';
import { Card, DeckMain, Dock, Foot } from '../deck/layout';
import { Picture } from '../deck/picture';
import { facts, given, type RateCard, RateAnswers, watched } from '../deck/rate-answers';
import { SEEN } from '../deck/seen';
import { useShown } from '../deck/use-shown';
import { FactLines } from './fact-lines';
import { ImdbName } from './imdb-name';
import { TitleViewer } from './viewer';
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
  const { account } = useContext(TitleViewer);
  // Told to a screen reader, and seen by one who wonders whether the tap was taken
  const [said, setSaid] = useState(false);
  const choose = (value: string | undefined) => {
    setSaid(!!value);
    answer(value);
  };
  const seen = card.current && card.current in SEEN;
  return (
    <DeckMain className="[--picture:2.25rem] min-[900px]:[--about:12.5rem]">
      <Card
        outbox={deck.outbox}
        empty={false}
        heading={heading}
        title={<ImdbName id={card.id} name={card.name} className="line-clamp-2" />}
        about={
          <>
            {[`${watched(card)}${facts(card)}`, card.current === card.opinion && given(card)].filter(Boolean).join(' · ')}
            <FactLines facts={card.facts} />
            {/* The picture makes room for a second line */}
            <Why key={card.id} id={card.id} note={seen ? 'Seen, so it is not recommended.' : card.note} />
          </>
        }
        posters={<Picture key={card.id} card={card} />}
      />
      <Dock>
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
                {...tap(() => choose('skip'))}
              >
                Skip
              </Button>
            </>
          }
          end={
            !account && (
              <Button variant="quiet" asChild>
                <a href={`/dismiss?${new URLSearchParams({ q: card.name })}`}>Not for me</a>
              </Button>
            )
          }
        />
        <p role="status" className="sr-only">
          {said ? 'Answer saved.' : ''}
        </p>
      </Dock>
    </DeckMain>
  );
}
