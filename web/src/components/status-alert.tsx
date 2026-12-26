import type { statusAlertSchema } from '@schema/status';
import type { z } from 'zod';
import { useLoad } from '@/lib/use-load';
import { Notice } from './notice';

/** For the admin: that a job failed at its last run, or that Stremio cannot be read. Nothing while all is well. */
export function StatusAlert() {
  const { data } = useLoad<z.infer<typeof statusAlertSchema>>('/api/status/alert');
  if (!data || (!data.failed.length && !data.stremio)) return null;
  return (
    <Notice
      bad
      action={
        <a href="/status" className="inline-flex min-h-11 shrink-0 items-center underline underline-offset-3">
          See why
        </a>
      }
    >
      {data.stremio ? 'Stremio cannot be read.' : `Failed at the last run: ${data.failed.join(', ')}.`}
    </Notice>
  );
}
