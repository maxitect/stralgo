import type { learnerAskSchema, offerSchema, systemResultsSchema } from '@schema/system';
import { useState } from 'react';
import type { z } from 'zod';
import { Loading } from '@/components/load';
import { Notice } from '@/components/notice';
import { Button } from '@/components/ui/button';
import { postJson } from '@/lib/api';
import { useLoad } from '@/lib/use-load';
import { cn } from '@/lib/utils';
import { answerOf, differenceOf, type Figure, FIRST, placeOf, reachOf } from './figures';
import { SURFACE } from './frame';
import { Body, Cell, Name, Row, Table } from './table';

type Page = z.infer<typeof systemResultsSchema>;
type Strategy = Page['strategies'][number];
type Version = Strategy['versions'][number];
type Result = Version['households'][number]['results'][number];

const SOURCES: Record<Result['source'], string> = {
  confirmation: 'Confirmed on new answers',
  test: 'Tested on their answers',
  comparison: 'Asked which titles they would watch',
  backtest: 'Backtest',
};

const people = (count: number) => `${count} ${count === 1 ? 'person' : 'people'}`;
const number = ({ share }: Figure, value: number) => (share ? `${(100 * value).toFixed(1)}%` : value.toFixed(2));

const COLOURS = { better: 'text-primary', worse: 'text-destructive', 'no clear difference': 'text-muted-foreground' };

/** The line is the engine, the dot the difference and the bar its interval. The words beside it say the same. */
function Chart({ figure, reach }: { figure: Figure; reach: number }) {
  const { dot, from, to } = placeOf(figure, reach);
  const at = (percent: number) => `${percent}%`;
  const clear = figure.verdict === 'better' || figure.verdict === 'worse';
  return (
    <svg aria-hidden="true" className={cn('block h-7 w-full overflow-visible', COLOURS[figure.verdict ?? 'no clear difference'])}>
      <line x1="50%" x2="50%" y1="0" y2="100%" className="stroke-foreground" strokeWidth="1.5" />
      {from !== undefined && to !== undefined && <line x1={at(from)} x2={at(to)} y1="50%" y2="50%" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />}
      <circle cx={at(dot)} cy="50%" r="4.5" stroke="currentColor" strokeWidth="2" className={clear ? 'fill-current' : 'fill-card'} />
    </svg>
  );
}

type Column = { name: string; result: Result };

const WORDS = { better: 'Better', worse: 'Worse', 'no clear difference': 'No clear difference' };

/** One thing that was measured, a row for each person. */
function Measure({ name, columns, reach }: { name: string; columns: Column[]; reach: number }) {
  return (
    <Body>
      <tr role="row" className="block border-t min-[900px]:table-row">
        <th role="columnheader" scope="colgroup" colSpan={5} className="block px-4 pt-3 font-semibold min-[900px]:table-cell">
          {name}
        </th>
      </tr>
      {columns.flatMap(({ name: household, result }) =>
        result.people.map(({ person, figures }) => {
          const figure = figures.find((one) => one.name === name);
          return (
            <Row key={`${household} ${person}`} className="border-t-0 py-2.5">
              <Name>
                {household}, person {person}
              </Name>
              {figure ? (
                <>
                  <Cell label="Engine" className="tabular-nums">
                    {number(figure, figure.engine)}
                  </Cell>
                  <Cell label="This way" className="tabular-nums">
                    {number(figure, figure.strategy)}
                  </Cell>
                  <Cell className="min-[900px]:w-[30%]">
                    <Chart figure={figure} reach={reach} />
                  </Cell>
                  <Cell className="min-[900px]:min-w-52">
                    <strong>{figure.verdict ? WORDS[figure.verdict] : 'No interval'}</strong>
                    <span className="block text-sm text-muted-foreground tabular-nums">{differenceOf(figure)}</span>
                  </Cell>
                </>
              ) : (
                <Cell colSpan={4}>Not measured</Cell>
              )}
            </Row>
          );
        }),
      )}
    </Body>
  );
}

const HEADS = [
  'Whose answers',
  'Engine',
  'This way',
  <span className="flex justify-between gap-2">
    <span>Worse</span>
    <span>Same</span>
    <span>Better</span>
  </span>,
  'In words',
];

/** Shares stand on one scale, and each other measure on its own. */
function Measures({ names, columns }: { names: string[]; columns: Column[] }) {
  const all = columns.flatMap(({ result }) => result.people.flatMap(({ figures }) => figures)).filter(({ name }) => names.includes(name));
  const reach = (name: string) => reachOf(all.filter((one) => (all.find((own) => own.name === name)!.share ? one.share : one.name === name)));
  return (
    <Table heads={HEADS} className="-mx-4 w-auto min-[900px]:mx-0 min-[900px]:w-full min-[900px]:table-auto">
      {names.map((name) => (
        <Measure key={name} name={name} columns={columns} reach={reach(name)} />
      ))}
    </Table>
  );
}

const MORE = 'flex min-h-11 cursor-pointer items-center underline underline-offset-3';

function Source({ source, columns }: { source: Result['source']; columns: Column[] }) {
  const all = columns.flatMap(({ result }) => result.people.flatMap(({ figures }) => figures));
  const names = (wanted: (figure: Figure) => boolean) => [...new Set(all.filter(wanted).map(({ name }) => name))];
  const isFirst = ({ measure }: Figure) => FIRST.includes(measure);
  const [first, rest] = [names(isFirst), names((figure) => !isFirst(figure))];
  return (
    <section className="flex min-w-0 flex-col gap-2">
      <h3 className="font-semibold">{SOURCES[source]}</h3>
      <ul className="flex flex-col gap-1 text-sm">
        {columns.map(({ name, result }) => (
          <li key={name} className="break-words">
            <b>{name}</b>, {result.day}.{' '}
            {result.people.map(({ person, answers, watches }) => `Person ${person}: ${answers} answers${watches === null ? '' : ` and ${watches} watches`}. `)}
            {result.tooFew > 0 && `Too few answers: ${people(result.tooFew)}. `}
            {result.said}
          </li>
        ))}
      </ul>
      {first.length > 0 && <Measures names={first} columns={columns} />}
      {rest.length > 0 && (
        <details>
          <summary className={MORE}>The other figures</summary>
          <Measures names={rest} columns={columns} />
        </details>
      )}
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
    <li className={cn(SURFACE, 'flex flex-col gap-4 p-4')}>
      <div className="flex flex-col gap-1">
        <h2>{name}</h2>
        <p className="text-sm text-muted-foreground">{strategy.about}</p>
      </div>
      {learner && (
        <div className="grid gap-x-8 gap-y-3 min-[1100px]:grid-cols-2">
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
                Each finds it under Experimental in its Settings. It changes no row. If you hide it, nobody is asked about its picks any more.
              </span>
            </span>
          </label>
          <div className="flex flex-col gap-2">
            <div className="flex flex-wrap gap-2">
            <Button
              variant="answer"
              className="min-h-11 px-5"
              aria-label={`Test ${name} for everyone`}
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
            <p className="text-sm">
              {learner.unavailable ?? learner.machine ?? 'It is tested on the answers of each household that shares its results, one after another. The figures come in here as each is done.'}
            </p>
          </div>
        </div>
      )}
      {said && <Notice bad={said.bad}>{said.text}</Notice>}
      {latest ? <OfVersion version={latest} /> : <p>No result yet. {learner && 'One comes once a household shares its results and you ask for a test.'}</p>}
      {earlier.length > 0 && (
        <details>
          <summary className={MORE}>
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
  if (!data) return <Loading failed={failed} retry={reload} />;
  const measured = data.strategies.some(({ versions }) => versions.length > 0);
  return (
    <>
      <div className="flex max-w-[44rem] flex-col gap-2 text-pretty">
        <h1>What works</h1>
        <p>{answerOf(data.strategies)}</p>
        <p className="text-muted-foreground">
          This page compares other ways of recommending with the one in use, the engine, so that you can decide what households are offered.{' '}
          {data.people > 0 && `These are the answers of ${people(data.people)}, which is few: they say what to try next, and prove nothing. `}
          {data.sharing === 1 ? '1 household shares its results.' : `${data.sharing} households share their results.`}
        </p>
      </div>
      <ul className="flex flex-col gap-4">
        {data.strategies.map((strategy) => (
          <One key={strategy.id} strategy={strategy} reload={reload} />
        ))}
      </ul>
      <section aria-labelledby="terms" className="flex max-w-[44rem] flex-col gap-2">
        <h2 id="terms">What the words mean</h2>
        <dl className="grid gap-x-5 gap-y-1 text-sm min-[900px]:grid-cols-[auto_minmax(0,1fr)] [&>dt]:font-semibold">
          <dt>Engine</dt>
          <dd>What ranks the titles and makes every row today. Every other way is compared with it.</dd>
          <dt>Learner</dt>
          <dd>A model that learns from one person’s answers. A household can try one, and it changes no row.</dd>
          {measured && (
            <>
              <dt>Line, dot and bar</dt>
              <dd>
                The line is the engine, the dot is the difference from it, and the bar is where the true difference lies, in 19 of 20
                cases. Where the bar crosses the line there is no clear difference.
              </dd>
            </>
          )}
        </dl>
      </section>
    </>
  );
}
