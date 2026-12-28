import type { dossierPageSchema, dossierSavedSchema } from '@schema/dossier';
import { type FormEvent, useEffect, useState } from 'react';
import type { z } from 'zod';
import { Loading } from '@/components/load';
import { Notice } from '@/components/notice';
import type { Session, Viewer } from '@/components/session';
import { Page } from '@/components/shell';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { postJson } from '@/lib/api';
import { useLoad } from '@/lib/use-load';
import { cn } from '@/lib/utils';

type Data = z.infer<typeof dossierPageSchema>;
type Subject = Data['subjects'][number];

const REFRESH = {
  on: 'Refresh from all the answers',
  off: 'Refresh is switched off',
  'no key': 'Refresh needs a Claude API key',
};

const AREA = 'w-full rounded-md border border-input bg-card px-3 py-2.5 leading-normal';

const anchor = (slug: string) => (slug ? `viewer-${slug}` : 'shared');

function useHash() {
  const [hash, setHash] = useState(location.hash);
  useEffect(() => {
    const changed = () => setHash(location.hash);
    window.addEventListener('hashchange', changed);
    return () => window.removeEventListener('hashchange', changed);
  }, []);
  return hash.slice(1);
}

type FormProps = {
  subject: Subject;
  limits: Data['limits'];
  /** Called as a save is sent, and with its outcome once it is stored. */
  sending: () => void;
  saved: (missed: number | null) => Promise<unknown>;
};

/** The current version, to correct. What it was filled from stays the base of the edit, however long it is open. */
function Edit({ subject, limits, sending, saved }: FormProps) {
  const [from] = useState(subject.versions[0]!);
  const [notes, setNotes] = useState(from.notes);
  const [body, setBody] = useState(from.body);
  const [note, setNote] = useState('');
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const save = async (event: FormEvent) => {
    event.preventDefault();
    setBusy(true);
    sending();
    const sent = await postJson<z.infer<typeof dossierSavedSchema>>('/api/dossier', {
      viewer: subject.slug,
      base: from.version,
      body,
      notes,
      note,
    });
    setError(sent.ok ? undefined : sent.error);
    if (sent.ok) await saved(sent.data.missed);
    setBusy(false);
  };
  return (
    <form onSubmit={(event) => void save(event)} className="flex flex-col gap-3 rounded-lg border bg-card p-4">
      <p className="text-sm text-muted-foreground">
        Version {from.version} · {from.source} · {from.when}
      </p>
      <label className="flex flex-col gap-1 font-semibold">
        Your notes
        <span className="text-sm font-normal text-muted-foreground">Only people write here, and nothing rewrites them.</span>
        <textarea
          rows={4}
          maxLength={limits.notes}
          value={notes}
          onChange={({ target }) => setNotes(target.value)}
          className={cn(AREA, 'font-normal')}
        />
      </label>
      <label className="flex flex-col gap-1 font-semibold">
        The dossier
        <span className="text-sm font-normal text-muted-foreground">What the curator is told. Strike what is wrong.</span>
        <textarea
          rows={14}
          maxLength={limits.body}
          required
          value={body}
          onChange={({ target }) => setBody(target.value)}
          className={cn(AREA, 'font-normal')}
        />
      </label>
      <Input
        maxLength={limits.note}
        placeholder="What did you change? (one line)"
        aria-label="What did you change?"
        value={note}
        onChange={({ target }) => setNote(target.value)}
      />
      {error && <Notice bad>{error}</Notice>}
      <Button type="submit" disabled={busy}>
        Save
      </Button>
    </form>
  );
}

/** Writes a draft from the answers, without a model: while there is no dossier, or only a draft. */
function Draft({ subject, reload }: { subject: Subject; reload: () => Promise<unknown> }) {
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const current = subject.versions[0];
  if (current && current.source !== 'draft') return null;
  const ask = async () => {
    setBusy(true);
    const sent = await postJson('/api/dossier/draft', { viewer: subject.slug });
    setError(sent.ok ? undefined : sent.error);
    if (sent.ok) await reload();
    setBusy(false);
  };
  return (
    <section className="flex flex-col gap-2 rounded-lg border bg-card p-4">
      <h2>{current ? 'Draft again' : 'First draft'}</h2>
      <p className="text-sm text-muted-foreground">
        Written from the answers and the watch history, at no cost. Once you edit it, it is never drafted over.
      </p>
      {subject.draftWaiting && <p role="status">A draft is asked for: reload in a minute.</p>}
      {error && <Notice bad>{error}</Notice>}
      <Button
        variant="answer"
        // The first draft stands alone, across both columns
        className={current ? undefined : 'min-[900px]:self-start min-[900px]:px-8'}
        disabled={busy || subject.draftWaiting}
        onClick={() => void ask()}
      >
        {current ? 'Draft again from the answers' : 'Write a first draft'}
      </Button>
    </section>
  );
}

function Refresh({ subject, refresh, reload }: { subject: Subject; refresh: Data['refresh']; reload: () => Promise<unknown> }) {
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const spent = refresh === 'on' && subject.askedToday;
  const ask = async () => {
    setBusy(true);
    const sent = await postJson('/api/dossier/refresh', { viewer: subject.slug });
    setError(sent.ok ? undefined : sent.error);
    if (sent.ok) await reload();
    setBusy(false);
  };
  return (
    <section className="flex flex-col gap-2 rounded-lg border bg-card p-4">
      <h2>Refresh</h2>
      <p className="text-sm text-muted-foreground">Writes the dossier afresh from all the answers. Your notes are not touched.</p>
      {subject.waiting && (
        <p role="status">A refresh is asked for. It starts soon: reload in a few minutes.</p>
      )}
      {subject.last && (
        <p className="text-sm">
          Last refresh {subject.last.when}: {subject.last.outcome}
        </p>
      )}
      {error && <Notice bad>{error}</Notice>}
      <Button variant="answer" disabled={busy || refresh !== 'on' || subject.waiting || spent} onClick={() => void ask()}>
        {spent ? 'Refreshed today, ask again tomorrow' : REFRESH[refresh]}
      </Button>
    </section>
  );
}

type DossierProps = { subject: Subject; data: Data; shown: boolean; reload: () => Promise<boolean> };

/** One dossier. It stays in the page while another is shown, so that an edit not yet saved is still there after. */
function Dossier({ subject, data, shown, reload }: DossierProps) {
  // Counts the saves, so that the form is filled again after one and not otherwise
  const [filled, setFilled] = useState(0);
  const [result, setResult] = useState<{ missed: number | null }>();
  const saved = async (missed: number | null) => {
    // Without the new version at hand, filling the form again would bring the old text back
    if (await reload()) setFilled((count) => count + 1);
    setResult({ missed });
  };
  if (!subject.versions.length) {
    return (
      <div hidden={!shown}>
        <Draft subject={subject} reload={reload} />
      </div>
    );
  }
  return (
    <div className={shown ? 'contents' : 'hidden'}>
      {result && (
        <Notice bad={result.missed !== null}>
          {result.missed === null
            ? 'Saved.'
            : `Version ${result.missed} was saved while you were editing. Your change is saved too, and is now the current one. What you did not change is as in version ${result.missed}, which is in the history below: copy over what yours should keep.`}
        </Notice>
      )}
      <div className="grid items-start gap-5 min-[900px]:grid-cols-2">
        <Edit
          key={filled}
          subject={subject}
          limits={data.limits}
          sending={() => setResult(undefined)}
          saved={saved}
        />
        <div className="flex min-w-0 flex-col gap-5">
          <Draft subject={subject} reload={reload} />
          <Refresh subject={subject} refresh={data.refresh} reload={reload} />
          <section>
            <h2>History</h2>
            {subject.versions.map((version) => (
              <details key={version.version} className="border-b">
                <summary className="flex min-h-11 cursor-pointer items-center py-1">
                  Version {version.version} · {version.source} · {version.when}
                  {version.note && ` · ${version.note}`}
                </summary>
                {version.notes && <p className="pb-2 break-words whitespace-pre-wrap">Notes: {version.notes}</p>}
                <p className="pb-3 break-words whitespace-pre-wrap">{version.body}</p>
              </details>
            ))}
          </section>
        </div>
      </div>
    </div>
  );
}

export function DossierPage({ session, viewer }: { session: Session; viewer: Viewer | undefined }) {
  const { data, failed, reload } = useLoad<Data>('/api/dossier');
  const hash = useHash();
  if (!data) {
    return (
      <Page wide>
        <h1>Dossier</h1>
        <Loading failed={failed} retry={reload} />
      </Page>
    );
  }
  const { subjects } = data;
  const subject =
    subjects.find(({ slug }) => anchor(slug) === hash) ?? subjects.find(({ slug }) => slug === viewer?.slug);
  const title = !subject
    ? 'Dossier'
    : !subject.slug
      ? 'Shared dossier'
      : subject.slug === session.viewer
        ? 'Your dossier'
        : `${subject.name}’s dossier`;
  // While the caller answers for somebody, the header names that one and the page may hold another's
  const other = viewer && viewer.slug !== session.viewer ? viewer : undefined;
  const theirs = other?.account && `What is written about ${other.name} is on their own account, and not open to you.`;
  const whose =
    other &&
    [
      subject?.slug && subject.slug !== other.slug && `This is ${subject.slug === session.viewer ? 'your own' : `${subject.name}’s`}, not ${other.name}’s.`,
      !(subject && !subject.slug) && theirs,
    ]
      .filter(Boolean)
      .join(' ');
  // With no viewer of these pages, every dossier the caller may open. Otherwise theirs and the shared one
  const others = subjects.filter(
    ({ slug }) => slug !== subject?.slug && (!viewer || slug === viewer.slug || !slug),
  );

  return (
    <Page wide>
      <h1>{title}</h1>
      {whose && <p className="text-muted-foreground">{whose}</p>}
      {others.length > 0 && (
        <p className="flex flex-wrap gap-x-4">
          {others.map(({ slug, name }) => (
            <a key={slug} href={`#${anchor(slug)}`} className="inline-flex min-h-11 items-center underline underline-offset-3">
              {!slug ? 'Shared dossier' : slug === session.viewer ? 'Your dossier' : `${name}’s dossier`}
            </a>
          ))}
        </p>
      )}
      {!subject && !subjects.length && <p className="text-muted-foreground">Every viewer’s dossier is on their own account.</p>}
      {failed && <Loading failed retry={reload} />}
      {subjects.map((one) => (
        <Dossier key={one.slug} subject={one} data={data} shown={one === subject} reload={reload} />
      ))}
    </Page>
  );
}
