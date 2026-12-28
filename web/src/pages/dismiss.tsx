import type { dismissPageSchema } from '@schema/dismiss';
import { type FormEvent, useRef, useState } from 'react';
import type { z } from 'zod';
import { Loading } from '@/components/load';
import { Notice } from '@/components/notice';
import { Poster } from '@/components/poster';
import type { Session, Viewer } from '@/components/session';
import { Page } from '@/components/shell';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { WhoButtons } from '@/components/who-buttons';
import { postJson } from '@/lib/api';
import { useLoad } from '@/lib/use-load';
import { useTap } from '../deck/use-tap';
import { CloseOnly } from '../search/groups';

type Data = z.infer<typeof dismissPageSchema>;
type Entry = Data['sections'][number]['entries'][number];
type Act = (body: object, said: string) => void;
type Tap = ReturnType<typeof useTap>;

type EntryProps = {
  entry: Entry;
  data: Data;
  session: Session;
  /** Whose pages these are, if anyone's. */
  viewer: Viewer | undefined;
  busy: boolean;
  act: Act;
  tap: Tap;
};

function Title({ entry, data, session, viewer, busy, act, tap }: EntryProps) {
  const [asking, setAsking] = useState(false);
  const { viewers, household } = data;
  const several = viewers.length > 1;
  // The viewer of these pages, and with none every viewer the caller may answer for
  const mine = entry.notFor.filter((one) => !viewer || one.slug === viewer.slug);
  const seen = (slugs: string[]) => act({ title: entry.titleId, seen: slugs }, `Seen elsewhere: ${entry.name}.`);
  const outline = 'min-h-11 text-sm aria-pressed:border-2 aria-pressed:border-foreground aria-pressed:bg-secondary aria-pressed:text-foreground';
  return (
    <li className="flex flex-col gap-2.5 border-b py-3 min-[900px]:flex-row min-[900px]:flex-wrap min-[900px]:items-center min-[900px]:gap-x-6">
      <div className="flex gap-3 min-[900px]:flex-1">
        <Poster src={entry.poster} name="" className="h-18 w-12 shrink-0 object-cover" />
        <span className="min-w-0">
          <b className="font-semibold">{entry.name}</b>
          <span className="block text-sm text-muted-foreground">{entry.about}</span>
          {entry.said.length > 0 && <span className="block text-sm">{entry.said.join(' · ')}</span>}
        </span>
      </div>
      <div role="group" aria-label={entry.name} className="flex flex-wrap gap-2">
        {mine.map(({ slug, name }) => (
          <Button
            key={slug}
            variant="answer"
            className={outline}
            disabled={busy}
            {...tap(() => act({ title: entry.titleId, not: slug }, `Not for ${name}: ${entry.name}.`))}
          >
            {slug === session.viewer ? 'Not for me' : `Not for ${name}`}
          </Button>
        ))}
        {household && several && (
          <Button
            variant="answer"
            className={outline}
            disabled={busy}
            aria-pressed={entry.forUs}
            {...tap(() => act({ title: entry.titleId, us: true }, `Not for us: ${entry.name}.`))}
          >
            Not for us
          </Button>
        )}
        {household && (
          <Button
            variant="answer"
            className={outline}
            disabled={busy}
            aria-pressed={!several ? entry.seenBy.length > 0 : undefined}
            aria-expanded={several ? asking : undefined}
            {...tap(() => (several ? setAsking(!asking) : seen(viewers.map(({ slug }) => slug))))}
          >
            Seen elsewhere
          </Button>
        )}
      </div>
      {asking && (
        <div className="flex flex-col gap-2 min-[900px]:ml-auto min-[900px]:w-104">
          <p className="font-semibold">Who had seen it?</p>
          <WhoButtons
            viewers={viewers}
            label={`Who had seen ${entry.name}?`}
            current={entry.seenBy}
            disabled={busy}
            tap={tap}
            choose={seen}
          />
        </div>
      )}
    </li>
  );
}

const inAddress = () => new URLSearchParams(location.search).get('q') ?? '';
const address = (words: Record<string, string>) => `/api/dismiss?${new URLSearchParams(words)}`;

export function DismissPage({ session, viewer }: { session: Session; viewer: Viewer | undefined }) {
  const [query, setQuery] = useState(inAddress);
  // The group of the results that was opened, which is then shown alone
  const [group, setGroup] = useState<string>();
  const { data, failed, reload } = useLoad<Data>(query ? address({ q: query, ...(group && { group }) }) : '/api/dismiss');
  const [busy, setBusy] = useState(false);
  const [said, setSaid] = useState<{ text: string; bad?: boolean }>();
  const shown = useRef<string>(undefined);
  const tap = useTap(shown);
  const look = (next: string) => {
    setQuery(next);
    setGroup(undefined);
    history.replaceState(null, '', next ? `?${new URLSearchParams({ q: next })}` : location.pathname);
  };
  const search = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    look(String(new FormData(event.currentTarget).get('q') ?? '').trim());
  };
  const act: Act = async (body, done) => {
    setBusy(true);
    const sent = await postJson('/api/dismiss', body);
    if (sent.ok) await reload();
    setSaid(sent.ok ? { text: done } : { text: `That is not saved. ${sent.error}`, bad: true });
    setBusy(false);
  };

  return (
    <Page wide>
      <h1>Not for me</h1>
      <form onSubmit={search} role="search" className="flex gap-2 min-[900px]:max-w-md">
        <Input type="search" name="q" maxLength={100} defaultValue={query} aria-label="Find a title" placeholder="Find a title" />
        <Button type="submit" className="shrink-0">
          Search
        </Button>
      </form>
      <p className="flex flex-wrap gap-x-4">
        <a href="#recent" className="inline-flex min-h-11 items-center underline underline-offset-3">
          Recent actions
        </a>
        {query && (
          <a href="/dismiss" className="inline-flex min-h-11 items-center underline underline-offset-3">
            Today’s rows
          </a>
        )}
      </p>
      {viewer?.account && <p>What is not for {viewer.name} is theirs to say. For your own rows, go back to yours.</p>}
      <p className="text-sm text-muted-foreground">A change shows in the rows once they are rebuilt.</p>
      {said && (
        <div className="sticky top-[calc(0.5rem+env(safe-area-inset-top,0px))] z-10">
          <Notice bad={said.bad}>{said.text}</Notice>
        </div>
      )}
      {!data ? (
        <Loading failed={failed} retry={reload} />
      ) : (
        <>
          {failed && <Loading failed retry={reload} />}
          {!data.sections.length && (
            <p className="text-muted-foreground">
              {data.query
                ? 'No title found. A title that is missing from the catalogue cannot be added here yet.'
                : 'No rows yet. Search for a title.'}
            </p>
          )}
          {data.sections.length > 0 && data.sections.every(({ close }) => close) && <CloseOnly />}
          {data.sections.map(({ heading, entries, key, total }) => (
            <section key={key ?? heading}>
              <h2>{heading}</h2>
              <ul>
                {entries.map((entry) => (
                  <Title
                    key={entry.titleId}
                    entry={entry}
                    data={data}
                    session={session}
                    viewer={viewer}
                    busy={busy}
                    act={act}
                    tap={tap}
                  />
                ))}
              </ul>
              {/* What was found by name is narrowed by typing more, and the rest is opened */}
              {key && key !== 'titles' && total! > entries.length && !group && (
                <Button variant="quiet" className="min-h-11" onClick={() => setGroup(key)}>
                  {`Show all ${total}`}
                  <span className="sr-only">: {heading}</span>
                </Button>
              )}
              {group && total! > entries.length && <p>The {entries.length} best known of {total}.</p>}
            </section>
          ))}
          {data.more && <p>More titles match. Type more of the name.</p>}
          <section id="recent">
            <h2>Recent actions</h2>
            {!data.recent.length && <p className="text-muted-foreground">None.</p>}
            <ul>
              {data.recent.map((action) => (
                <li key={`${action.what}${action.undo.at}${action.titleId}`} className="flex items-center gap-3 border-b py-3">
                  <span className="min-w-0 flex-1">
                    <b className="font-semibold">{action.name}</b>
                    <span className="block text-sm text-muted-foreground">
                      {action.about} · {action.what}, {action.when}
                    </span>
                  </span>
                  <Button variant="quiet" disabled={busy} {...tap(() => act(action.undo, `Undone: ${action.name}.`))}>
                    Undo<span className="sr-only">: {action.what}, {action.name}</span>
                  </Button>
                </li>
              ))}
            </ul>
          </section>
        </>
      )}
    </Page>
  );
}
