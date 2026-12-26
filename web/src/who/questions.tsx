import type { whoSavedSchema, whoSchema } from '@schema/who';
import { useState } from 'react';
import type { z } from 'zod';
import { Loading } from '@/components/load';
import { Notice } from '@/components/notice';
import { Poster } from '@/components/poster';
import { Button } from '@/components/ui/button';
import { postJson, type Sent } from '@/lib/api';
import { useLoad } from '@/lib/use-load';
import { useShown } from '../deck/use-shown';
import { AnswerButtons } from './answer-buttons';
import { bringBack, isPutOff, putOff } from './later';
import { notWatched, undoNotWatched } from './not-watched';
import { names, type Person, whoQuestion, withGuess } from './options';

type Reply = z.infer<typeof whoSchema>;
type Item = Reply['questions'][number];
/** `who else` follows "I didn't watch this" on a title nobody else is on. */
type Step = { at: number; ask: 'who' | 'how' | 'who else'; others?: Person[] };
type Said = { text: string; bad?: boolean; undo?: () => Promise<Sent<unknown>>; back?: Step };

const phone = () => localStorage;
const RATINGS = { favourite: 'All-time favourite', liked: 'Liked it', disliked: 'Didn’t like it' };
const BECAUSE = {
  weekday_day: 'Likeliest on a weekday in the daytime',
  weekday_evening: 'Likeliest on a weekday evening',
  weekend: 'Likeliest at the weekend',
};

const facts = ({ type, year, played }: Item) =>
  [`${[type === 'series' ? 'Series' : 'Film', year].filter(Boolean).join(', ')}.`, played && `Played ${played}.`]
    .filter(Boolean)
    .join(' ');

/** The questions of one visit: `slug` is whose page it is, if anyone's. */
function Visit({ reply, slug }: { reply: Reply; slug: string | undefined }) {
  const [items] = useState(() => reply.questions.filter(({ id }) => !isPutOff(phone, id)).slice(0, reply.perVisit));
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
      () => postJson<z.infer<typeof whoSavedSchema>>('/api/who', { title: item!.id, viewers: chosen }),
      ({ saved, viewers }) => {
        const who = names(reply.viewers.filter((one) => viewers.includes(one.slug)).map(({ name }) => name));
        if (!saved) return move(next(), { text: `Already answered: ${who} watched it.` });
        const rate = slug && viewers.includes(slug) && !item!.rated && !item!.known.includes(slug);
        move(rate ? { at: step.at, ask: 'how' } : next(), {
          text: `Saved: ${who} watched it.`,
          undo: () => postJson('/api/who/undo', { title: item!.id }),
        });
      },
    );

  const rate = (opinion: string, text: string) => {
    const answer = (value: string | null) => postJson(`/api/rate/${slug}`, { title: item!.id, opinion: value, at: clock() });
    return send(
      () => answer(opinion),
      () => move(next(), { text, undo: () => answer(null) }),
    );
  };

  const didNotWatch = (instead?: string[]) =>
    send(
      () => notWatched(slug!, item!.id, instead),
      ({ others }) => {
        if (others) return setStep({ at: step.at, ask: 'who else', others });
        const id = item!.id;
        move(next(), { text: 'Saved: you didn’t watch it.', undo: () => undoNotWatched(slug!, id) });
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

  const stage = (title: string, about: string) => (
    <>
      <div role="img" aria-label={`Question ${step.at + 1} of ${items.length}`} className="flex items-center gap-1.5">
        {items.map(({ id }, i) => (
          <i key={id} className={`h-1.5 w-6 rounded-full ${i <= step.at ? 'bg-viewer' : 'bg-border'}`} />
        ))}
      </div>
      <div className="flex items-end gap-4">
        <Poster
          key={item!.id}
          src={item!.poster}
          name={item!.name}
          className="h-54 w-36 shrink-0 min-[900px]:aspect-2/3 min-[900px]:h-auto min-[900px]:w-[min(18rem,50%)]"
        />
        <div className="min-w-0">
          <h1 ref={heading} tabIndex={-1} className="break-words min-[1200px]:text-[2.5rem]">
            {title}
          </h1>
          <p className="text-muted-foreground">{about}</p>
        </div>
      </div>
    </>
  );

  const quiet = (text: string, act: () => void) => (
    <Button variant="quiet" disabled={busy} {...tap(act)}>
      {text}
    </Button>
  );

  const question = () => {
    if (!item) {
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
          {stage('How did you like it?', `${item.name}. ${facts(item)}`)}
          <div className="grid gap-2.5">
            {Object.entries(RATINGS).map(([value, text]) => (
              <Button key={value} variant="answer" disabled={busy} {...tap(() => rate(value, `Saved: ${text}.`))}>
                {text}
              </Button>
            ))}
          </div>
          <div className="flex flex-wrap justify-between">
            {quiet('Skip', () => rate('skip', 'Skipped.'))}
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
          />
          <div className="flex">{quiet('Cancel', () => setStep({ at: step.at, ask: 'how' }))}</div>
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
        />
        <div className="flex">{quiet('Ask me later', later)}</div>
      </>
    );
  };

  return (
    <section aria-label="Questions" className="flex flex-col gap-3.5">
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
    </section>
  );
}

/** "Who watched this?" on the home page (SPEC §5.4). */
export function WhoQuestions({ slug }: { slug: string | undefined }) {
  const { data, failed, reload } = useLoad<Reply>(slug ? `/api/who/${slug}` : '/api/who');
  return data ? <Visit reply={data} slug={slug} /> : <Loading failed={failed} retry={reload} />;
}
