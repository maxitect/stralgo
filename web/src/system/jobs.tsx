import { Notice } from '@/components/notice';
import { RunButton } from '../pages/status';
import { Head, LINK, type PageProps, Says } from './frame';
import { Body, Cell, Name, Row, Surface, Table } from './table';

type Job = PageProps['data']['jobs'][number];

function Last({ last }: Pick<Job, 'last'>) {
  if (!last) return 'Not run yet';
  const { outcome, when, note } = last;
  return (
    <>
      {outcome === 'succeeded' && <Says>Worked {when}</Says>}
      {outcome === 'failed' && <Says bad>Failed {when}</Says>}
      {outcome === 'running' && `Running since ${when}`}
      {outcome === 'left_out' && `Left out ${when}`}
      {note && <p className="text-sm whitespace-normal">{note}</p>}
    </>
  );
}

export function Jobs({ data: { jobs, tmdb }, reload }: PageProps) {
  return (
    <>
      <Head
        title="Jobs"
        action={
          <a href="/system/settings#times-of-the-jobs" className={`inline-flex min-h-11 items-center ${LINK}`}>
            Change the times
          </a>
        }
      >
        The work that this server does once for all households, by the clock of the first. How the jobs of one household ended is on{' '}
        <a href="/system/households" className={LINK}>
          Households
        </a>
        .
      </Head>
      <Surface>
        <Table heads={['Job', 'Last run', 'Next run', <span className="sr-only">Actions</span>]}>
          <Body>
            {jobs.map((job) => (
              <Row key={job.id} id={`job-${job.id.replaceAll(/\W+/g, '-')}`} className="first:max-[899px]:border-t-0">
                <Name>
                  <span className="font-semibold">{job.name}</span>
                  <span className="block text-sm text-muted-foreground">{job.about}</span>
                </Name>
                <Cell label="Last run" className="min-[1100px]:whitespace-nowrap">
                  <Last last={job.last} />
                </Cell>
                <Cell label="Next run" className="tabular-nums min-[1100px]:whitespace-nowrap">
                  {job.due ?? 'No time set'}
                </Cell>
                <Cell className="empty:hidden min-[900px]:empty:table-cell">
                  {(job.failed || job.asked) && job.run && (
                    <div className="flex flex-col gap-2 [&>button]:whitespace-nowrap">
                      <RunButton job={job} label="Run again" done={() => void reload()} api="/api/system" />
                    </div>
                  )}
                </Cell>
              </Row>
            ))}
          </Body>
        </Table>
      </Surface>
      <section className="flex max-w-[44rem] flex-col gap-2">
        <h2 id="tmdb">Age of TMDB’s data</h2>
        <p>
          {tmdb
            ? `The oldest was read ${tmdb.oldest}, ${tmdb.days === 1 ? '1 day' : `${tmdb.days} days`} ago.`
            : 'Nothing has been read from TMDB yet.'}{' '}
          TMDB’s terms let nothing be kept for more than six months.{' '}
          {!tmdb?.late && `A part of it is read again each day${tmdb ? `, so that none gets ${tmdb.limit} days old` : ''}.`}
        </p>
        {tmdb?.late && (
          <Notice bad>
            It should be read again before {tmdb.limit} days. “Fill in older titles” above does so each day, and so do “Look up titles” and
            “Find related titles” of each household: see whether they work.
          </Notice>
        )}
      </section>
    </>
  );
}
