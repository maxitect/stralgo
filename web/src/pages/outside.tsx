import type {
  letterboxdSchema,
  outsidePageSchema,
  traktAuthorizeSchema,
  traktCheckSchema,
  traktCodeSchema,
  uploadedSchema,
} from '@schema/outside';
import { type FormEvent, useEffect, useState } from 'react';
import type { z } from 'zod';
import { Loading } from '@/components/load';
import { Notice } from '@/components/notice';
import { Page } from '@/components/shell';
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
import { Check } from '@/components/who-buttons';
import { postForm, postJson } from '@/lib/api';
import { type TraktWay, traktWays } from '@/lib/trakt';
import { useLoad } from '@/lib/use-load';

type Data = z.infer<typeof outsidePageSchema>;
type Source = Data['sources'][number];

// How often the page reads again while titles wait to be matched
const POLL_MS = 2_000;

const KINDS: Record<Source['kind'], string> = {
  imdb_file: 'IMDb ratings',
  netflix_file: 'Netflix history',
  letterboxd_file: 'Letterboxd export',
  letterboxd_feed: 'Letterboxd diary',
  trakt: 'Trakt',
};

/** The files the page takes, each with where to get it. */
const FILES = [
  {
    kind: 'imdb_file',
    where: [
      'On imdb.com, signed in, open “Your ratings” and choose “Export”.',
      'IMDb prepares the file and offers it under “Exports”. Download the CSV and add it here.',
    ],
    rated: true,
  },
  {
    kind: 'netflix_file',
    where: [
      'On netflix.com, open “Account”, then “Profiles”, the profile, and “Viewing activity”. Choose “Download all” at the foot.',
      'The file holds titles and dates alone, so a title is matched by its name and can be matched wrongly. One in doubt is listed as not matched.',
    ],
    rated: false,
  },
  {
    kind: 'letterboxd_file',
    where: [
      'On letterboxd.com, signed in, open “Settings”, then “Data”, and choose “Export your data”.',
      'Unzip it, and add diary.csv, ratings.csv and watched.csv here, one at a time, each under its own name.',
    ],
    rated: true,
  },
] as const;

const panel = 'flex flex-col gap-3 rounded-lg border bg-card p-4';

const counted = (count: number, one: string, many = `${one}s`) => `${count} ${count === 1 ? one : many}`;

function SourceItem({ slug, source, changed }: { slug: string; source: Source; changed: () => void }) {
  const [error, setError] = useState<string>();
  const connected = source.kind === 'trakt';
  const verb = connected ? 'Disconnect' : 'Remove';
  const remove = async () => {
    const sent = await postJson(`/api/outside/${slug}/${connected ? 'trakt/disconnect' : `sources/${source.id}/remove`}`);
    if (sent.ok) changed();
    else setError(sent.error);
  };
  return (
    <li className="flex flex-col gap-1 border-b py-3 last:border-0">
      <b className="font-semibold break-all">{source.name}</b>
      <span className="text-sm text-muted-foreground">
        {KINDS[source.kind]}. Added {source.added}. {source.read ? `Last read ${source.read}.` : 'Not read yet.'}
      </span>
      <span className="text-sm">
        {counted(source.matched, 'title')} matched, {source.unmatched} not matched, {source.waiting} waiting.{' '}
        {counted(source.marks, 'mark')} as seen, {counted(source.ratingsTaken, 'rating')} taken.
      </span>
      {source.elsewhere > 0 && (
        <span className="text-sm text-muted-foreground">
          {counted(source.elsewhere, 'of its titles is', 'of its titles are')} in another source too.
        </span>
      )}
      {source.notRead && (
        <Notice bad>
          Not read on {source.notRead.on}: Letterboxd answered {source.notRead.status}.
          {source.notRead.missing && ' No member of this name is found: check it, and remove this one if it is wrong.'}
        </Notice>
      )}
      {error && <Notice bad>{error}</Notice>}
      <AlertDialog>
        <AlertDialogTrigger asChild>
          <Button variant="quiet" className="self-start">
            {verb}
            <span className="sr-only"> {source.name}</span>
          </Button>
        </AlertDialogTrigger>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle className="break-all">
              {verb} {source.name}?
            </AlertDialogTitle>
            <AlertDialogDescription>
              What it marked as seen is no longer marked, and its ratings go where they have not been changed here since.
              An answer that one of them replaced comes back.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel>Keep it</AlertDialogCancel>
            <AlertDialogAction onClick={() => void remove()}>{verb}</AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </li>
  );
}

function AddDiary({ slug, changed }: { slug: string; changed: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = new FormData(form);
    setBusy(true);
    setError(undefined);
    const sent = await postJson(`/api/outside/${slug}/letterboxd`, {
      name: String(fields.get('name')),
      ratings: fields.has('ratings'),
    } satisfies z.infer<typeof letterboxdSchema>);
    setBusy(false);
    if (!sent.ok) return setError(sent.error);
    form.reset();
    changed();
  };
  return (
    <section className={panel}>
      <h2>Connect a Letterboxd diary</h2>
      <p className="text-sm text-muted-foreground">
        A member’s public diary is read once a day, by their name alone. It holds the latest fifty entries or so: the
        export, below, fills what is older or was missed.
      </p>
      <form className="flex flex-col gap-3" onSubmit={(event) => void submit(event)}>
        <Input name="name" required maxLength={50} autoCapitalize="none" autoCorrect="off" aria-label="Letterboxd name" placeholder="Letterboxd name" />
        <Check name="ratings" defaultChecked>
          Take its ratings too
        </Check>
        <Button disabled={busy}>{busy ? 'Connecting…' : 'Connect'}</Button>
      </form>
      {error && <Notice bad>{error}</Notice>}
    </section>
  );
}

function AddFile({ slug, changed }: { slug: string; changed: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const [added, setAdded] = useState<z.infer<typeof uploadedSchema>>();
  const submit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const form = event.currentTarget;
    setBusy(true);
    setError(undefined);
    setAdded(undefined);
    const sent = await postForm<z.infer<typeof uploadedSchema>>(`/api/outside/${slug}/file`, new FormData(form));
    setBusy(false);
    if (!sent.ok) return setError(sent.error);
    form.reset();
    setAdded(sent.data);
    changed();
  };
  return (
    <section className={panel}>
      <h2>Add a file</h2>
      {FILES.map(({ kind, where, rated }) => (
        <form key={kind} className="flex flex-col gap-3" onSubmit={(event) => void submit(event)}>
          <h3 className="font-semibold">{KINDS[kind]}</h3>
          {where.map((line) => (
            <p key={line} className="text-sm text-muted-foreground">
              {line}
            </p>
          ))}
          <input type="hidden" name="kind" value={kind} />
          <Input type="file" name="file" accept=".csv,text/csv" required aria-label={`The file of ${KINDS[kind]}`} className="py-2.5" />
          {rated && (
            <Check name="ratings" defaultChecked>
              Take its ratings too
            </Check>
          )}
          <Button disabled={busy}>{busy ? 'Adding…' : 'Add the file'}</Button>
        </form>
      ))}
      {error && <Notice bad>{error}</Notice>}
      {added && (
        <Notice>
          {counted(added.items, 'title')} added.
          {added.leftOut > 0 && ` ${counted(added.leftOut, 'row')} left out: not a film or a series.`}
        </Notice>
      )}
    </section>
  );
}

/** Safari says so for the app on an iPhone's Home Screen, and no other browser says anything. */
const inIphoneApp = () => 'standalone' in navigator && navigator.standalone === true;

type TraktProps = { slug: string; admin: boolean; trakt: Data['trakt']; changed: () => Promise<unknown> };

/** Connecting a Trakt account, at Trakt or with a code, and signing in again when Trakt asks. */
function Trakt({ slug, admin, trakt, changed }: TraktProps) {
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const { setUp, account, attempt } = trakt;
  const code = attempt?.code;
  const every = attempt?.every;

  // Asks whether the code was entered, while one is shown
  useEffect(() => {
    if (!code || !every) return;
    let stopped = false;
    let timer: ReturnType<typeof setTimeout>;
    const check = async () => {
      const sent = await postJson<z.infer<typeof traktCheckSchema>>(`/api/outside/${slug}/trakt/check`);
      if (stopped) return;
      if (!sent.ok && sent.refused) setError(sent.error);
      if (sent.ok ? sent.data.state === 'connected' : sent.refused) return void changed();
      timer = setTimeout(() => void check(), every * 1000);
    };
    timer = setTimeout(() => void check(), every * 1000);
    return () => {
      stopped = true;
      clearTimeout(timer);
    };
  }, [slug, code, every, changed]);

  // Back from Trakt by the browser's own button, the page is shown as it was left
  useEffect(() => {
    const shown = (event: PageTransitionEvent) => {
      if (event.persisted) setBusy(false);
    };
    addEventListener('pageshow', shown);
    return () => removeEventListener('pageshow', shown);
  }, []);

  const goToTrakt = async () => {
    setBusy(true);
    setError(undefined);
    const sent = await postJson<z.infer<typeof traktAuthorizeSchema>>(`/api/outside/${slug}/trakt/authorize`);
    if (sent.ok) return location.assign(sent.data.url);
    setError(sent.error);
    await changed();
    setBusy(false);
  };

  const send = async (name: 'connect' | 'cancel') => {
    setBusy(true);
    setError(undefined);
    const sent = await postJson<z.infer<typeof traktCodeSchema>>(`/api/outside/${slug}/trakt/${name}`);
    if (!sent.ok) setError(sent.error);
    await changed();
    setBusy(false);
  };

  const main = account ? 'Sign in again' : 'Connect Trakt';
  const start = (way: TraktWay, index: number) => {
    const other = way === 'code' ? 'Use a code instead' : 'Sign in at Trakt instead';
    return (
      <Button
        key={way}
        variant={index ? 'quiet' : 'default'}
        className={index ? 'self-start' : undefined}
        disabled={busy}
        onClick={() => void (way === 'code' ? send('connect') : goToTrakt())}
      >
        {index ? other : main}
      </Button>
    );
  };

  return (
    <section className={panel}>
      <h2>Trakt</h2>
      <p className="text-sm text-muted-foreground">
        Trakt keeps what you watched and rated, and is read every day. Its Streaming Scrobbler, which needs Trakt’s
        subscription and is turned on at Trakt, adds what you watch on Netflix, Prime Video and other services.
      </p>
      {account?.signInAgain && <Notice bad>Trakt no longer lets {account.name} be read. Sign in again.</Notice>}
      {account && !account.signInAgain && <p>Connected as {account.name}.</p>}
      {error && <Notice bad>{error}</Notice>}
      {!setUp ? (
        <p className="text-sm">
          {admin ? (
            <>
              Set up once for the household, on{' '}
              <a href="/settings#trakt" className="underline">
                Settings
              </a>
              .
            </>
          ) : (
            'Ask the admin to set Trakt up, once for the household.'
          )}
        </p>
      ) : attempt ? (
        <>
          <p>
            Open{' '}
            <a href={attempt.url} target="_blank" rel="noopener noreferrer" className="underline break-all">
              {attempt.url}
            </a>
            , sign in as yourself and enter this code.
          </p>
          <p className="font-mono text-2xl font-semibold tracking-widest">{attempt.code}</p>
          <p className="text-sm text-muted-foreground">Waiting for Trakt. This page reads again by itself.</p>
          <Button variant="quiet" className="self-start" disabled={busy} onClick={() => void send('cancel')}>
            Cancel
          </Button>
        </>
      ) : (
        (!account || account.signInAgain) && traktWays(location, inIphoneApp()).map(start)
      )}
    </section>
  );
}

/** `/outside/:viewer`, _Other services_ (SPEC §8.3). */
export function OutsidePage({ slug, admin }: { slug: string; admin: boolean }) {
  const { data, failed, reload } = useLoad<Data>(`/api/outside/${slug}`);
  const waiting = data?.sources.reduce((sum, source) => sum + source.waiting, 0) ?? 0;
  // A feed or a connection just made has not been read yet
  const account = data?.trakt.account;
  const unread = data?.sources.some(
    ({ id, kind, read, notRead }) =>
      !read && ((kind === 'letterboxd_feed' && !notRead) || (id === account?.sourceId && !account.signInAgain)),
  );
  // Again after each reading that finds titles waiting, also one that failed
  useEffect(() => {
    if (!waiting && !unread) return;
    const timer = setInterval(() => void reload(), POLL_MS);
    return () => clearInterval(timer);
  }, [waiting, unread, reload]);

  return (
    <Page>
      <h1>Other services</h1>
      <p className="text-muted-foreground">
        What was watched and rated elsewhere. It counts as if it had been said here, and nothing of it is sent to Stremio.
      </p>
      {!data ? (
        <Loading failed={failed} retry={reload} />
      ) : (
        <>
          {waiting > 0 && <Notice>{counted(waiting, 'title waits', 'titles wait')} to be matched. This page reads again by itself. A long history is
              taken a part each day.</Notice>}
          {data.sources.length > 0 && (
            <ul className="rounded-lg border bg-card px-4">
              {data.sources.map((source) => (
                <SourceItem key={source.id} slug={slug} source={source} changed={() => void reload()} />
              ))}
            </ul>
          )}
          <AddDiary slug={slug} changed={() => void reload()} />
          <Trakt slug={slug} admin={admin} trakt={data.trakt} changed={reload} />
          <AddFile slug={slug} changed={() => void reload()} />
          {data.unmatched.length > 0 && (
            <section className={panel}>
              <h2>Not matched</h2>
              <p className="text-sm text-muted-foreground">No film or series was found for these.</p>
              <ul>
                {data.unmatched.map(({ name, year }) => (
                  <li key={`${name}:${year}`} className="border-b py-2 break-words last:border-0">
                    {name}
                    {year && ` (${year})`}
                  </li>
                ))}
              </ul>
            </section>
          )}
        </>
      )}
    </Page>
  );
}
