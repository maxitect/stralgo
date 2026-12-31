import type { verdictStatsSchema } from '@schema/verdicts';
import type { z } from 'zod';
import { useLoad } from '@/lib/use-load';
import { Loading } from './load';

type Stats = z.infer<typeof verdictStatsSchema>;

const PANEL = 'flex min-w-0 flex-col gap-3 rounded-lg border bg-card p-4';

/** The share of yes per row and week (SPEC §9.5). It reads its own figures, so any page can hold it. */
export function VerdictStats() {
  const { data, failed, reload } = useLoad<Stats>('/api/verdict-stats');
  return (
    <section className={PANEL}>
      <h2>Would you watch these?</h2>
      {!data ? (
        <Loading failed={failed} retry={reload} />
      ) : !data.weeks.length ? (
        <p className="text-muted-foreground">No verdicts yet.</p>
      ) : (
        data.weeks.map(({ week, rows }) => (
          <div key={week}>
            <h3 className="font-semibold">Week of {week}</h3>
            <ul className="text-sm tabular-nums">
              {rows.map(({ rowId, name, verdicts, seen, share }) => (
                <li key={rowId} className="flex justify-between gap-4 border-b py-1.5">
                  <span>{name}</span>
                  <span className="shrink-0 text-right">
                    {share !== null && `${Math.round(100 * share)}% yes, `}
                    {verdicts} {verdicts === 1 ? 'verdict' : 'verdicts'}
                    {seen > 0 && `, ${seen} already seen`}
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
