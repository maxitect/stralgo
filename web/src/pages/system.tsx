import type { nextSchema } from '@schema/accounts';
import type { systemPageSchema } from '@schema/system';
import { useEffect, useState } from 'react';
import type { z } from 'zod';
import { Loading } from '@/components/load';
import { Notice } from '@/components/notice';
import { Page, SystemTop } from '@/components/shell';
import { Button } from '@/components/ui/button';
import { postJson } from '@/lib/api';
import { useLoad } from '@/lib/use-load';
import { Households } from '../system/households';
import { Results } from '../system/results';
import { FeatureCard } from './ai';
import { LIMITS, Recheck, Section, Setting, within } from './settings';
import { Backups, JobItem, PANEL, REFRESH_MS, Tmdb } from './status';

type Data = z.infer<typeof systemPageSchema>;
type Reload = () => Promise<unknown>;

const PARTS = [
  ['households', 'Households'],
  ['what-works', 'What works'],
  ['jobs', 'Shared jobs'],
  ['backups', 'Backups'],
  ['keys', 'Keys'],
  ['settings', 'Settings'],
] as const;

function Needs({ needs }: Pick<Data, 'needs'>) {
  return (
    <section aria-labelledby="needs" className="flex flex-col gap-2.5">
      <h2 id="needs">What needs you</h2>
      {needs.map(({ said, at }) => (
        <Notice
          key={said}
          bad
          action={
            <a href={`#${at}`} className="inline-flex min-h-11 shrink-0 items-center underline underline-offset-3">
              See
            </a>
          }
        >
          {said}
        </Notice>
      ))}
      {!needs.length && <p>Nothing. No job failed, no key that the server needs is missing, and there is a backup of the last week.</p>}
    </section>
  );
}

const Keys = ({ keys }: Pick<Data, 'keys'>) => (
  <section id="keys" className={PANEL}>
    <h2>Keys</h2>
    <p className="text-sm text-muted-foreground">They are set in deploy/.env on the server, and read when it starts. No page shows one.</p>
    <ul className="flex flex-col">
      {keys.map(({ name, use, set, missing }) => (
        <li key={name} className="flex items-start justify-between gap-4 border-t py-2 first:border-t-0 first:pt-0">
          <span className="flex min-w-0 flex-col">
            <span className="font-semibold break-all">{name}</span>
            <span className="text-sm text-muted-foreground">{use}</span>
          </span>
          <span className={missing ? 'shrink-0 font-bold text-destructive' : 'shrink-0'}>{set ? 'Set' : 'Not set'}</span>
        </li>
      ))}
    </ul>
  </section>
);

function InstanceSettings({ data, reload }: { data: Data; reload: Reload }) {
  const { language, limits, times } = data;
  const shared = { reload, api: '/api/system/settings' };
  return (
    <div id="settings" className="flex min-w-0 flex-col gap-5 min-[900px]:col-span-2 min-[900px]:grid min-[900px]:grid-cols-2 min-[900px]:items-start">
      <Section
        {...shared}
        title="Language"
        about="Of every household. Titles are stored once, in this language: those looked up from now on come in it, and those stored keep theirs."
        held={language}
        body={(changed) => ({ group: 'language', language: changed.language!.trim() })}
      >
        {(errors) => <Setting id="language" label="Language" hint="Such as en-GB" defaultValue={language} errors={errors} autoCapitalize="none" autoComplete="off" />}
      </Section>
      <FeatureCard feature={data.categories} reload={reload} api="/api/system/categories" />
      <Section
        {...shared}
        title="Limits of the categories"
        about="What sorting titles into categories may cost, for all households together. Holds from the next run."
        held={limits}
        body={(changed) => ({ group: 'limits', limits: within('limits', changed, Number) })}
      >
        {(errors) =>
          LIMITS.map(({ key, label }) => (
            <Setting key={key} id={`limits.${key}`} label={label} type="number" inputMode="decimal" min="0" step="any" defaultValue={limits[key]} errors={errors} />
          ))
        }
      </Section>
      <Section
        {...shared}
        title="Times of the shared jobs"
        about="By the clock of the first household. The scheduler takes a new time within a minute. One that has passed today waits for its next turn."
        held={times}
        body={(changed) => ({ group: 'times', times: within('times', changed, (at) => at) })}
      >
        {(errors) =>
          times.map(({ job, name, weekly, at }) => (
            <Setting key={job} id={`times.${job}`} label={weekly ? `${name} (Sundays)` : name} type="time" defaultValue={at} errors={errors} />
          ))
        }
      </Section>
    </div>
  );
}

function SignOut({ username }: { username: string }) {
  const [error, setError] = useState<string>();
  const leave = async () => {
    const sent = await postJson<z.infer<typeof nextSchema>>('/api/system/sign-out');
    if (sent.ok) location.assign(sent.data.next);
    else setError(`You may still be signed in. ${sent.error}`);
  };
  return (
    <span className="flex min-w-0 items-center gap-2">
      {error && (
        <span role="alert" className="text-sm text-destructive">
          {error}
        </span>
      )}
      <span className="truncate text-sm text-muted-foreground">{username}</span>
      <Button variant="quiet" className="shrink-0" onClick={() => void leave()}>
        Sign out
      </Button>
    </span>
  );
}

/** The one dashboard of the system admin (SPEC §8.3). It has no tabs, and nothing of a household but what its role may read. */
export function SystemPage() {
  const { data, failed, reload } = useLoad<Data>('/api/system');
  const busy = data?.jobs.some((job) => job.asked || job.last?.outcome === 'running');
  useEffect(() => {
    if (!busy) return;
    const timer = setInterval(() => void reload(), REFRESH_MS);
    return () => clearInterval(timer);
  }, [busy, reload]);
  const done = () => void reload();
  return (
    <>
      <SystemTop>{data && <SignOut username={data.username} />}</SystemTop>
      <Page wide className="min-[900px]:max-w-6xl">
        <h1 className="sr-only">System</h1>
        {!data ? (
          <Loading failed={failed} retry={reload} />
        ) : (
          <>
            <Needs needs={data.needs} />
            <nav aria-label="Parts of this page" className="flex flex-wrap gap-x-5">
              {PARTS.map(([id, name]) => (
                <a key={id} href={`#${id}`} className="inline-flex min-h-11 items-center underline underline-offset-3">
                  {name}
                </a>
              ))}
            </nav>
            <div className="flex flex-col gap-5 min-[900px]:grid min-[900px]:grid-cols-2 min-[900px]:items-start">
              <div className="flex min-w-0 flex-col gap-5">
                <Households households={data.households} invitations={data.invitations} usualLimit={data.usualLimit} reload={reload} />
                <Results />
              </div>
              <div className="flex min-w-0 flex-col gap-5">
                <section id="jobs" className={PANEL}>
                  <h2>Shared jobs</h2>
                  <p className="text-sm text-muted-foreground">Run once for every household.</p>
                  <ul className="flex flex-col gap-3">
                    {data.jobs.map((job) => (
                      <JobItem key={job.id} job={job} done={done} api="/api/system" />
                    ))}
                  </ul>
                  <Recheck recheck={data.recheck} reload={reload} api="/api/system" />
                </section>
                <Backups
                  backups={data.backups}
                  job={data.jobs.find((job) => job.id === 'backup')}
                  done={done}
                  api="/api/system"
                  holds="A backup holds every household: what each watched and answered, its dossiers, accounts and sessions, which these pages do not show."
                />
                <Tmdb tmdb={data.tmdb} />
                <Keys keys={data.keys} />
              </div>
              <InstanceSettings data={data} reload={reload} />
            </div>
          </>
        )}
      </Page>
    </>
  );
}
