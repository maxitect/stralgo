import type { verdictStatsSchema } from '@schema/verdicts';
import type { z } from 'zod';
import { useLoad } from '@/lib/use-load';
import { Loading } from './load';

type Stats = z.infer<typeof verdictStatsSchema>;

const date = new Intl.DateTimeFormat(undefined, { day: 'numeric', month: 'short', timeZone: 'UTC' });

/** The share of yes per row and week (SPEC §9.5). It reads its own figures, so any page can hold it. */
export function VerdictStats() {
  const { data, failed, reload } = useLoad<Stats>('/api/verdict-stats');
  return (
    <section className="flex flex-col gap-3">
      <h2>Would you watch these?</h2>
      {!data ? (
        <Loading failed={failed} retry={reload} />
      ) : !data.weeks.length ? (
        <p className="text-muted-foreground">No verdicts yet.</p>
      ) : (
        data.weeks.map(({ week, rows }) => (
          <div key={week} className="rounded-lg border bg-card p-4">
            <h3 className="font-semibold">Week of {date.format(new Date(week))}</h3>
            <ul>
              {rows.map(({ rowId, name, verdicts, yes }) => (
                <li key={rowId} className="flex justify-between gap-4 border-t py-2 first:border-t-0">
                  <span>{name}</span>
                  <span className="shrink-0 text-right tabular-nums">
                    {verdicts >= data.shareFrom && `${Math.round((100 * yes) / verdicts)}% yes, `}
                    {verdicts} {verdicts === 1 ? 'verdict' : 'verdicts'}
                  </span>
                </li>
              ))}
            </ul>
          </div>
        ))
      )}
    </section>
  );
}
