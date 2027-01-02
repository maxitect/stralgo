import type { sharingSaveSchema, sharingSchema } from '@schema/settings';
import { useState } from 'react';
import type { z } from 'zod';
import { Loading } from '@/components/load';
import { Notice } from '@/components/notice';
import { postJson } from '@/lib/api';
import { useLoad } from '@/lib/use-load';

/** What a result holds, and what it does not. */
export const SHARED =
  'They see numbers of each test on your answers, such as “better for one of two people”, and with how many answers, in tens. Never a title, an answer or a name. Somebody with fewer than 100 answers is left out. Switched off, what was shared is deleted.';

/** Whether what the household's tests find goes to the system admin (SPEC §9.8). Any member may say no. */
export function Sharing() {
  const { data, failed, reload } = useLoad<z.infer<typeof sharingSchema>>('/api/sharing');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const set = async (on: boolean) => {
    setBusy(true);
    const sent = await postJson('/api/sharing', { on } satisfies z.infer<typeof sharingSaveSchema>);
    setError(sent.ok ? undefined : sent.error);
    await reload();
    setBusy(false);
  };
  return (
    <section aria-labelledby="sharing" className="flex min-w-0 flex-col gap-3 rounded-lg border bg-card p-4">
      <h2 id="sharing">Results for whoever runs the server</h2>
      {!data ? (
        <Loading failed={failed} retry={reload} />
      ) : (
        <>
          <label className="flex min-h-11 gap-3">
            <input
              type="checkbox"
              className="mt-1 size-6 shrink-0 accent-primary"
              checked={data.on}
              disabled={busy || (!data.on && !data.mayTurnOn)}
              onChange={(event) => void set(event.target.checked)}
              aria-describedby="sharing-about"
            />
            <span className="flex min-w-0 flex-col">
              <span className="font-semibold">Share how well each way of recommending did</span>
              <span id="sharing-about" className="text-sm text-muted-foreground">
                {SHARED}
              </span>
            </span>
          </label>
          {!data.mayTurnOn && (
            <p className="text-sm">{data.on ? 'You can switch this off. Only the admin can switch it on again.' : 'Only the admin can switch this on.'}</p>
          )}
        </>
      )}
      {error && <Notice bad>{error}</Notice>}
    </section>
  );
}
