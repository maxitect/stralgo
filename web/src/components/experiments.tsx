import type { askingSchema, checkAskSchema, experimentSchema, experimentsPageSchema, testAskSchema, testStopSchema } from '@schema/experiments';
import { useEffect, useState } from 'react';
import type { z } from 'zod';
import { Loading } from '@/components/load';
import { Notice } from '@/components/notice';
import { Button } from '@/components/ui/button';
import { postJson } from '@/lib/api';
import { useLoad } from '@/lib/use-load';

type Learner = z.infer<typeof experimentSchema>;
type Result = Learner['results'][number];
type Viewer = Result['viewers'][number];

const percent = (share: number) => `${(100 * share).toFixed(1)}%`;

function Figures({ viewer: { name, next, order, alone } }: { viewer: Viewer }) {
  return (
    <div className="flex flex-col gap-1">
      <h4 className="font-semibold">{name}</h4>
      <ul className="list-disc pl-5 text-sm">
        {next && (
          <li>
            Next watches in the first 100, of {next.of}: {next.engine} by the engine, {next.learner} with the model,{' '}
            <strong>{next.verdict}</strong>
          </li>
        )}
        {order && (
          <li>
            Liked above disliked: {percent(order.engine)} without, {percent(order.learner)} with, <strong>{order.verdict}</strong>
          </li>
        )}
        {alone && (
          <li>
            On its own against taste on its own: {percent(alone.learner)} against {percent(alone.engine)},{' '}
            <strong>{alone.verdict}</strong>
          </li>
        )}
      </ul>
    </div>
  );
}

function ResultOf({ result }: { result: Result }) {
  return (
    <div className="flex flex-col gap-2">
      <h3 className="font-semibold">
        {result.kind === 'test' ? 'Test' : `Confirmation ${result.number}`}, {result.day}
      </h3>
      {result.viewers.map((viewer) => (
        <Figures key={viewer.name} viewer={viewer} />
      ))}
      <p className="text-sm">{result.said}</p>
    </div>
  );
}

/** A time said roughly: minutes, or hours from an hour and a half. */
const roughly = (minutes: number) =>
  minutes < 90 ? `${minutes} ${minutes === 1 ? 'minute' : 'minutes'}` : `${Math.round(minutes / 60)} hours`;

function progress({ current }: Learner) {
  if (!current) return null;
  const what = current.kind === 'test' ? 'The test' : 'The confirmation';
  if (current.stopping) return `${what} is stopping.`;
  if (current.state === 'waiting') return `${what} waits for the scheduler to be free.`;
  const left = current.minutesLeft === null ? '' : ` About ${roughly(current.minutesLeft)} left.`;
  if (current.lost) return `${what} waits for the learner service to answer, and then goes on.${left}`;
  if (current.state === 'paused') return `${what} waits for the scheduled jobs to finish, and then goes on.${left}`;
  const running = current.done === null ? `${what} is running.` : `${what} is running: ${current.done} of ${current.of} parts done.`;
  return `${running}${left}`;
}

function One({ learner, reload }: { learner: Learner; reload: () => Promise<unknown> }) {
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const send = async <T,>(path: string, body: T) => {
    setBusy(true);
    const sent = await postJson(`/api/experiments/${path}`, body);
    setError(sent.ok ? undefined : sent.error);
    await reload();
    setBusy(false);
  };
  const { id, name, current, results, confirmation, unavailable, machine } = learner;
  const check = machine?.checkable && (
    <Button
      variant="outline"
      className="min-[900px]:self-start min-[900px]:px-8"
      disabled={busy}
      onClick={() => void send('check', { learner: 'tabpfn' } satisfies z.infer<typeof checkAskSchema>)}
    >
      Check again
    </Button>
  );
  // A server with no service for it: there is nothing to switch
  if (machine && !machine.checkable && !results.length) {
    return (
      <div className="flex flex-col gap-2 border-t pt-3">
        <h3 className="font-semibold">{name}</h3>
        <p className="text-sm text-muted-foreground">{learner.about}</p>
        <p className="text-sm">{unavailable}</p>
      </div>
    );
  }
  const test = (kind: 'test' | 'confirmation') => void send('test', { learner: id, kind } satisfies z.input<typeof testAskSchema>);
  const [latest, ...earlier] = results;
  return (
    <div className="flex flex-col gap-3 border-t pt-3">
      <h3 className="font-semibold">{name}</h3>
      <p className="text-sm text-muted-foreground">{learner.about}</p>
      {unavailable && <Notice bad>{unavailable}</Notice>}
      {machine?.said && <p className="text-sm">{machine.said}</p>}
      {check}
      <label className="flex min-h-11 gap-3">
        <input
          type="checkbox"
          className="mt-1 size-6 shrink-0 accent-primary"
          checked={learner.asking}
          disabled={busy || (!!unavailable && !learner.asking)}
          onChange={(event) => void send('asking', { learner: id, asking: event.target.checked } satisfies z.infer<typeof askingSchema>)}
          aria-describedby={`${id}-asking`}
        />
        <span className="flex min-w-0 flex-col">
          <span className="font-semibold">Ask us about its picks</span>
          <span id={`${id}-asking`} className="text-sm text-muted-foreground">
            Titles it would put first and the engine would not, and the other way round, on “Would you watch these?”, once a
            week. {learner.askedOn ? `Last asked ${learner.askedOn}. ` : 'Not asked yet. '}
            {learner.verdicts} {learner.verdicts === 1 ? 'verdict' : 'verdicts'} so far.
          </span>
        </span>
      </label>
      {current ? (
        <div className="flex flex-col gap-2">
          <Notice>{progress(learner)}</Notice>
          <Button
            variant="outline"
            className="min-[900px]:self-start min-[900px]:px-8"
            disabled={busy || current.stopping}
            onClick={() => void send('stop', { learner: id } satisfies z.infer<typeof testStopSchema>)}
          >
            Stop
          </Button>
        </div>
      ) : (
        <div className="flex flex-col gap-2">
          <Button
            variant="answer"
            className="min-[900px]:self-start min-[900px]:px-8"
            disabled={busy || learner.same || !!unavailable}
            onClick={() => test('test')}
          >
            Test it
          </Button>
          <p className="text-sm text-muted-foreground">
            {learner.same
              ? 'The result would be the same: there is no new answer or watch since the last test.'
              : unavailable
                ? 'It cannot be tested here.'
                : `Takes about ${roughly(learner.minutes)}.`}
          </p>
          {confirmation !== null && (
            <>
              <Button variant="outline" className="min-[900px]:self-start min-[900px]:px-8" disabled={busy || !!unavailable} onClick={() => test('confirmation')}>
                Confirm on new answers
              </Button>
              <p className="text-sm text-muted-foreground">
                This would be confirmation {confirmation}. It reads the new answers once, and each one is another chance to pass
                by luck.
              </p>
            </>
          )}
        </div>
      )}
      {error && <Notice bad>{error}</Notice>}
      {!current && learner.ended && <Notice bad>{learner.ended}</Notice>}
      {latest && <ResultOf result={latest} />}
      {earlier.length > 0 && (
        <details>
          <summary className="min-h-11 cursor-pointer font-semibold">Earlier results ({earlier.length})</summary>
          <div className="flex flex-col gap-3 pt-2">
            {earlier.map((result) => (
              <ResultOf key={result.id} result={result} />
            ))}
          </div>
        </details>
      )}
      <div className="flex flex-col gap-1">
        <h4 className="font-semibold">New answers no test has read</h4>
        <ul className="list-disc pl-5 text-sm">
          {learner.newAnswers.map((one) => (
            <li key={one.name}>
              {one.name}: {one.answers} {one.answers === 1 ? 'answer' : 'answers'}. Pairs of a liked and a disliked title:{' '}
              {one.pairs}, and {learner.pairsNeeded} are needed
              {one.pairs < learner.pairsNeeded ? ', so not enough new answers yet' : ''}.
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

/** The learners that are experiments (SPEC §8.3): asked about, and tested against the engine. */
export function Experiments() {
  const { data, failed, reload } = useLoad<z.infer<typeof experimentsPageSchema>>('/api/experiments');
  const running = data?.learners.some((one) => one.current);
  // A check takes minutes and says nothing while it runs, so a server with a service for it is looked at now and then
  const checkable = data?.learners.some((one) => one.machine?.checkable);
  useEffect(() => {
    if (!running && !checkable) return;
    const timer = setInterval(() => void reload(), running ? 3000 : 15_000);
    return () => clearInterval(timer);
  }, [running, checkable, reload]);
  return (
    <section aria-labelledby="experimental" className="flex min-w-0 flex-col gap-3 rounded-lg border bg-card p-4">
      <h2 id="experimental">Experimental</h2>
      <p className="text-sm text-muted-foreground">Your rows do not change. These are experiments.</p>
      {data && !data.learners.length && <p>None is offered on this server for now.</p>}
      {data ? (
        data.learners.map((learner) => <One key={learner.id} learner={learner} reload={reload} />)
      ) : (
        <Loading failed={failed} retry={reload} />
      )}
    </section>
  );
}
