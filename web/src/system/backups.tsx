import { cn } from '@/lib/utils';
import { Download, RunButton } from '../pages/status';
import { Head, type PageProps, Says, SURFACE } from './frame';

const PART = cn(SURFACE, 'flex flex-col gap-3 p-4');

export function Backups({ data: { backups, jobs, times }, reload }: PageProps) {
  const { visible, last, days, old } = backups;
  const job = jobs.find(({ id }) => id === 'backup');
  const time = times.find(({ job }) => job === 'backup');
  const state = days === null ? 'There is no backup yet' : days === 0 ? 'The last backup is less than a day old' : `The last backup is ${days} ${days === 1 ? 'day' : 'days'} old`;
  return (
    <>
      <Head title="Backups">
        A copy of the whole database, to start again from if it is ever lost. One is made each Sunday{time && ` at ${time.at}`}, and the last 8 are
        kept on the server.
      </Head>
      <section aria-labelledby="now" className={PART}>
        <h2 id="now">
          <Says bad={old}>{state}</Says>
        </h2>
        {last && (
          <p>
            Made {last.when}, {last.size}.{job?.due && ` The next is due on ${job.due}.`}
          </p>
        )}
        {!last && job?.due && <p>The next is due on {job.due}.</p>}
        {!visible && (
          <p className="max-w-[44rem]">
            The app does not see the directory the backups go to, so there is nothing to show or download here. See “Backups” in
            deploy/README.md.
          </p>
        )}
        {job?.failed && <Says bad>The last try failed{job.last?.outcome === 'failed' && ` ${job.last.when}. The scheduler’s log says why`}.</Says>}
        {job?.last?.outcome === 'running' && !job.asked ? (
          <p role="status" className="font-semibold">
            One is being made now. This page shows when it is done.
          </p>
        ) : (
          job && <RunButton job={job} label="Back up now" done={() => void reload()} api="/api/system" />
        )}
        {!job?.asked && <p className="text-sm text-muted-foreground">It starts within a minute, or after the jobs before it, and replaces one made today. Beyond 8 the oldest goes.</p>}
      </section>
      {last && (
        <section aria-labelledby="download" className={PART}>
          <h2 id="download">Download the last one</h2>
          <p className="max-w-[44rem]">Keep a copy away from the server too: if its disk breaks, the copies there go with it.</p>
          <div className="max-w-[44rem]">
            <Download
              api="/api/system"
              holds="A backup holds every household: what each watched and answered, its dossiers, accounts and sessions, which these pages do not show."
            />
          </div>
        </section>
      )}
    </>
  );
}
