import type { welcomeSaveSchema, welcomeSchema } from '@schema/welcome';
import { useState } from 'react';
import type { z } from 'zod';
import { signOut } from '@/components/account';
import { SHARED } from '@/components/sharing';
import { Loading } from '@/components/load';
import { Notice } from '@/components/notice';
import { Bare } from '@/components/shell';
import { Button } from '@/components/ui/button';
import { postJson } from '@/lib/api';
import { useLoad } from '@/lib/use-load';
import { Setting } from './settings';
import { panel } from './sign-in';

type Welcome = z.infer<typeof welcomeSchema>;

const Said = ({ title, children }: { title: string; children: React.ReactNode }) => (
  <div>
    <dt className="font-semibold">{title}</dt>
    <dd className="text-muted-foreground">{children}</dd>
  </div>
);

/** What is kept, who can read it and where it goes (SPEC §8.3). Each line says what the app does: see the research, §5. */
const WhatIsKept = ({ shared }: { shared: boolean }) => (
  <section className={panel}>
    <p>This app runs on somebody’s own server, and the person who invited your household runs it.</p>
    <dl className="flex flex-col gap-3">
      <Said title="What is kept there">
        What you watched on Stremio, what you answer here, what you bring in from other services, what an AI writes about
        your taste, and a key to your household’s Stremio account, and to Trakt if you connect it. A name that you look up at
        TMDB is kept for about a week. For a sign-in, also the network address and the browser it came from.
      </Said>
      <Said title="What the key can do">
        Probably most of what your Stremio app can; Stremio does not say. This app reads your library with it, and marks
        films that you say you have seen as watched there, unless your admin switches that off in Settings. Only if your admin
        switches it on does it send there what you liked, or change what is there to match your answers. It never sees your
        Stremio password.
      </Said>
      <Said title="Who can read it">
        The pages show it to your household alone. Its admin sees more than the others, and can download a copy of
        everything, each person’s answers included. The person who runs the server can still read all of it if they look in
        its files or its backups. Join only if you are fine with that.
      </Said>
      <Said title="What leaves the server">
        Titles are looked up at TMDB, Stremio, Wikidata and Wikipedia. A name that you search for and that is not here yet
        goes to TMDB. Descriptions of titles go to Google and, where the server sorts titles into categories, to another AI
        service. None of that says who asked or who watched. A search by description goes to Google in your words. Your
        phone loads the pictures from TMDB and Metahub, and notifications, if you want them, reach it through its maker,
        encrypted. If you connect Trakt or name your Letterboxd account, your data is asked for there.
      </Said>
      <Said title="AI features">
        They are off until your admin switches them on. Then your taste, your answers, what you watched and the short names
        you have here go to Anthropic, through the account of whoever runs the server.
      </Said>
      {shared && (
        <Said title="What the person who runs the server is shown">
          What your household is called, whether Stremio was connected, how each of its jobs last ended and the day, the day
          of its latest rows, what it cost, and, if you allow it, how well each way of recommending did on your answers.
          Never a title, an answer or anybody’s name.
        </Said>
      )}
      <Said title="How to leave">
        Your admin can delete everything of your household at once, under More, Settings. So can the person who runs the
        server. Copies in the server’s weekly backups are gone when the last of 8 is replaced, after about 8 weeks. What was marked in
        Stremio stays there.
      </Said>
    </dl>
  </section>
);

/** Whether results are shared, asked before anything is connected. A member can say no to what was allowed, and not yes. */
function Share({ sharing, asked }: { sharing: NonNullable<Welcome['sharing']>; asked: boolean }) {
  const mayChoose = sharing.mayTurnOn || sharing.on;
  return (
    <section className={panel}>
      <h2>Results for whoever runs the server</h2>
      <label className="flex min-h-11 gap-3">
        <input
          type="checkbox"
          name="shares"
          className="mt-1 size-6 shrink-0 accent-primary"
          defaultChecked={asked || sharing.on}
          disabled={!mayChoose}
          aria-describedby="shares-about"
        />
        <span className="flex min-w-0 flex-col">
          <span className="font-semibold">Share how well each way of recommending did</span>
          <span id="shares-about" className="text-sm text-muted-foreground">
            {SHARED}
          </span>
        </span>
      </label>
      <p className="text-sm">
        {mayChoose
          ? 'Anybody in your household can say no, here or later in Settings. Only the admin can say yes again.'
          : 'Your household said no. Only the admin can change that, in Settings.'}
      </p>
    </section>
  );
}

const here = () => Intl.DateTimeFormat().resolvedOptions().timeZone;

function Beginning({ ask, errors }: { ask: NonNullable<Welcome['ask']>; errors: Record<string, string> }) {
  const [others, setOthers] = useState<number[]>([]);
  const [next, setNext] = useState(1);
  const wrong = Object.entries(errors).find(([place]) => place.startsWith('viewers'))?.[1];
  return (
    <>
      <section className={panel}>
        <h2>Who watches?</h2>
        <p className="text-sm text-muted-foreground">
          Everybody who watches on your household’s Stremio account. Each gets rows of their own, and can have an account of
          their own. You can change this later in Settings.
        </p>
        <Setting id="you" label="Your name" errors={{}} maxLength={60} autoComplete="given-name" />
        {others.map((id, at) => (
          <div key={id} className="flex items-end gap-2">
            <div className="min-w-0 flex-1">
              <Setting id={`other-${id}`} label={`Person ${at + 2}`} errors={{}} maxLength={60} autoComplete="off" />
            </div>
            <Button type="button" variant="quiet" aria-label={`Take person ${at + 2} out`} onClick={() => setOthers(others.filter((one) => one !== id))}>
              Take out
            </Button>
          </div>
        ))}
        {wrong && (
          <span role="alert" className="text-sm font-bold text-destructive">
            The names {wrong}.
          </span>
        )}
        {others.length + 1 < ask.most && (
          <Button
            type="button"
            variant="answer"
            onClick={() => {
              setOthers([...others, next]);
              setNext(next + 1);
            }}
          >
            Add another person
          </Button>
        )}
      </section>
      <section className={panel}>
        <h2>Where you are</h2>
        <Setting id="timezone" label="Time zone" hint="Your rows are made in the morning by this clock" defaultValue={here()} errors={errors} list="zones" autoCapitalize="none" autoComplete="off" />
        <datalist id="zones">
          {ask.zones.map((zone) => (
            <option key={zone} value={zone} />
          ))}
        </datalist>
        <p>
          Country: <b className="font-semibold">{ask.country}</b>. Language: <b className="font-semibold">{ask.language}</b>, for everybody on
          this server.
        </p>
        <details>
          <summary className="flex min-h-11 cursor-pointer items-center underline underline-offset-3">That is not my country</summary>
          <p>{ask.elsewhere}</p>
        </details>
      </section>
    </>
  );
}

/** A path of this server to go on to, as the server wrote it. It checks it again where it is followed. */
const nextPath = () => {
  const next = new URLSearchParams(location.search).get('next') ?? '/';
  return /^\/(?!\/)/.test(next) ? next : '/';
};

/** The first page of everybody in an invited household: what they join, before anything is connected. */
export function WelcomePage() {
  const { data, failed, reload } = useLoad<Welcome>('/api/welcome');
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  if (!data) {
    return (
      <Bare>
        <Loading failed={failed} retry={reload} />
      </Bare>
    );
  }
  const { told, isAdmin, ask, sharing } = data;
  const send = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const fields = new FormData(event.currentTarget);
    const names = [...fields].flatMap(([field, value]) => (field === 'you' || field.startsWith('other-') ? [String(value).trim()] : []));
    // A line left empty is nobody. One's own has to be there
    const viewers = names.filter((name, at) => at === 0 || name);
    setBusy(true);
    const sent = await postJson('/api/welcome', {
      shares: sharing && (sharing.mayTurnOn || sharing.on) ? fields.has('shares') : undefined,
      ...(ask && { viewers, timezone: String(fields.get('timezone')).trim() }),
    } satisfies z.infer<typeof welcomeSaveSchema>);
    setBusy(false);
    if (sent.ok) return location.assign(ask ? '/start' : nextPath());
    setErrors(sent.fields ?? {});
    setError(sent.error);
  };
  return (
    <Bare>
      <h1>{told ? 'What is kept, and who can read it' : 'Before you start'}</h1>
      <WhatIsKept shared={!!sharing} />
      {told ? (
        <a href="/more" className="inline-flex min-h-11 items-center self-start underline underline-offset-3">
          Back to More
        </a>
      ) : (
        <form noValidate onSubmit={(event) => void send(event)} className="flex flex-col gap-5">
          <fieldset disabled={busy} className="contents">
            {sharing && <Share sharing={sharing} asked={isAdmin} />}
            {ask && <Beginning ask={ask} errors={errors} />}
            {error && <Notice bad>{error}</Notice>}
            <Button type="submit">Go on</Button>
          </fieldset>
          <p className="text-sm text-muted-foreground">
            Would you rather not? Nothing is connected yet.{' '}
            {isAdmin ? 'Sign out, and tell the person who invited you, who can remove what was made.' : 'Sign out, and tell the admin of your household, who can remove your account.'}
          </p>
          <Button type="button" variant="quiet" className="self-start" onClick={() => void signOut('sign-out').then(setError)}>
            Sign out
          </Button>
        </form>
      )}
    </Bare>
  );
}
