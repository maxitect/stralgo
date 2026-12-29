import { useCallback, useLayoutEffect, useRef, useState } from 'react';
import { WatchTitle } from '@/components/put-on-tv';
import { Notice } from '@/components/notice';
import { Button } from '@/components/ui/button';
import { usePicked } from '@/lib/use-picked';
import { usePlaced } from '../category/place';
import type { Deck, Listed } from '../deck/deck';
import { Card, DeckMain, Dock, Foot } from '../deck/layout';
import { Picture } from '../deck/picture';
import { facts, given, note, type RateCard, RateAnswers, watched } from '../deck/rate-answers';
import { useShown } from '../deck/use-shown';
import { undoNotWatched } from '../who/not-watched';
import { NotWatched } from '../who/not-watched-button';
import { TitleCategories } from './categories';
import { FactLines } from './fact-lines';
import { ImdbName } from './imdb-name';
import { Why } from './why';

type Props = {
  slug: string;
  card: Listed<RateCard>;
  deck: Deck<RateCard>;
  /** Gives the answer, or with nothing takes it back. */
  answer: (value: string | undefined) => void;
  /** Puts the card as the server now has it. */
  read: (card: Listed<RateCard>) => void;
};

/** A title's own card: that of Rate, with the answer the viewer gave before (SPEC §8.3). */
export function TitleView({ slug, card, deck, answer, read }: Props) {
  const { heading, tap } = useShown(card.id);
  // Told to a screen reader, and seen by one who wonders whether the tap was taken
  const [said, setSaid] = useState(false);
  // The title "I didn't watch this" was last said of here, whose undo then stands where "Take back" does
  const [removed, setRemoved] = useState<string>();
  const [failed, setFailed] = useState<string>();
  const undoable = removed === card.id;
  // The button that said so is gone, and the keyboard's place with it
  useLayoutEffect(() => {
    if (removed) heading.current?.focus();
  }, [removed, heading]);
  // What was chosen since the card was last asked for, which its reply may not know of
  const since = useRef<{ current: string | undefined }>(undefined);
  const choose = (value: string | undefined) => {
    since.current = { current: value };
    setSaid(!!value);
    setRemoved(undefined);
    setFailed(undefined);
    answer(value);
  };
  const moved = () => {
    deck.moved(card.id);
    since.current = undefined;
    deck.one(card.id).then((found) => read({ ...found, ...since.current }), () => {});
  };
  const undo = async () => {
    setFailed(undefined);
    const sent = await undoNotWatched(slug, card.id);
    if (!sent.ok) return setFailed(sent.error);
    setRemoved(undefined);
    // "Take back" may have nothing to take back, and then holds no focus
    heading.current?.focus();
    moved();
  };
  // Theirs to say of a play that counts them in, or of a source's mark (SPEC §5.4), and once: a second would take the undo
  // of the first with it. An answer still on its way would follow it, and stand
  const notWatched = (card.sourceMarked || (card.played && !card.watchedBy)) && !undoable && (
    <NotWatched
      key={card.id}
      slug={slug}
      card={card}
      disabled={deck.outbox.entries.some(({ title }) => title === card.id)}
      done={() => {
        setSaid(false);
        setRemoved(card.id);
        moved();
      }}
    />
  );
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
        {failed && <Notice bad>{failed}</Notice>}
        <RateAnswers
          card={card}
          chosen={card.current}
          heading="I’ve seen it"
          tap={tap}
          choose={choose}
          notWatched={notWatched}
        />
        <Foot
          start={
            <>
              {undoable ? (
                <Button variant="quiet" {...tap(() => void undo())}>
                  Undo
                </Button>
              ) : (
                <Button variant="quiet" disabled={!card.current} {...tap(() => choose(undefined))}>
                  Take back
                </Button>
              )}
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
          {undoable ? 'Saved: you didn’t watch it.' : said ? 'Answer saved.' : ''}
        </p>
      </Dock>
    </DeckMain>
  );
}
