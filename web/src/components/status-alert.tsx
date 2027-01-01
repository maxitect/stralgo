import type { statusAlertSchema } from '@schema/status';
import type { z } from 'zod';
import { useLoad } from '@/lib/use-load';
import { Notice } from './notice';

/** For the admin: that a job failed at its last run, that Stremio cannot be read, or that TMDB's data is too old. Nothing while all is well. */
export function StatusAlert() {
  const { data } = useLoad<z.infer<typeof statusAlertSchema>>('/api/status/alert');
  if (!data || (!data.failed.length && !data.stremio && !data.tmdbLate)) return null;
  // The history's own job says the same as the line about Stremio
  const failed = data.failed.filter((name) => !(data.stremio && name === 'Read the watch history'));
  const said = [
    data.stremio && 'Stremio cannot be read.',
    failed.length && `Failed at the last run: ${failed.join(', ')}.`,
    data.tmdbLate && 'Some of TMDB’s data is older than it may be.',
  ];
  return (
    <Notice
      bad
      action={
        <a href="/status" className="inline-flex min-h-11 shrink-0 items-center underline underline-offset-3">
          See why
        </a>
      }
    >
      {said.filter(Boolean).join(' ')}
    </Notice>
  );
}
