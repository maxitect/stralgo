import type { rateLists } from '@schema/rate';
import { useEffect, useState } from 'react';
import { Notice } from '@/components/notice';
import { PutOnTv } from '@/components/put-on-tv';
import { Button } from '@/components/ui/button';
import { postJson } from '@/lib/api';
import { cn } from '@/lib/utils';
import { Answers } from '../deck/answers-sheet';
import { AGAIN } from '../deck/deck';
import { Find } from '../deck/find';
import { Card, DeckMain, Dock, Foot, Lists } from '../deck/layout';
import { keepingWords, OfferLine, useOffer } from '../deck/offer';
import { Picture, preloadPicture } from '../deck/picture';
import { allows, describeAnswer, describeResult, facts, LABELS, type RateCard, RateAnswers, raters, UNSEEN } from '../deck/rate-answers';
import { SEEN } from '../deck/seen';
import { checkWords, isCheck, StillNever, undoNever } from '../deck/still-never';
import { togetherWords } from '../deck/together';
import { useDeck } from '../deck/use-deck';
import { useShown } from '../deck/use-shown';
import { FactLines } from '../title/fact-lines';
import { ImdbName } from '../title/imdb-name';
import { LoadedTitle } from '../title/loaded';
import { TitleView } from '../title/view';
import { NOTHING } from '../search/groups';
import { AskWho } from '../who/ask-who';
import { undoNotWatched } from '../who/not-watched';
import { NotWatched } from '../who/not-watched-button';

const LISTS = ['discover', 'library', AGAIN] satisfies typeof rateLists;
const TABS = { discover: 'Discover', library: 'From the library' };

const WAITING = {
  end: ['You have rated everything we had to ask.', 'More titles arrive as the catalogue grows.'],
  offline: ['Can’t reach the server', 'Trying again.'],
  loading: ['Loading…', ' '],
} as const;

export default function RatePage({ slug }: { slug: string }) {
  const deck = useDeck<RateCard>({ kind: 'rate', slug, lists: LISTS, prepare: preloadPicture });
  const card = deck.card();
  const { heading, tap } = useShown(card?.id);
  const count = deck.count();
  const left = deck.left(AGAIN);
  const tabs = left ? { ...TABS, [AGAIN]: `Look again (${left})` } : TABS;
  const earlier = card?.earlier;
  const check = isCheck(card) ? card : undefined;
  const checkedId = check?.id;
  useEffect(() => {
    if (checkedId) void postJson(`/api/rate/${slug}/check`, { title: checkedId });
  }, [slug, checkedId]);
  const reason = card?.marked ? 'Marked as watched in Stremio. ' : check ? checkWords(check) : '';
  const waiting = deck.waiting();
  const [title, about] = card
    ? [card.name, `${reason}${raters(card)}${facts(card)}`]
    : waiting === 'end' && deck.list() === 'library'
      ? ['Nothing left to ask from the library.', deck.has('discover') ? 'Discover has more.' : ' ']
      : WAITING[waiting];
  const said = deck.said();
  const together = said && `${said.name}: ${togetherWords(said.opinion, said.others)}`;
  const [asking, setAsking] = useState<RateCard>();
  // Offered after “I’d watch it” until the next answer, and passed over by giving one
  const [offer, setOffer] = useState<RateCard>();
  // What they keep turning down, once between two cards. What was held of it leaves the queue with a “Never”
  const pattern = useOffer(slug, deck.refresh);
  // "Not seen" is also an answer to "did you watch this?", and where nobody has said who did, it asks
  const answered = (one: RateCard, answer: string) => {
    if (answer in UNSEEN && one.watchedBy?.length === 0) setAsking(one);
  };

  // Beside the two unseen answers it takes no height of its own from the card
  const notWatched = card?.played && !card.watchedBy?.length && (card.marked || deck.list() === 'library') && (
    <NotWatched
      key={card.id}
      slug={slug}
      card={card}
      done={() => deck.drop(card.id, () => undoNotWatched(slug, card.id))}
    />
  );

  const stillNever = check && (
    <StillNever
      key={check.id}
      slug={slug}
      card={check}
      done={() => {
        deck.drop(check.id, () => undoNever(slug, check.check.id));
        setOffer(undefined);
        pattern.settled(check.check.id);
        pattern.next(false);
      }}
    />
  );

  return (
    // Room for a long name and the facts, so that the answers stay put. On a low phone the picture gives way
    <DeckMain className={cn(offer || pattern.shown ? '[--picture:0px]' : '[--picture:2.25rem]', 'min-[900px]:[--about:10rem]')}>
      <Lists label="Which titles" lists={tabs} current={deck.list()} choose={deck.choose}>
        <Find
          deck={deck}
          slug={slug}
          title="Search films and series"
          field="Title, person or genre"
          answerField="opinion"
          path={(query) => `search?q=${encodeURIComponent(query)}`}
          labels={LABELS}
          allows={allows}
          describe={describeResult}
          view={(one, set, read) => <TitleView slug={slug} card={one} deck={deck} answer={set} read={read} />}
          onAnswer={answered}
          extra={(one) => <PutOnTv id={one.id} className="mt-1 flex" />}
          empty={NOTHING}
          byDescription
          lookup={{
            subject: 'title',
            labels: { ...SEEN, ...UNSEEN },
            title: (id, answered) => <LoadedTitle id={id} slug={slug} deck={deck} onAnswered={answered} />,
          }}
        />
      </Lists>
      <Card
        outbox={deck.outbox}
        empty={!card}
        heading={heading}
        title={card ? <ImdbName key={card.id} id={card.id} name={title} className="line-clamp-2" /> : title}
        about={
          <>
            {about}
            {card && <FactLines facts={card.facts} more={count === undefined ? undefined : `${count} answered`} />}
          </>
        }
        posters={card && <Picture key={card.id} card={card} />}
      />
      <Dock>
        {deck.undoError() && <Notice bad>{deck.undoError()}</Notice>}
        <OfferLine offer={pattern} />
        {together && !offer && !pattern.shown && <Notice>{together}</Notice>}
        {offer && (
          <div className="flex items-center gap-3">
            <p role={together ? 'status' : undefined} className="line-clamp-2 min-w-0 flex-1 text-sm break-words">
              {isCheck(offer) ? keepingWords({ name: offer.check.name, kept: offer.name }) : (together ?? `You’d watch ${offer.name}.`)}
            </p>
            <PutOnTv key={offer.id} id={offer.id} className="shrink-0" />
          </div>
        )}
        <RateAnswers
          card={card}
          chosen={earlier}
          heading={earlier ? `Does “${SEEN[earlier]}” still fit? Tap it to keep it.` : 'I’ve seen it'}
          tap={tap}
          choose={(value) => {
            deck.answer(value);
            answered(card!, value);
            const wanted = value === 'interested';
            if (wanted && check && pattern.keeps(check)) return setOffer(undefined);
            setOffer(wanted ? card : undefined);
            pattern.next(!wanted, value === 'favourite' || value === 'loved');
          }}
          notWatched={stillNever ?? notWatched}
        />
        <Foot
          start={
            <>
              <Button variant="quiet" disabled={pattern.busy || (!pattern.said && !deck.canUndo())} {...tap(() => {
                if (pattern.said) return pattern.undo();
                setOffer(undefined);
                pattern.next(false);
                deck.undo();
              })}>
                Undo
              </Button>
              <Answers
                deck={deck}
                field="opinion"
                labels={LABELS}
                allows={allows}
                describe={describeAnswer}
                view={(one, set, read) => <TitleView slug={slug} card={one} deck={deck} answer={set} read={read} />}
                onAnswer={answered}
              />
            </>
          }
          // An earlier answer counts until it is looked at, so there is nothing to skip
          end={
            !earlier && (
              <Button variant="quiet" data-answer="skip" disabled={!card} {...tap(() => {
                setOffer(undefined);
                pattern.next(true);
                deck.answer('skip');
              })}>
                Don’t know it, skip
              </Button>
            )
          }
        />
      </Dock>
      {asking && <AskWho key={asking.id} slug={slug} card={asking} deck={deck} close={() => setAsking(undefined)} />}
    </DeckMain>
  );
}
