import type { limitSchema, systemPageSchema } from '@schema/system';
import { useState } from 'react';
import type { z } from 'zod';
import { Field, Form } from '@/components/fields';
import { Button } from '@/components/ui/button';
import { postJson } from '@/lib/api';
import { cn } from '@/lib/utils';
import { PANEL } from '../pages/status';

type Household = z.infer<typeof systemPageSchema>['households'][number];

const OUTCOMES = { succeeded: 'worked', failed: 'failed', running: 'running', left_out: 'left out, over the limit' };

const usd = (amount: number) => `$${amount.toFixed(2)}`;

function Limit({ household: { id, name, limit }, reload }: { household: Household; reload: () => Promise<unknown> }) {
  const [open, setOpen] = useState(false);
  if (!open) {
    return (
      <Button variant="quiet" className="-ml-2 self-start" aria-label={`Change the limit of ${name}`} onClick={() => setOpen(true)}>
        Change the limit
      </Button>
    );
  }
  const save = async ({ usd: given }: Record<string, string>) => {
    const sent = await postJson('/api/system/limit', { household: id, monthUsd: Number(given) } satisfies z.infer<typeof limitSchema>);
    if (!sent.ok) return sent.error;
    await reload();
    setOpen(false);
    return undefined;
  };
  return (
    <Form send={save}>
      <Field label="Dollars a month, 0 for nothing paid" name="usd" type="number" inputMode="decimal" min="0" step="any" required defaultValue={limit ?? ''} />
      <div className="flex gap-2">
        <Button type="submit" variant="answer" className="px-6" aria-label={`Save the limit of ${name}`}>
          Save
        </Button>
        <Button type="button" variant="quiet" onClick={() => setOpen(false)}>
          Cancel
        </Button>
      </div>
    </Form>
  );
}

function One({ household, reload }: { household: Household; reload: () => Promise<unknown> }) {
  const { name, spent, limit, atLimit, leftOut, rows, jobs } = household;
  const failed = jobs.filter((job) => job.failed);
  return (
    <li className="flex flex-col gap-2 border-t pt-3 first:border-t-0 first:pt-0">
      <h3 className="font-semibold break-words">{name}</h3>
      <p className={cn('text-sm', atLimit && 'font-bold')}>
        {usd(spent)} this month{limit === null ? ', with no limit' : ` of ${usd(limit)}`}
        {atLimit && ': nothing paid starts until next month'}.
      </p>
      {!atLimit && leftOut.length > 0 && <p className="text-sm font-bold">The limit had no room for: {leftOut.join(', ')}.</p>}
      {!!limit && (
        <div aria-hidden="true" className="h-2 overflow-hidden rounded-full bg-secondary">
          <div className="h-full rounded-full bg-primary" style={{ width: `${Math.min(100, (100 * spent) / limit)}%` }} />
        </div>
      )}
      <p className="text-sm">{rows ? `Its last rows are of ${rows}.` : 'It has no rows yet.'}</p>
      {failed.length > 0 && <p className="text-sm font-bold text-destructive">Failed: {failed.map((job) => `${job.name}, ${job.day}`).join('; ')}.</p>}
      {jobs.length > 0 && (
        <details className="text-sm">
          <summary className="flex min-h-11 cursor-pointer items-center underline underline-offset-3">How each of its jobs last ended</summary>
          <ul className="flex flex-col gap-1">
            {jobs.map((job) => (
              <li key={job.name} className="flex justify-between gap-4 border-t py-1.5">
                <span>{job.name}</span>
                <span className={cn('shrink-0 text-right', job.failed && 'font-bold text-destructive')}>
                  {OUTCOMES[job.outcome]}, {job.day}
                </span>
              </li>
            ))}
          </ul>
        </details>
      )}
      {limit !== null && <Limit household={household} reload={reload} />}
    </li>
  );
}

export const Households = ({ households, reload }: { households: Household[]; reload: () => Promise<unknown> }) => (
  <section id="households" className={PANEL}>
    <h2>Households</h2>
    <p className="text-sm text-muted-foreground">
      A limit holds for the weekly picks and the dossiers together. Of a job you see how it last ended and the day, and nothing of what it read.
    </p>
    <ul className="flex flex-col gap-4">
      {households.map((household) => (
        <One key={household.id} household={household} reload={reload} />
      ))}
    </ul>
  </section>
);
