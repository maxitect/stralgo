import type { addonAskSchema, addonSchema } from '@schema/welcome';
import { useEffect, useState } from 'react';
import type { z } from 'zod';
import { Loading } from '@/components/load';
import { Notice } from '@/components/notice';
import type { Session } from '@/components/session';
import { Page } from '@/components/shell';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { postJson } from '@/lib/api';
import { readSkipped, type Start, type Step, writeSkipped } from '@/lib/setup';
import { installLink } from '@/lib/stremio-links';
import { useLoad } from '@/lib/use-load';

const JOB_STATE = { waiting: 'Waiting', running: 'Running', done: 'Done', failed: 'Failed' };
const POLL_MS = 10_000;

const PANEL = 'flex flex-col gap-2.5 rounded-lg border bg-card p-4';

type StepsProps = { steps: Step[]; skipped: string[]; skip: (id: string, on: boolean) => void };

function Steps({ steps, skipped, skip }: StepsProps) {
  return (
    <ul className="flex flex-col gap-2.5">
      {steps.map(({ id, name, why, state, href }) => {
        const off = state !== 'done' && skipped.includes(id);
        const badge = state === 'done' ? 'Done' : off ? 'Skipped' : state === 'later' ? 'Not yet' : 'To do';
        return (
          <li key={id} className="flex flex-col gap-1.5 rounded-lg border bg-card px-4 py-3">
            <div className="flex items-start justify-between gap-3">
              <span className="min-w-0">
                <b className="font-semibold">{name}</b>
                <br />
                <span className="text-sm text-muted-foreground">
                  {why}
                  {state === 'later' && ' It opens once your library is ready.'}
                </span>
              </span>
              <span className="shrink-0 rounded-full border px-2.5 py-0.5 text-sm">{badge}</span>
            </div>
            <div className="flex gap-2">
              {href && (
                <Button asChild variant="answer">
                  <a href={href} aria-label={`Open: ${name}`}>
                    Open
                  </a>
                </Button>
              )}
              {state !== 'done' && (
                <Button variant="quiet" aria-label={`${off ? 'Bring back' : 'Skip'}: ${name}`} onClick={() => skip(id, !off)}>
                  {off ? 'Bring back' : 'Skip'}
                </Button>
              )}
            </div>
          </li>
        );
      })}
    </ul>
  );
}

function Jobs({ data, send }: { data: Start; send: (path: string) => void }) {
  return (
    <section className={PANEL} aria-labelledby="jobs">
      <h2 id="jobs">Getting your library ready</h2>
      <table>
        <tbody>
          {data.jobs.map(({ name, state }) => (
            <tr key={name}>
              <td className="py-0.5">{name}</td>
              <td className="py-0.5 text-right">{JOB_STATE[state]}</td>
            </tr>
          ))}
        </tbody>
      </table>
      {data.jobs.map(
        ({ name, help }) =>
          help && (
            <Notice key={name} bad>
              <b>{name}: failed.</b> {help}
            </Notice>
          ),
      )}
      {data.retry && (
        <Button variant="answer" onClick={() => send('retry')}>
          Run the first jobs again
        </Button>
      )}
    </section>
  );
}

function Rows({ data, send }: { data: Start; send: (path: string) => void }) {
  const { waiting, running, held } = data.apply;
  const mine = data.viewers.filter((viewer) => viewer.mine);
  return (
    <section className={PANEL}>
      <h2>See your rows</h2>
      <p className="text-sm text-muted-foreground">
        {data.titles
          ? `Your rows hold ${data.titles} titles. New answers reach them about half an hour after you stop. You can also ask now.`
          : 'There are no rows yet. They are made once the jobs above have run. Skipping every step does not stop them.'}
      </p>
      <Button disabled={waiting} onClick={() => send('apply')}>
        Apply now
      </Button>
      {(waiting || running) && (
        <p role="status">
          {waiting
            ? `Asked for. It starts when no other job is running${held ? ', after the scheduled job that is about to start' : ''}.`
            : 'The rows are being made.'}
        </p>
      )}
      {data.titles > 0 && (
        <div className="flex flex-wrap gap-2">
          <Button asChild variant="answer">
            <a href="/watch">See the rows</a>
          </Button>
          {mine.map(({ slug, name }) => (
            <Button key={slug} asChild variant="answer">
              <a href={`/verdicts/${slug}`}>{mine.length > 1 ? `Look through ${name}’s` : 'Look through yours'}</a>
            </Button>
          ))}
        </div>
      )}
    </section>
  );
}

/** `invited`: an invited household's address is made here and shown this once. Null for the first's, which stays (SPEC §10.5). */
function Addon({ invited, reload }: { invited: Start['addon']; reload: () => Promise<unknown> }) {
  const [url, setUrl] = useState<string>();
  const [copied, setCopied] = useState(false);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const make = async (again: boolean) => {
    setBusy(true);
    const sent = await postJson<z.infer<typeof addonSchema>>('/api/start/addon', { again } satisfies z.infer<typeof addonAskSchema>);
    setError(sent.ok ? undefined : sent.error);
    if (sent.ok) {
      setUrl(sent.data.url);
      setCopied(false);
      setAsking(false);
      await reload();
    }
    setBusy(false);
  };
  const link = url && installLink(url);
  const gone = invited?.made && !url;
  return (
    <section className={PANEL}>
      <h2>Add the addon to Stremio</h2>
      <p className="text-sm text-muted-foreground">
        Once, on any device signed in to your household’s Stremio account. Whoever has the addon’s address
        can see your rows, so keep it to yourself.
      </p>
      {url && (
        <div role="status" className="flex flex-col gap-2 rounded-lg border bg-secondary p-3">
          {link && (
            <Button asChild>
              <a href={link}>Install in Stremio</a>
            </Button>
          )}
          <span>
            {link ? 'If nothing opens, copy' : 'Copy'} this address. In Stremio, open Addons, choose Add addon and paste it.
            {invited && <b> It is not shown again.</b>}
          </span>
          <Input readOnly value={url} aria-label="Address of the addon" onFocus={(event) => event.target.select()} />
          {/* Only a page of HTTPS or localhost has a clipboard */}
          {navigator.clipboard && (
            <Button variant="answer" onClick={() => void navigator.clipboard.writeText(url).then(() => setCopied(true))}>
              {copied ? 'Copied' : 'Copy'}
            </Button>
          )}
        </div>
      )}
      {!gone && !url && (
        <Button disabled={busy} onClick={() => void make(false)}>
          Show the address
        </Button>
      )}
      {error && <Notice bad>{error}</Notice>}
      <Button asChild variant="answer">
        <a href="https://web.stremio.com/#/addons" rel="noreferrer" target="_blank">
          Open Stremio’s addons
        </a>
      </Button>
      {gone && !asking && (
        <>
          <p className="text-sm">Its address was shown once already.</p>
          <Button variant="quiet" className="self-start" onClick={() => setAsking(true)}>
            I no longer have the address
          </Button>
        </>
      )}
      {asking && (
        <>
          <p className="text-sm">With a new address the old one stops working at once: the rows go from Stremio until the addon is installed again.</p>
          <div className="flex flex-wrap gap-2">
            <Button variant="answer" className="px-6" disabled={busy} onClick={() => void make(true)}>
              Make a new address
            </Button>
            <Button variant="quiet" onClick={() => setAsking(false)}>
              Keep the old one
            </Button>
          </div>
        </>
      )}
    </section>
  );
}

export function StartPage({ session }: { session: Session }) {
  const { data, failed, reload } = useLoad<Start>('/api/start');
  const [skipped, setSkipped] = useState(() => readSkipped(session.username));
  const [error, setError] = useState<string>();
  const busy = data && (data.apply.waiting || data.apply.running || data.jobs.some((job) => job.state !== 'done'));
  useEffect(() => {
    if (!busy) return;
    const timer = setInterval(() => void reload(), POLL_MS);
    return () => clearInterval(timer);
  }, [busy, reload]);

  if (!data) {
    return (
      <Page wide>
        <h1>Set up your household</h1>
        <Loading failed={failed} retry={reload} />
      </Page>
    );
  }
  const send = async (path: string, body?: unknown) => {
    const sent = await postJson(`/api/start/${path}`, body);
    setError(sent.ok ? undefined : sent.error);
    if (sent.ok) await reload();
  };
  const skip = (id: string, on: boolean) => {
    const next = on ? [...skipped, id] : skipped.filter((one) => one !== id);
    writeSkipped(session.username, next);
    setSkipped(next);
  };

  return (
    // Two columns in a wide window: the household's part, then each viewer's and the result
    <Page wide className="min-[900px]:grid min-[900px]:grid-cols-2 min-[900px]:items-start">
      <h1 className="min-[900px]:col-span-full">Set up your household</h1>
      <p className="text-muted-foreground min-[900px]:col-span-full">
        Skip anything. You can come back to it, and each person does their own part on their own phone.
      </p>
      {error && (
        <div className="contents min-[900px]:col-span-full min-[900px]:block">
          <Notice bad>{error}</Notice>
        </div>
      )}
      <div className="contents min-[900px]:flex min-[900px]:flex-col min-[900px]:gap-5">
        <Jobs data={data} send={(path) => void send(path)} />
        {data.household.length > 0 && (
          <section className="flex flex-col gap-2.5">
            <h2>The household</h2>
            <Steps steps={data.household} skipped={skipped} skip={skip} />
          </section>
        )}
        <p className="text-sm text-muted-foreground">
          How many ratings are enough? In testing, about 25 made a small difference for one of two people, and it kept
          growing into the hundreds. For the other, no clear difference showed. Ratings are not a promise of better picks.
        </p>
      </div>
      <div className="contents min-[900px]:flex min-[900px]:flex-col min-[900px]:gap-5">
        {data.viewers.map(({ slug, name, mine, steps }) => (
          <section key={slug} className="flex flex-col gap-2.5">
            <h2>{data.viewers.length > 1 ? (slug === session.viewer ? 'You' : name) : 'Your taste'}</h2>
            {!mine && <p className="text-sm text-muted-foreground">{name} does these on their own phone.</p>}
            <Steps steps={steps} skipped={skipped} skip={skip} />
          </section>
        ))}
        <Rows data={data} send={(path) => void send(path)} />
        {session.isAdmin && <Addon invited={data.addon} reload={reload} />}
        {data.putAway ? (
          <Button variant="quiet" onClick={() => void send('put-away', { away: false })}>
            Show setup on Home again
          </Button>
        ) : (
          <Button variant="quiet" onClick={() => void send('put-away', { away: true })}>
            Put setup away
          </Button>
        )}
      </div>
    </Page>
  );
}
