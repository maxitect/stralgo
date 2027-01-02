import type { errorSchema } from '@schema/accounts';
import type { statusSchema, stremioProblemSchema } from '@schema/status';
import { useEffect, useState } from 'react';
import type { z } from 'zod';
import { ForServer } from '@/components/for-server';
import { Loading } from '@/components/load';
import { Notice } from '@/components/notice';
import { Page } from '@/components/shell';
import { StremioConnection } from '@/components/stremio';
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@/components/ui/alert-dialog';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { postJson, signInAddress } from '@/lib/api';
import { useLoad } from '@/lib/use-load';

type Data = z.infer<typeof statusSchema>;
type Job = Data['jobs'][number];

export const PANEL = 'flex min-w-0 flex-col gap-3 rounded-lg border bg-card p-4';
// How often the page reads again while a job is waiting or running
export const REFRESH_MS = 5000;

const OUTCOMES = { succeeded: 'Worked', failed: 'Failed', running: 'Running since', left_out: 'Left out' };

const PROBLEMS: Record<z.infer<typeof stremioProblemSchema>, string> = {
  key: 'Stremio no longer accepts the key. Reconnect, or nothing new that is watched will be seen.',
  'no key': 'Stremio is not connected, so nothing that is watched is seen.',
  unreadable: 'The stored Stremio key cannot be read. Connect again, or nothing new that is watched will be seen.',
  unreachable: 'Stremio did not answer at the last read. There is nothing to do: it is tried again.',
  other: 'The library was not read at the last run. The scheduler’s log says why.',
};

/** Whose jobs and backups these are: the household's that runs the server, or the system admin's (SPEC §8.3). */
type Api = '/api/status' | '/api/system';

/** _Run again_, or _Back up now_. A run that costs money says what it may cost, and asks first. */
function RunButton({ job, label, done, api = '/api/status' }: { job: Job; label: string; done: () => void; api?: Api }) {
  const [error, setError] = useState<string>();
  const [sending, setSending] = useState(false);
  const run = async () => {
    setSending(true);
    setError(undefined);
    const sent = await postJson(`${api}/run`, { job: job.id, paid: !!job.run?.cost });
    if (!sent.ok) setError(sent.error);
    done();
    setSending(false);
  };
  if (job.asked) return <p className="text-sm font-semibold">Asked for. It starts within a minute, or after the jobs before it.</p>;
  if (job.run?.blocked) return <p className="text-sm">{job.run.blocked}</p>;
  const button = (
    <Button
      variant="answer"
      className="self-start px-6"
      // Several jobs have a button of the same words
      aria-label={`${label}: ${job.name}`}
      disabled={sending}
      onClick={job.run?.cost ? undefined : run}
    >
      {label}
    </Button>
  );
  return (
    <>
      {job.run?.cost ? (
        <AlertDialog>
          <AlertDialogTrigger asChild>{button}</AlertDialogTrigger>
          <AlertDialogContent>
            <AlertDialogHeader>
              <AlertDialogTitle>Spend money on “{job.name}”?</AlertDialogTitle>
              <AlertDialogDescription>{job.run.cost}</AlertDialogDescription>
            </AlertDialogHeader>
            <AlertDialogFooter>
              <AlertDialogCancel>Not now</AlertDialogCancel>
              <AlertDialogAction onClick={() => void run()}>Run it</AlertDialogAction>
            </AlertDialogFooter>
          </AlertDialogContent>
        </AlertDialog>
      ) : (
        button
      )}
      {error && <Notice bad>{error}</Notice>}
    </>
  );
}

export function JobItem({ job, runs = [], done, api }: { job: Job; runs?: Data['categoryRuns']; done: () => void; api?: Api }) {
  return (
    <li className="flex flex-col gap-1.5 border-t pt-3 first:border-t-0 first:pt-0">
      <h3 className="font-semibold">{job.name}</h3>
      <p className="text-sm text-muted-foreground">{job.about}</p>
      <p className="text-sm">
        {job.last ? (
          <span className={job.last.outcome === 'failed' ? 'font-bold text-destructive' : undefined}>
            {OUTCOMES[job.last.outcome]} {job.last.when}.
          </span>
        ) : (
          'Not run yet.'
        )}{' '}
        {job.due && `Next: ${job.due}.`}
      </p>
      {job.last?.note && <p className="text-sm">{job.last.note}</p>}
      {runs.map((run) => (
        <p key={run.id} className="text-sm">
          {run.about}
        </p>
      ))}
      {job.failed && job.run && <RunButton job={job} label="Run again" done={done} api={api} />}
    </li>
  );
}

function Stremio({ stremio, done }: Pick<Data, 'stremio'> & { done: () => void }) {
  const asksForKey = stremio.problem === 'key' || stremio.problem === 'no key' || stremio.problem === 'unreadable';
  return (
    <section className={PANEL}>
      <h2>Stremio</h2>
      <p>{stremio.read ? `The library was last read ${stremio.read}.` : 'The library has not been read yet.'}</p>
      {stremio.problem && (asksForKey ? <Notice bad>{PROBLEMS[stremio.problem]}</Notice> : <p>{PROBLEMS[stremio.problem]}</p>)}
      <StremioConnection refused={stremio.problem === 'key'} changed={done} />
    </section>
  );
}

function PlayerEvents({ days }: { days: Data['playerEvents'] }) {
  return (
    <section className={PANEL}>
      <h2>What the players tell</h2>
      <p className="text-sm">
        When a title ends, the library is read soon after. Not every device tells: what none told of is found by the
        daily run.
      </p>
      {days.length ? (
        <table className="w-full border-collapse text-sm tabular-nums">
          <thead>
            <tr className="border-b">
              <th scope="col" className="py-1.5 text-left">
                Day
              </th>
              {['Started', 'Paused', 'Stopped'].map((action) => (
                <th key={action} scope="col" className="py-1.5 text-right">
                  {action}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {days.map(({ day, start, pause, stop }) => (
              <tr key={day} className="border-b">
                <th scope="row" className="py-1.5 text-left font-normal">
                  {day}
                </th>
                <td className="py-1.5 text-right">{start}</td>
                <td className="py-1.5 text-right">{pause}</td>
                <td className="py-1.5 text-right">{stop}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : (
        <p>
          Nothing in the last 14 days. An addon installed before version 0.3.0 has to be upgraded in Stremio: “When an
          update adds or removes a row” in deploy/README.md.
        </p>
      )}
    </section>
  );
}

/** The dump is asked for with the password again, and saved by the browser. */
function Download({ api = '/api/status', holds }: { api?: Api; holds: string }) {
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string>();
  const [sending, setSending] = useState(false);
  const download = async () => {
    setSending(true);
    setError(undefined);
    try {
      const response = await fetch(`${api}/download`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password }),
      });
      if (response.status === 401) return location.assign(signInAddress());
      if (!response.ok) {
        const said = (await response.json().catch(() => null)) as z.infer<typeof errorSchema> | null;
        return setError(said?.error ?? 'That did not work. Try again.');
      }
      const link = document.createElement('a');
      link.href = URL.createObjectURL(await response.blob());
      link.download = /filename="([^"]+)"/.exec(response.headers.get('content-disposition') ?? '')?.[1] ?? 'backup.sql.gz';
      link.click();
      // Not at once: some browsers read the address after the click has returned
      setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
      setPassword('');
    } catch {
      setError('The server did not answer. Try again.');
    } finally {
      setSending(false);
    }
  };
  return (
    <form
      className="flex flex-col gap-2"
      onSubmit={(event) => {
        event.preventDefault();
        void download();
      }}
    >
      <Notice>{holds} Keep the file somewhere safe, and send it to nobody.</Notice>
      <Label htmlFor="backup-password">Your password, again</Label>
      <Input
        id="backup-password"
        type="password"
        autoComplete="current-password"
        required
        value={password}
        onChange={(event) => setPassword(event.target.value)}
      />
      <Button type="submit" variant="answer" className="self-start px-6" disabled={sending}>
        Download the backup
      </Button>
      {error && <Notice bad>{error}</Notice>}
    </form>
  );
}

type BackupsProps = { backups: NonNullable<Data['backups']>; job: Job | undefined; done: () => void; api?: Api; holds?: string };

export function Backups({
  backups,
  job,
  done,
  api,
  holds = 'A backup holds the whole household: histories, answers, accounts and sessions.',
}: BackupsProps) {
  return (
    <section id="backups" className={PANEL}>
      <h2>Backups</h2>
      {backups.visible ? (
        <p>{backups.last ? `Last made ${backups.last.when}, ${backups.last.size}.` : 'No backup yet.'}</p>
      ) : (
        <p>
          The app does not see the directory the backups go to, so there is nothing to show or download here. See
          “Backups” in deploy/README.md.
        </p>
      )}
      {job && <RunButton job={job} label="Back up now" done={done} api={api} />}
      {backups.last && <Download api={api} holds={holds} />}
    </section>
  );
}

/** How old the oldest of TMDB's data is: its terms let nothing be kept for more than six months. */
export function Tmdb({ tmdb }: { tmdb: Data['tmdb'] }) {
  return (
    <section className={PANEL}>
      <h2>TMDB’s data</h2>
      {!tmdb ? (
        <p>Nothing has been read from TMDB yet.</p>
      ) : (
        <p>
          The oldest was read {tmdb.oldest}, {tmdb.days === 1 ? '1 day' : `${tmdb.days} days`} ago.
        </p>
      )}
      {tmdb?.late ? (
        <Notice bad>
          TMDB’s terms allow six months, and it should be read again before {tmdb.limit} days. “Look up titles”,
          “Find related titles” and “Fill in older titles” do so each day: see whether they work.
        </Notice>
      ) : (
        <p className="text-sm text-muted-foreground">
          A part of it is read again each day{tmdb && `, so that none gets ${tmdb.limit} days old`}.
        </p>
      )}
    </section>
  );
}

export function StatusPage() {
  const { data, failed, reload } = useLoad<Data>('/api/status');
  const busy = data?.jobs.some((job) => job.asked || job.last?.outcome === 'running');
  useEffect(() => {
    if (!busy) return;
    const timer = setInterval(() => void reload(), REFRESH_MS);
    return () => clearInterval(timer);
  }, [busy, reload]);
  const done = () => void reload();
  return (
    <Page wide className="min-[900px]:max-w-6xl">
      <h1>Is it working?</h1>
      {!data ? (
        <Loading failed={failed} retry={reload} />
      ) : (
        <div className="flex flex-col gap-5 min-[900px]:grid min-[900px]:grid-cols-2 min-[900px]:items-start">
          <div className="flex min-w-0 flex-col gap-5">
            <Stremio stremio={data.stremio} done={done} />
            {data.backups && (
              <>
                <Backups backups={data.backups} job={data.jobs.find((job) => job.id === 'backup')} done={done} />
                <Tmdb tmdb={data.tmdb} />
              </>
            )}
            {data.forServer && (
              <section className={PANEL}>
                <h2>Backups and shared jobs</h2>
                <ForServer />
              </section>
            )}
            <PlayerEvents days={data.playerEvents} />
          </div>
          <section className={PANEL}>
            <h2>Jobs</h2>
            <ul className="flex flex-col gap-3">
              {data.jobs.map((job) => (
                <JobItem key={job.id} job={job} runs={job.id === 'categories' ? data.categoryRuns : []} done={done} />
              ))}
            </ul>
          </section>
        </div>
      )}
    </Page>
  );
}
