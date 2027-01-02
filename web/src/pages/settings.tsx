import type { replaceStepSchema, settingsPageSchema, settingsSaveSchema } from '@schema/settings';
import type { systemSettingsSchema } from '@schema/system';
import { type FormEvent, type ReactNode, useEffect, useState } from 'react';
import type { z } from 'zod';
import { Experiments } from '@/components/experiments';
import { Leave, People } from '@/components/household';
import { ForServer } from '@/components/for-server';
import { Loading } from '@/components/load';
import { Notice } from '@/components/notice';
import { Page } from '@/components/shell';
import { Sharing } from '@/components/sharing';
import { StartNow } from '@/components/start-now';
import { Tvs } from '@/components/tvs';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { postJson } from '@/lib/api';
import { TRAKT_RETURN_PATH, traktWays } from '@/lib/trakt';
import { useLoad } from '@/lib/use-load';

type Settings = z.infer<typeof settingsPageSchema>;
type Save = z.input<typeof settingsSaveSchema> | z.input<typeof systemSettingsSchema>;

export const panel = 'flex min-w-0 flex-col gap-3 rounded-lg border bg-card p-4';

/** A field with why it was refused, and whether `config.json` still counts for it. */
export function Setting({ label, id, errors, saved, hint, ...input }: {
  label: string;
  id: string;
  errors: Record<string, string>;
  saved?: boolean;
  hint?: string;
} & React.ComponentProps<typeof Input>) {
  const error = errors[id];
  const about = [hint && `${id}-hint`, saved && `${id}-saved`, error && `${id}-error`].filter(Boolean).join(' ');
  return (
    <div className="flex min-w-0 flex-col gap-1">
      <label htmlFor={id} className="font-semibold">
        {label}
      </label>
      <Input id={id} name={id} aria-invalid={!!error} aria-describedby={about || undefined} {...input} />
      {hint && (
        <span id={`${id}-hint`} className="text-sm text-muted-foreground">
          {hint}
        </span>
      )}
      {saved && (
        <span id={`${id}-saved`} className="text-sm text-muted-foreground">
          Saved here
        </span>
      )}
      {error && (
        <span id={`${id}-error`} role="alert" className="text-sm font-bold text-destructive">
          {label} {error}.
        </span>
      )}
    </div>
  );
}

type SectionProps = {
  title: string;
  /** What a change does and when it shows. */
  about: string;
  /** What the fields hold, so that they start anew once it has changed. */
  held: unknown;
  /** What to send, from the fields that were changed. */
  body: (changed: Record<string, string>) => Save;
  /** The name of the field that was refused, from its place in what was sent. */
  fieldOf?: (place: string, sent: Save) => string;
  reload: () => Promise<unknown>;
  children: (errors: Record<string, string>) => ReactNode;
  after?: ReactNode;
  /** Where it is saved, if not with the household's. */
  api?: string;
};

/** Only what was changed is sent, so that a page left open undoes nothing that was saved elsewhere. */
const changedIn = (form: HTMLFormElement) =>
  Object.fromEntries(
    [...form.elements].flatMap((input) =>
      input instanceof HTMLInputElement && input.value !== input.defaultValue ? [[input.name, input.value]] : [],
    ),
  );

export function Section({ title, about, held, body, fieldOf = (place) => place, reload, children, after, api = '/api/settings' }: SectionProps) {
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [said, setSaid] = useState<{ text: string; bad?: boolean }>();
  const [busy, setBusy] = useState(false);
  const save = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const changed = changedIn(event.currentTarget);
    if (!Object.keys(changed).length) {
      setErrors({});
      setSaid({ text: 'Nothing was changed.' });
      return;
    }
    const change = body(changed);
    setBusy(true);
    setSaid(undefined);
    const sent = await postJson(api, change);
    if (sent.ok) await reload();
    setErrors(sent.ok ? {} : Object.fromEntries(Object.entries(sent.fields ?? {}).map(([place, why]) => [fieldOf(place, change), why])));
    setSaid(sent.ok ? { text: 'Saved.' } : { text: sent.error, bad: true });
    setBusy(false);
  };
  const id = title.toLowerCase().replaceAll(' ', '-');
  return (
    <section aria-labelledby={id} className={panel}>
      <h2 id={id}>{title}</h2>
      <p className="text-sm text-muted-foreground">{about}</p>
      {/* The server says what is wrong, at the field */}
      <form noValidate onSubmit={(event) => void save(event)} className="flex flex-col gap-3">
        <fieldset disabled={busy} className="contents">
          <div key={JSON.stringify(held)} className="flex flex-col gap-3">
            {children(errors)}
          </div>
          {said && <Notice bad={said.bad}>{said.text}</Notice>}
          <Button type="submit" aria-label={`Save ${title.toLowerCase()}`} className="min-[900px]:self-start min-[900px]:px-8">
            Save
          </Button>
        </fieldset>
      </form>
      {after}
    </section>
  );
}

export function Recheck({ recheck, reload, api = '/api/settings' }: { recheck: NonNullable<Settings['recheck']>; reload: () => Promise<unknown>; api?: string }) {
  const [error, setError] = useState<string>();
  const [sending, setSending] = useState(false);
  const ask = async () => {
    setSending(true);
    const sent = await postJson(`${api}/recheck`);
    setError(sent.ok ? undefined : sent.error);
    await reload();
    setSending(false);
  };
  const { films, minutes, waiting } = recheck;
  return (
    <div className="flex flex-col gap-2 border-t pt-3">
      <p className="text-sm">
        {api === '/api/settings' ? 'After a new region' : 'After a household has a new region'}, ask for the home release dates again: {films} {films === 1 ? 'film' : 'films'}, about {minutes}{' '}
        {minutes === 1 ? 'minute' : 'minutes'}, run by the scheduler.{' '}
        {api === '/api/settings' ? 'Then make the rows, or wait for tomorrow’s.' : 'The next rows count with them.'}
      </p>
      {waiting && <Notice>Asked for. It starts when the scheduler is free.</Notice>}
      {error && <Notice bad>{error}</Notice>}
      <Button variant="answer" className="min-[900px]:self-start min-[900px]:px-8" disabled={sending || waiting} onClick={() => void ask()}>
        Ask for home release dates again
      </Button>
    </div>
  );
}

const SENDING = [
  { key: 'marks', label: 'Mark films as watched', hint: 'A film answered as seen. Series are left out.', sent: 'marked' },
  {
    key: 'likes',
    label: 'Send likes and loves',
    hint: 'Liked it as liked; loved it and all-time favourite as loved. Stremio does not say who else can see them.',
    sent: 'sent',
  },
] as const;

/** What _Yes_ would change, a line for each kind, also where that is none. */
const changes = ({ marksAdded, marksRemoved, likesSet, likesRemoved }: Settings['stremio']['replace']) =>
  (
    [
      [marksAdded, 'film marked as watched', 'films marked as watched'],
      [marksRemoved, 'film no longer marked', 'films no longer marked'],
      [likesSet, 'like or love set', 'likes and loves set'],
      [likesRemoved, 'like or love taken away', 'likes and loves taken away'],
    ] as const
  ).map(([count, one, many]) => `${count} ${count === 1 ? one : many}`);

/** The one switch that takes something away (SPEC §4.4): it counts what it would change, and asks once. */
function Replace({ stremio, reload }: { stremio: Settings['stremio']; reload: () => Promise<unknown> }) {
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const { replace, marks, likes } = stremio;
  const { state } = replace;
  const step = async (next: z.infer<typeof replaceStepSchema>) => {
    setBusy(true);
    const sent = await postJson('/api/settings/stremio/replace', next);
    setError(sent.ok ? undefined : sent.error);
    await reload();
    setBusy(false);
  };
  // The scheduler counts: the page looks again until it has
  useEffect(() => {
    if (state !== 'counting' || replace.failed) return;
    const timer = setInterval(() => void reload(), 3000);
    return () => clearInterval(timer);
  }, [state, replace.failed, reload]);
  const uncounted = [marks.on && !replace.marks && 'films', likes.on && !replace.likes && 'likes and loves'].filter(Boolean);
  return (
    <div className="flex flex-col gap-2 border-t pt-3">
      <label className="flex min-h-11 gap-3">
        <input
          type="checkbox"
          className="mt-1 size-6 shrink-0 accent-primary"
          checked={state === 'on'}
          disabled={busy || (state === 'off' && !marks.on && !likes.on)}
          onChange={(event) => void step({ step: event.target.checked ? 'count' : 'off' })}
          aria-describedby="stremio-replace"
        />
        <span className="flex min-w-0 flex-col">
          <span className="font-semibold">stralgo’s answers replace what is in Stremio</span>
          <span id="stremio-replace" className="text-sm text-muted-foreground">
            What you answer here goes over what was set in Stremio. Fine and didn’t like it take a like or love away, and so
            do I’d watch it and wouldn’t watch it where nobody has seen the title. A film somebody has seen is marked, also
            where it was left part way, which puts its position back to 0. A film nobody has seen loses its mark. This cannot
            be undone. A device that was offline may lose a play to a change made here, more often now that more is changed.
            It goes for what is switched on above.
          </span>
        </span>
      </label>
      {state === 'counting' &&
        (replace.failed ? (
          <Notice bad>
            The changes could not be counted. <a href="/status">Is it working?</a>
          </Notice>
        ) : (
          <Notice>Counting what would change. Nothing is written meanwhile.</Notice>
        ))}
      {state === 'counted' && (
        <>
          <p className="text-sm">
            Switching this on changes this in Stremio, and it cannot be undone.
            {stremio.startsAt && ` The films wait until ${stremio.startsAt}, with the others.`}
          </p>
          <ul className="list-disc pl-5 text-sm">
            {changes(replace).map((line) => (
              <li key={line}>{line}</li>
            ))}
          </ul>
          <Button variant="answer" className="min-[900px]:self-start min-[900px]:px-8" disabled={busy} onClick={() => void step({ step: 'confirm', countedAt: replace.countedAt! })}>
            Yes, replace
          </Button>
        </>
      )}
      {(state === 'counted' || state === 'counting') && (
        <Button variant="outline" className="min-[900px]:self-start min-[900px]:px-8" disabled={busy} onClick={() => void step({ step: 'off' })}>
          Cancel
        </Button>
      )}
      {state === 'on' && uncounted.length > 0 && (
        <p className="text-sm">
          The {uncounted.join(' and the ')} are not replaced, as they were off when this was switched on. Switch this off and on
          again.
        </p>
      )}
      {error && <Notice bad>{error}</Notice>}
    </div>
  );
}

/** The two things written to the account, each with its own switch (SPEC §4.4). A tap saves. */
function Stremio({ stremio, saved, reload }: { stremio: Settings['stremio']; saved: (name: string) => boolean; reload: () => Promise<unknown> }) {
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const { startsAt, problem } = stremio;
  const set = async (key: 'marks' | 'likes', on: boolean) => {
    setBusy(true);
    const sent = await postJson('/api/settings', { group: 'stremio', stremio: { [key]: on } } satisfies Save);
    setError(sent.ok ? undefined : sent.error);
    await reload();
    setBusy(false);
  };
  return (
    <section aria-labelledby="stremio" className={panel}>
      <h2 id="stremio">Written to Stremio</h2>
      <p className="text-sm text-muted-foreground">
        Sent about a minute after you answer. Everybody who shares the account sees it. Switched off, what was sent stays.
      </p>
      {problem && (
        <Notice bad>
          Nothing is sent until Stremio is connected. <a href="/status">Is it working?</a>
        </Notice>
      )}
      {SENDING.map(({ key, label, hint, sent }) => (
        <label key={key} className="flex min-h-11 gap-3">
          <input
            type="checkbox"
            className="mt-1 size-6 shrink-0 accent-primary"
            checked={stremio[key].on}
            disabled={busy}
            onChange={(event) => void set(key, event.target.checked)}
            aria-describedby={`stremio-${key}`}
          />
          <span className="flex min-w-0 flex-col">
            <span className="font-semibold">{label}</span>
            <span id={`stremio-${key}`} className="text-sm text-muted-foreground">
              {hint} {stremio[key].sent} {sent}, {stremio[key].waiting} {stremio[key].on ? 'waiting' : 'not sent'}.
              {saved(`stremio.${key}`) && ' Saved here.'}
            </span>
          </span>
        </label>
      ))}
      <Replace stremio={stremio} reload={reload} />
      {startsAt && <p className="text-sm">The films start on {startsAt}.</p>}
      {startsAt && <StartNow reload={reload} />}
      {error && <Notice bad>{error}</Notice>}
    </section>
  );
}

/** How the household's one application is registered at Trakt, and the address to give there (SPEC §8.3). */
function TraktSteps({ connected }: { connected: number }) {
  const [copied, setCopied] = useState(false);
  const address = `${location.origin}${TRAKT_RETURN_PATH}`;
  return (
    <>
      <ol className="list-decimal pl-5 text-sm">
        <li>
          Sign in at Trakt, open{' '}
          <a href="https://app.trakt.tv/settings/apps" target="_blank" rel="noopener noreferrer" className="underline">
            your apps
          </a>{' '}
          and create one, under any name. Trakt asks for a GitHub account once.
        </li>
        <li>Give it the two redirect addresses below, one to a line.</li>
        <li>Leave it a Development application, and invite there whoever else at home will connect.</li>
        <li>Copy its client id into the field here. Nothing else is asked for.</li>
      </ol>
      <div className="flex min-w-0 flex-col gap-1">
        <label htmlFor="trakt-address" className="font-semibold">
          Redirect address
        </label>
        <Input id="trakt-address" readOnly value={address} onFocus={(event) => event.target.select()} />
        {/* No clipboard over plain HTTP: the field can be selected there */}
        {navigator.clipboard && (
          <Button
            type="button"
            variant="quiet"
            className="self-start"
            onClick={() => void navigator.clipboard.writeText(address).then(() => setCopied(true))}
          >
            {copied ? 'Copied' : 'Copy the address'}
          </Button>
        )}
        <span className="text-sm text-muted-foreground">
          {traktWays(location, false)[0] === 'code'
            ? 'Over plain HTTP nobody is sent back here: signing in is with a code.'
            : 'This is the address you have stralgo open at now.'}{' '}
          The second, for signing in with a code, is <code className="block break-all">urn:ietf:wg:oauth:2.0:oob</code>
        </span>
      </div>
      {connected > 0 && (
        <Notice bad>
          {connected === 1 ? 'An account is' : `${connected} accounts are`} connected. With another client id,{' '}
          {connected === 1 ? 'it has' : 'each has'} to sign in again from its next renewal, within a week.
        </Notice>
      )}
    </>
  );
}

/** The changed fields of a group, by their names in it: `rows.picks` is `picks`. */
export const within = <Value,>(group: string, changed: Record<string, string>, read: (text: string) => Value) =>
  Object.fromEntries(Object.entries(changed).map(([field, text]) => [field.slice(group.length + 1), read(text)]));

const ROWS = [
  { key: 'picked', label: 'What you put on the TV', people: 0 },
  { key: 'shared', label: 'Shared rows', people: 2 },
  { key: 'viewer', label: 'Each viewer’s rows', hint: '{name} stands for the viewer’s name', people: 2 },
  { key: 'single', label: 'Your rows', people: 1 },
  { key: 'picks', label: 'Weekly picks', people: 0 },
  { key: 'because', label: 'Because you watched', people: 0 },
] as const;

export const LIMITS = [
  { key: 'maxPerRunUsd', label: 'Dollars a run' },
  { key: 'maxPerMonthUsd', label: 'Dollars a month' },
] as const;

function Sections({ settings, reload }: { settings: Settings; reload: () => Promise<unknown> }) {
  const { viewers, rows, region, releaseRegions, language, timezone, zones, times, limits, saved, recheck, stremio, trakt, forServer, invited } = settings;
  const here = (name: string) => saved.includes(name);
  // A row only a household of one or of several has
  const shownRows = ROWS.filter(({ people }) => !people || (people === 1) === (viewers.length === 1));
  return (
    <div className="flex flex-col gap-5 min-[900px]:grid min-[900px]:grid-cols-2 min-[900px]:items-start">
      <Stremio stremio={stremio} saved={here} reload={reload} />
      <Tvs />
      <Section
        title="Trakt"
        about="Set up once for the household. Each viewer then connects their own account under Other services, with a tap."
        held={trakt.clientId}
        reload={reload}
        body={(changed) => ({ group: 'trakt', traktClientId: changed.traktClientId!.trim() })}
      >
        {(errors) => (
          <>
            <TraktSteps connected={trakt.connected} />
            <Setting
              id="traktClientId"
              label="Client ID"
              defaultValue={trakt.clientId}
              errors={errors}
              saved={here('trakt.clientId')}
              autoCapitalize="none"
              autoCorrect="off"
              autoComplete="off"
              spellCheck={false}
            />
          </>
        )}
      </Section>
      {invited && <People viewers={viewers} full={invited.full} reload={reload} />}
      <Section
        title="Viewers’ names"
        about="Shows in the app at once. In the names of the rows in Stremio, after the addon is installed again there."
        held={viewers}
        reload={reload}
        body={(changed) => ({
          group: 'viewers',
          viewers: Object.entries(changed).map(([field, name]) => ({ slug: field.slice('viewers.'.length), name: name.trim() })),
        })}
        fieldOf={(place, sent) => `viewers.${'viewers' in sent ? sent.viewers[Number(place.split('.')[1])]?.slug : ''}`}
      >
        {(errors) =>
          viewers.map(({ slug, name }, index) => (
            <Setting
              key={slug}
              id={`viewers.${slug}`}
              label={viewers.length > 1 ? `Viewer ${index + 1}` : 'Your name'}
              defaultValue={name}
              errors={errors}
              saved={here(`viewers.${slug}`)}
              maxLength={60}
              autoComplete="off"
            />
          ))
        }
      </Section>

      <Section
        title="Names of the rows"
        about="The app shows them at once. Stremio keeps the old names until the addon is installed again there."
        held={rows}
        reload={reload}
        body={(changed) => ({ group: 'rows', rows: within('rows', changed, (name) => name.trim()) })}
      >
        {(errors) =>
          shownRows.map(({ key, label, ...row }) => (
            <Setting
              key={key}
              id={`rows.${key}`}
              label={label}
              hint={'hint' in row ? row.hint : undefined}
              defaultValue={rows[key]}
              errors={errors}
              saved={here(`rows.${key}`)}
              maxLength={60}
              autoComplete="off"
            />
          ))
        }
      </Section>

      <Section
        title={forServer ? 'Region' : 'Region and language'}
        about={`${forServer ? '' : 'Dates in the app change at once. '}New releases are looked for in the region from the next weekly run, and the rows change at the next rebuild.${forServer ? '' : ' Titles looked up from now on come in the language; those stored keep theirs.'}`}
        held={[region, releaseRegions, language]}
        reload={reload}
        body={({ region, releaseRegions, language }) => ({
          group: 'place',
          region: region?.trim().toUpperCase(),
          releaseRegions: releaseRegions?.toUpperCase().split(/[\s,]+/).filter(Boolean),
          language: language?.trim(),
        })}
        fieldOf={(place) => place.split('.')[0]!}
        after={recheck && <Recheck recheck={recheck} reload={reload} />}
      >
        {(errors) => (
          <>
            <Setting id="region" label="Region" hint="Two letters, such as GB" defaultValue={region} errors={errors} saved={here('region')} autoCapitalize="characters" autoComplete="off" />
            <Setting id="releaseRegions" label="Release regions" hint="Where a film’s home release counts, such as GB, US. Where it is the region alone, it changes with it" defaultValue={releaseRegions.join(', ')} errors={errors} saved={here('releaseRegions')} autoCapitalize="characters" autoComplete="off" />
            {forServer ? (
              <div className="flex flex-col gap-1">
                <span className="font-semibold">Language: {language}</span>
                <ForServer />
              </div>
            ) : (
              <Setting id="language" label="Language" hint="Such as en-GB" defaultValue={language} errors={errors} saved={here('language')} autoCapitalize="none" autoComplete="off" />
            )}
          </>
        )}
      </Section>

      <Section
        title="Time zone"
        about="Holds at once: the jobs run at their times in it, and views and answers are counted under its days, so today may be counted under another day. A job whose time has passed there today waits for its next turn. A paid job that has just run does not run again for it."
        held={timezone}
        reload={reload}
        body={(changed) => ({ group: 'timezone', timezone: changed.timezone!.trim() })}
      >
        {(errors) => (
          <>
            <Setting id="timezone" label="Time zone" hint="Such as Europe/London" defaultValue={timezone} errors={errors} saved={here('timezone')} list="zones" autoCapitalize="none" autoComplete="off" />
            <datalist id="zones">
              {zones.map((zone) => (
                <option key={zone} value={zone} />
              ))}
            </datalist>
          </>
        )}
      </Section>

      <Section
        title="Times of the jobs"
        about="The scheduler takes a new time within a minute, with no restart. A time that has passed today waits for its next turn. A paid job that has just run does not run again."
        held={times}
        reload={reload}
        body={(changed) => ({ group: 'times', times: within('times', changed, (at) => at) })}
      >
        {(errors) =>
          times.map(({ job, name, weekly, at }) => (
            <Setting
              key={job}
              id={`times.${job}`}
              label={weekly ? `${name} (Sundays)` : name}
              type="time"
              defaultValue={at}
              errors={errors}
              saved={here(`times.${job}`)}
            />
          ))
        }
      </Section>

      {limits && (
        <Section
          title="Spending limits"
          about="What sorting titles into categories may cost through the Claude API. Holds from the next run. The weekly picks and the dossiers have no limit in dollars here: set one for the key in the Claude Console."
          held={limits}
          reload={reload}
          body={(changed) => ({ group: 'limits', limits: within('limits', changed, Number) })}
        >
          {(errors) =>
            LIMITS.map(({ key, label }) => (
              <Setting
                key={key}
                id={`limits.${key}`}
                label={label}
                type="number"
                inputMode="decimal"
                min="0"
                step="any"
                defaultValue={limits[key]}
                errors={errors}
                saved={here(`limits.${key}`)}
              />
            ))
          }
        </Section>
      )}

      {forServer && (
        <section aria-labelledby="for-server" className={panel}>
          <h2 id="for-server">Times of the shared jobs, and spending limits</h2>
          <ForServer />
        </section>
      )}

      {forServer && <Sharing />}

      <div className="min-w-0 min-[900px]:col-span-2">
        <Experiments />
      </div>

      {invited && <Leave name={invited.name} />}
    </div>
  );
}

/** What a member has of this page, once there is somebody to share results with. */
export const MemberSettingsPage = () => (
  <Page>
    <h1>Settings</h1>
    <p>The admin of your household sets the rest.</p>
    <Sharing />
  </Page>
);

export function SettingsPage() {
  const { data, failed, reload } = useLoad<Settings>('/api/settings');
  const loaded = !!data;
  // A link to a section comes before its data does
  useEffect(() => {
    if (loaded && location.hash) document.getElementById(location.hash.slice(1))?.scrollIntoView();
  }, [loaded]);
  return (
    <Page wide className="min-[900px]:max-w-5xl">
      <h1>Settings</h1>
      <p>
        What is saved here holds from then on{data?.invited ? '.' : ', with no restart.'}
        {data && !data.invited && (
          <>
            {' '}
            For a field marked “Saved here”, <code>config.json</code> on the server no longer counts. The others are still as the
            file has them.
          </>
        )}
      </p>
      {!data ? <Loading failed={failed} retry={reload} /> : <Sections settings={data} reload={reload} />}
    </Page>
  );
}
