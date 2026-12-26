import type { statsPageSchema } from '@schema/stats';
import type { z } from 'zod';
import { Loading } from '@/components/load';
import { Page } from '@/components/shell';
import { VerdictStats } from '@/components/verdict-stats';
import { useLoad } from '@/lib/use-load';

type Data = z.infer<typeof statsPageSchema>;

const percent = (part: number, whole: number) => `${Math.round((100 * part) / whole)}%`;

const share = ({ started, shownFirst }: Data['trailing']) =>
  started ? `${shownFirst} of ${started} (${percent(shownFirst, started)})` : 'none started';

const PANEL = 'flex min-w-0 flex-col gap-3 rounded-lg border bg-card p-4';

export function StatsPage() {
  const { data, failed, reload } = useLoad<Data>('/api/stats');
  return (
    <Page wide className="min-[900px]:max-w-6xl">
      <h1>Stats</h1>
      {!data ? (
        <Loading failed={failed} retry={reload} />
      ) : (
        // In a wide window the two lists stand side by side, and the wide table under both
        <div className="contents min-[900px]:grid min-[900px]:grid-cols-2 min-[900px]:items-start min-[900px]:gap-5">
          <p className="font-semibold min-[900px]:col-span-full">
            Shown in a row before the first play, last four weeks: {share(data.trailing)}.
            {data.trailing.started > 0 &&
              ` Target of one in three ${data.trailing.reached ? 'reached' : 'not reached'}.`}
          </p>
          <section className={PANEL}>
            <h2>Newly started titles a row had shown</h2>
            <table className="w-full border-collapse text-sm tabular-nums">
              <thead>
                <tr className="border-b">
                  <th scope="col" className="py-1.5 text-left">
                    Week of
                  </th>
                  <th scope="col" className="py-1.5 text-right">
                    Shown first
                  </th>
                </tr>
              </thead>
              <tbody>
                {data.weeks.map((week) => (
                  <tr key={week.week} className="border-b">
                    <th scope="row" className="py-1.5 text-left font-normal">
                      {week.week}
                    </th>
                    <td className="py-1.5 text-right">
                      {share(week)}
                      {week.reached && ', reached'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </section>
          <section className={`${PANEL} min-[900px]:order-last min-[900px]:col-span-full`}>
            <h2 id="by-row">Titles opened of titles shown, by row</h2>
            {/* Twelve weeks are wider than a phone, so the table scrolls, also by keyboard */}
            <div role="region" aria-labelledby="by-row" tabIndex={0} className="overflow-x-auto">
              <table className="border-collapse text-sm whitespace-nowrap tabular-nums min-[900px]:w-full">
                <thead>
                  <tr className="border-b">
                    <th scope="col" className="sticky left-0 bg-card py-1.5 pr-3 text-left">
                      Row
                    </th>
                    {data.weeks.map(({ week }) => (
                      <th key={week} scope="col" className="px-2 py-1.5 text-right">
                        {week}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {data.rows.map((row) => (
                    <tr key={row.id} className="border-b">
                      <th scope="row" className="sticky left-0 max-w-40 bg-card py-1.5 pr-3 text-left font-semibold whitespace-normal">
                        {row.name}
                      </th>
                      {row.cells.map((cell, index) => (
                        <td key={data.weeks[index]!.week} className="px-2 py-1.5 text-right min-[900px]:whitespace-normal">
                          {cell ? `${cell.opened} of ${cell.shown} (${percent(cell.opened, cell.shown)})` : '–'}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
          <VerdictStats />
        </div>
      )}
    </Page>
  );
}
