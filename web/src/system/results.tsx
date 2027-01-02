import type { learnerAskSchema, offerSchema, systemResultsSchema } from '@schema/system';
import { useState } from 'react';
import type { z } from 'zod';
import { Loading } from '@/components/load';
import { Notice } from '@/components/notice';
import { Button } from '@/components/ui/button';
import { postJson } from '@/lib/api';
import { useLoad } from '@/lib/use-load';
import { PANEL } from '../pages/status';

type Page = z.infer<typeof systemResultsSchema>;
type Strategy = Page['strategies'][number];
type Version = Strategy['versions'][number];
type Result = Version['households'][number]['results'][number];
type Figure = Result['people'][number]['figures'][number];

const SOURCES: Record<Result['source'], string> = {
  confirmation: 'Confirmed on new answers',
  test: 'Tested on their answers',
  comparison: 'Asked which titles they would watch',
  backtest: 'Backtest',
};

/** What is said at once. The rest is behind a tap. */
const FIRST: Figure['measure'][] = ['order', 'order_alone', 'recall_5', 'recall_15', 'yes_share'];

const people = (count: number) => `${count} ${count === 1 ? 'person' : 'people'}`;
const number = ({ share }: Figure, value: number) => (share ? `${(100 * value).toFixed(1)}%` : value.toFixed(2));

type Column = { name: string; result: Result };

/** One figure, each household's people in its own column. */
function Measure({ name, columns }: { name: string; columns: Column[] }) {
  return (
    <div className="flex flex-col gap-1 border-t pt-2">
      <h5 className="text-sm font-semibold">{name}</h5>
      <div className="grid grid-flow-col auto-cols-fr gap-3">
        {columns.map(({ name: household, result }) => (
          <ul key={household} aria-label={household} className="flex min-w-0 flex-col gap-1.5 text-sm">
            {result.people.map(({ person, figures }) => {
              const figure = figures.find((one) => one.name === name);
              return (
                <li key={person} className="flex flex-col">
                  <span>
                    Person {person}: <strong>{figure ? (figure.verdict ?? 'no interval') : 'not measured'}</strong>
                  </span>
                  {figure && (
                    <span className="text-muted-foreground tabular-nums">
                      {number(figure, figure.engine)} to {number(figure, figure.strategy)}
                    </span>
                  )}
                </li>
              );
            })}
            {!result.people.length && <li>None</li>}
          </ul>
        ))}
      </div>
    </div>
  );
}

function Source({ source, columns }: { source: Result['source']; columns: Column[] }) {
  const all = columns.flatMap(({ result }) => result.people.flatMap(({ figures }) => figures));
  const names = (wanted: (figure: Figure) => boolean) => [...new Set(all.filter(wanted).map(({ name }) => name))];
  const isFirst = ({ measure }: Figure) => FIRST.includes(measure);
  const rest = names((figure) => !isFirst(figure));
  return (
    <section className="flex flex-col gap-2">
      <h4 className="font-semibold">{SOURCES[source]}</h4>
      <div className="overflow-x-auto">
        <div className="flex flex-col gap-2" style={{ minWidth: `${columns.length * 9}rem` }}>
          <div className="grid grid-flow-col auto-cols-fr gap-3 text-sm">
            {columns.map(({ name, result }) => (
              <div key={name} className="flex min-w-0 flex-col gap-1">
                <span className="font-semibold break-words">{name}</span>
                <span className="text-muted-foreground">{result.day}</span>
                {result.people.map(({ person, answers, watches }) => (
                  <span key={person}>
                    Person {person}: {answers} answers{watches !== null && `, ${watches} watches`}
                  </span>
                ))}
                {result.tooFew > 0 && <span>Too few answers: {people(result.tooFew)}</span>}
                {result.said && <span className="break-words">{result.said}</span>}
              </div>
            ))}
          </div>
          {names(isFirst).map((name) => (
            <Measure key={name} name={name} columns={columns} />
          ))}
          {rest.length > 0 && (
            <details>
              <summary className="flex min-h-11 cursor-pointer items-center text-sm underline underline-offset-3">The other figures</summary>
              <div className="flex flex-col gap-2">
                {rest.map((name) => (
                  <Measure key={name} name={name} columns={columns} />
                ))}
              </div>
            </details>
          )}
        </div>
      </div>
    </section>
  );
}

/** Every household's latest result of a version, side by side: they are not added up (SPEC §9.8). */
const OfVersion = ({ version }: { version: Version }) =>
  (Object.keys(SOURCES) as Result['source'][]).map((source) => {
    const columns = version.households.flatMap(({ name, results }) => {
      const result = results.find((one) => one.source === source);
      return result ? [{ name, result }] : [];
    });
    return columns.length > 0 && <Source key={source} source={source} columns={columns} />;
  });

function One({ strategy, reload }: { strategy: Strategy; reload: () => Promise<unknown> }) {
  const [said, setSaid] = useState<{ text: string; bad?: boolean }>();
  const [busy, setBusy] = useState(false);
  const { id, name, learner, versions } = strategy;
  const send = async <T,>(path: string, body: T, done: string) => {
    setBusy(true);
    const sent = await postJson(`/api/system/learners/${path}`, body);
    setSaid(sent.ok ? { text: done } : { text: sent.error, bad: true });
    await reload();
    setBusy(false);
  };
  const [latest, ...earlier] = versions;
  const asked = { learner: id as z.infer<typeof learnerAskSchema>['learner'] };
  return (
    <li className="flex flex-col gap-3 border-t pt-4 first:border-t-0 first:pt-0">
      <h3 className="text-lg font-semibold">{name}</h3>
      <p className="text-sm text-muted-foreground">{strategy.about}</p>
      {learner && (
        <>
          {learner.unavailable && <p className="text-sm">{learner.unavailable}</p>}
          {learner.machine && <p className="text-sm">{learner.machine}</p>}
          <label className="flex min-h-11 gap-3">
            <input
              type="checkbox"
              className="mt-1 size-6 shrink-0 accent-primary"
              checked={learner.offered}
              disabled={busy}
              onChange={(event) =>
                void send(
                  'offer',
                  { ...asked, offered: event.target.checked } satisfies z.infer<typeof offerSchema>,
                  event.target.checked ? 'Every household finds it under Experimental.' : 'No household finds it any more, and nobody is asked about it.',
                )
              }
              aria-describedby={`${id}-offer`}
            />
            <span className="flex flex-col">
              <span className="font-semibold">Offer to households</span>
              <span id={`${id}-offer`} className="text-sm text-muted-foreground">
                Under Experimental in their Settings. Hidden, whoever was asked about its picks no longer is. It changes no row.
              </span>
            </span>
          </label>
          <div className="flex flex-wrap gap-2">
            <Button
              variant="answer"
              className="px-6"
              disabled={busy || !!learner.unavailable}
              onClick={() => void send('test', asked, 'Asked for. Each household that shares is tested, one after another, when the server is free.')}
            >
              Test for everyone
            </Button>
            {learner.checkable && (
              <Button variant="quiet" disabled={busy} onClick={() => void send('check', {}, 'Asked for. It takes a few minutes.')}>
                Check the server again
              </Button>
            )}
          </div>
        </>
      )}
      {said && <Notice bad={said.bad}>{said.text}</Notice>}
      {latest ? <OfVersion version={latest} /> : <p className="text-sm">No result yet.</p>}
      {earlier.length > 0 && (
        <details>
          <summary className="flex min-h-11 cursor-pointer items-center text-sm underline underline-offset-3">
            Of {earlier.length} earlier {earlier.length === 1 ? 'version' : 'versions'}
          </summary>
          <div className="flex flex-col gap-4">
            {earlier.map((version) => (
              <OfVersion key={version.version} version={version} />
            ))}
          </div>
        </details>
      )}
    </li>
  );
}

/** How each way of recommending did on each household's own answers, and what every household is offered. */
export function Results() {
  const { data, failed, reload } = useLoad<Page>('/api/system/results');
  return (
    <section id="what-works" className={PANEL}>
      <h2>What works</h2>
      {!data ? (
        <Loading failed={failed} retry={reload} />
      ) : (
        <>
          <p className="text-sm text-muted-foreground">
            {data.people
              ? `These are the answers of ${people(data.people)}, which is few: they say what to try next, and prove nothing.`
              : 'Nothing is measured yet.'}{' '}
            {data.sharing === 1 ? '1 household shares its results.' : `${data.sharing} households share their results.`} Better and worse are
            against the engine that makes the rows, and beyond what chance would do in 19 of 20 cases.
          </p>
          <ul className="flex flex-col gap-5">
            {data.strategies.map((strategy) => (
              <One key={strategy.id} strategy={strategy} reload={reload} />
            ))}
          </ul>
        </>
      )}
    </section>
  );
}
