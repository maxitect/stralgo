import type { whoSavedSchema, whoSchema } from '@schema/who';
import { type ReactNode, useLayoutEffect, useRef, useState } from 'react';
import type { z } from 'zod';
import { Loading } from '@/components/load';
import { Notice } from '@/components/notice';
import { Poster } from '@/components/poster';
import { Button } from '@/components/ui/button';
import { postJson, type Sent } from '@/lib/api';
import { useLoad } from '@/lib/use-load';
import { cn } from '@/lib/utils';
import { ON_SCALE, SCALE, SEEN } from '../deck/seen';
import { useShown } from '../deck/use-shown';
import { FactLines } from '../title/fact-lines';
import { ImdbName } from '../title/imdb-name';
import { TitleName, TitlePicture } from '../title/links';
import { useOpenTitle } from '../title/openable';
import { AnswerButtons } from './answer-buttons';
import { bringBack, isPutOff, putOff } from './later';
import { notWatched, undoNotWatched } from './not-watched';
import { answered, names, type Person, ratingsStay, whoQuestion, withGuess } from './options';

type Reply = z.infer<typeof whoSchema>;
type Item = Reply['questions'][number];
/** `who else` follows "I didn't watch this" on a title nobody else is on. */
type Step = { at: number; ask: 'who' | 'how' | 'who else'; others?: Person[] };
type Said = { text: string; bad?: boolean; undo?: () => Promise<Sent<unknown>>; back?: Step };

const phone = () => localStorage;
const BECAUSE = {
  weekday_day: 'Likeliest on a weekday in the daytime',
  weekday_evening: 'Likeliest on a weekday evening',
  weekend: 'Likeliest at the weekend',
};

const facts = ({ type, year, played, marked, left }: Item) =>
  [
    `${[type === 'series' ? 'Series' : 'Film', year].filter(Boolean).join(', ')}.`,
    played && `Played ${played}.`,
    marked && 'Marked as watched in Stremio.',
    left && 'Stopped part way.',
  ]
    .filter(Boolean)
    .join(' ');

type Props = {
  reply: Pick<Reply, 'now' | 'viewers' | 'questions'>;
  /** Whose page it is, if anyone's. */
  slug: string | undefined;
  /** In the notification centre, where each question is an item of a list: what stands beside its title. */
  aside?: ReactNode;
};

/** Questions, one at a time. */
export function Visit({ reply, slug, aside }: Props) {
  const inList = aside !== undefined;
  const Title = inList ? 'h2' : 'h1';
  const items = reply.questions;
  const first = (at: number): Step => ({ at, ask: items[at]?.ask ?? 'who' });
  const [step, setStep] = useState(() => first(0));
  const [said, setSaid] = useState<Said>();
  const [busy, setBusy] = useState(false);
  // Times are the server's, and each is later than the one before, so that an undo is never outranked
  const [clock] = useState(() => {
    const offset = reply.now - Date.now();
    let last = 0;
    return () => (last = Math.max(Date.now() + offset, last + 1));
  });
  const item = items[step.at];
  const { heading, tap } = useShown(item && `${item.id}:${step.ask}`);
  const title = useOpenTitle();

  // The next question starts at its top, with the line that says what became of the last
  const atStart = useRef(step);
  useLayoutEffect(() => {
    if (!inList && step !== atStart.current) window.scrollTo(0, 0);
  }, [inList, step]);

  const move = (to: Step, saved: Omit<Said, 'back'>) => {
    setSaid({ ...saved, back: step });
    setStep(to);
  };
  const next = () => first(step.at + 1);

  async function send<T>(request: () => Promise<Sent<T>>, then: (data: T) => void) {
    setBusy(true);
    const sent = await request();
    setBusy(false);
    if (sent.ok) then(sent.data);
    else setSaid((last) => ({ ...last, text: sent.error, bad: true }));
  }

  const undo = () =>
    said?.undo &&
    send(said.undo, () => {
      setStep(said.back!);
      setSaid(undefined);
    });

  const whoWatched = (chosen: string[]) =>
    send(
      () => postJson<z.infer<typeof whoSavedSchema>>('/api/who', { title: item!.id, viewers: answered(chosen) }),
      ({ saved, viewers, stays }) => {
        const who = names(reply.viewers.filter((one) => viewers.includes(one.slug)).map(({ name }) => name)) || 'nobody';
        if (!saved) return move(next(), { text: `Already answered: ${who} watched it.` });
        const rate = slug && viewers.includes(slug) && !item!.rated && !item!.known.includes(slug) && item!.over;
        // It is on the screen, so the bell need not count it
        if (inList && rate) void postJson('/api/notifications/read', { ids: [`how:${item!.id}`] });
        move(rate ? { at: step.at, ask: 'how' } : next(), {
          text: [`Saved: ${who} watched it.`, ratingsStay(reply.viewers, stays)].filter(Boolean).join(' '),
          undo: () => postJson('/api/who/undo', { title: item!.id }),
        });
      },
    );

  const rate = (opinion: string, text: string) => {
    const answer = (value: string | null) => postJson(`/api/rate/${slug}`, { title: item!.id, opinion: value, at: clock(), everyLevel: true });
    return send(
      () => answer(opinion),
      () => move(next(), { text, undo: () => answer(null) }),
    );
  };

  const didNotWatch = (instead?: string[]) =>
    send(
      () => notWatched(slug!, item!.id, instead),
      ({ others, stays }) => {
        if (others) return setStep({ at: step.at, ask: 'who else', others });
        const id = item!.id;
        const text = instead?.length === 0 ? `Saved: nobody watched it. ${ratingsStay(reply.viewers, stays)}`.trim() : 'Saved: you didn’t watch it.';
        move(next(), { text, undo: () => undoNotWatched(slug!, id) });
      },
    );

  const later = () => {
    const id = item!.id;
    putOff(phone, id);
    move(next(), {
      text: 'Put off. It comes back later.',
      undo: async () => {
        bringBack(phone, id);
        return { ok: true, data: undefined };
      },
    });
  };

  // One question alone names its title with the way to IMDb
  const named = (text: string, at: number) => {
    if (inList || at < 0) return text;
    return (
      <>
        {text.slice(0, at)}
        <ImdbName id={item!.id} name={item!.name} inline />
        {text.slice(at + item!.name.length)}
      </>
    );
  };

  const stage = (words: string, about: string) => {
    const poster = (
      <Poster
        key={item!.id}
        src={item!.poster}
        name={item!.name}
        className={cn(
          'shrink-0',
          inList ? 'h-24 w-16' : 'aspect-2/3 min-[900px]:h-auto min-[900px]:w-[min(18rem,50%)]',
          // With the line about the last question above, or lines of the page, the picture gives way on a low window
          !inList &&
            (said
              ? 'h-[clamp(var(--least,8rem),calc(100dvh-33rem-var(--above,0rem)),13.5rem)]'
              : 'h-[clamp(var(--least,13.5rem),calc(100dvh-29.75rem-var(--above,0rem)),13.5rem)]'),
        )}
      />
    );
    return (
    <>
      {!inList && (
        <div role="img" aria-label={`Question ${step.at + 1} of ${items.length}`} className="flex items-center gap-1.5">
          {items.map(({ id }, i) => (
            <i key={id} className={`h-1.5 w-6 rounded-full ${i <= step.at ? 'bg-viewer' : 'bg-border'}`} />
          ))}
        </div>
      )}
      <div className={cn('flex gap-4', !inList && 'items-end')}>
        {inList ? <TitlePicture open={() => title.open(item!.id)}>{poster}</TitlePicture> : poster}
        <div className="min-w-0 flex-1">
          <Title
            ref={heading}
            tabIndex={-1}
            className={cn(
              'break-words',
              !inList && 'min-[1200px]:text-[2.5rem]',
              // A long name leaves room for the answers on a low window
              !inList && words.length > 50 && '[@media(max-height:700px)]:text-xl',
            )}
          >
            {inList ? <TitleName name={words} open={() => title.open(item!.id)} /> : named(words, step.ask === 'how' ? -1 : words.lastIndexOf(item!.name))}
          </Title>
          <p className="text-muted-foreground">{named(about, step.ask === 'how' ? 0 : -1)}</p>
        </div>
        {aside}
      </div>
      {!inList && (
        <p className={cn('text-sm text-muted-foreground', said ? '[display:var(--facts-after,block)]' : '[display:var(--facts,block)]')}>
          {item!.genres.slice(0, 3).join(', ')}
          <FactLines facts={item!.facts} />
        </p>
      )}
    </>
    );
  };

  const quiet = (text: string, act: () => void) => (
    <Button variant="quiet" disabled={busy} {...tap(act)}>
      {text}
    </Button>
  );

  const question = () => {
    if (!item) {
      if (inList) return null;
      return (
        <>
          <h2 ref={heading} tabIndex={-1}>
            {items.length ? 'That’s all for now.' : 'Nothing to ask.'}
          </h2>
          <p className="text-muted-foreground">New questions appear here after you watch something.</p>
        </>
      );
    }
    if (step.ask === 'how') {
      return (
        <>
          {inList ? stage(`How was ${item.name}?`, facts(item)) : stage('How did you like it?', `${item.name}. ${facts(item)}`)}
          <div className={SCALE}>
            {Object.entries(SEEN).map(([value, text]) => (
              <Button key={value} variant="answer" className={ON_SCALE} disabled={busy} {...tap(() => rate(value, `Saved: ${text}.`))}>
                {text}
              </Button>
            ))}
          </div>
          <div className="flex flex-wrap justify-between">
            {/* Stored as a skip, so that what was played keeps its own weight (SPEC §5.4) */}
            {item.left
              ? quiet('I didn’t finish it', () => rate('skip', 'Saved: you didn’t finish it.'))
              : quiet('Skip', () => rate('skip', 'Skipped.'))}
            {quiet('I didn’t watch this', () => didNotWatch())}
          </div>
        </>
      );
    }
    if (step.ask === 'who else') {
      const others = step.others!;
      const asked = whoQuestion(item.name, { viewers: others, known: [] });
      return (
        <>
          {stage(`Who did watch ${item.name}?`, facts(item))}
          <AnswerButtons
            key={item.id}
            options={asked.options}
            combine={asked.combine}
            three={others.length > 2}
            busy={busy}
            tap={tap}
            choose={didNotWatch}
          >
            {quiet('Cancel', () => setStep({ at: step.at, ask: 'how' }))}
          </AnswerButtons>
        </>
      );
    }
    const asked = whoQuestion(item.name, { viewers: reply.viewers, known: item.known, me: slug });
    const likeliest = item.known.length ? undefined : withGuess(asked.options, item.guess.viewers, reply.viewers);
    const because = item.guess.when ? BECAUSE[item.guess.when] : 'Until we know your habits';
    return (
      <>
        {stage(asked.heading, [facts(item), asked.why].filter(Boolean).join(' '))}
        <AnswerButtons
          key={item.id}
          options={likeliest?.rest ?? asked.options}
          guess={likeliest && { ...likeliest.guess, because }}
          combine={asked.combine}
          known={item.known}
          three={reply.viewers.length > 2}
          busy={busy}
          tap={tap}
          choose={whoWatched}
        >
          {!inList && quiet('Ask me later', later)}
        </AnswerButtons>
      </>
    );
  };

  return (
    <section aria-label={inList ? items[0]!.name : 'Questions'} className="flex flex-col gap-[var(--gap,0.875rem)]">
      {inList && !item && (
        <h2 ref={heading} tabIndex={-1} className="break-words">
          {items[0]!.name}
        </h2>
      )}
      {said && (
        <Notice
          bad={said.bad}
          action={
            said.undo && (
              <Button variant="quiet" disabled={busy} onClick={undo}>
                Undo
              </Button>
            )
          }
        >
          {said.text}
        </Notice>
      )}
      {question()}
      {title.sheet}
    </section>
  );
}

/** The questions of one visit to the home page. */
function Asked({ reply, slug }: { reply: Reply; slug: string | undefined }) {
  const [questions] = useState(() => reply.questions.filter(({ id }) => !isPutOff(phone, id)).slice(0, reply.perVisit));
  return <Visit reply={{ ...reply, questions }} slug={slug} />;
}

/** "Who watched this?" on the home page (SPEC §5.4). */
export function WhoQuestions({ slug }: { slug: string | undefined }) {
  const { data, failed, reload } = useLoad<Reply>(slug ? `/api/who/${slug}` : '/api/who');
  return data ? <Asked reply={data} slug={slug} /> : <Loading failed={failed} retry={reload} />;
}
