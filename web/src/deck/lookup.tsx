import type { additionReplySchema, lookupReplySchema, lookupSchema, startedSchema } from '@schema/lookup';
import { useEffect, useRef, useState } from 'react';
import type { z } from 'zod';
import { Notice } from '@/components/notice';
import { Poster } from '@/components/poster';
import { PutOnTv } from '@/components/put-on-tv';
import { Button } from '@/components/ui/button';
import { getJson, postJson } from '@/lib/api';
import { TitleName, TitlePicture } from '../title/links';
import { useTitleOverlay } from '../title/overlay';
import { TitleSheet } from '../title/sheet';
import type { Deck, DeckCard } from './deck';

export type Subject = z.infer<typeof lookupSchema>['subject'];
type Reply = z.infer<typeof lookupReplySchema>;
type Result = Reply['results'][number];
type Addition = z.infer<typeof additionReplySchema>;

const POLL_MS = 1500;
const OFFLINE = 'A lookup needs a connection. Try again when you are online.';

const wait = () => new Promise((resolve) => setTimeout(resolve, POLL_MS));

/** Reads `path` until `done`, or until the page part that asked is gone. */
function usePoll() {
  const alive = useRef(true);
  useEffect(() => {
    alive.current = true;
    return () => void (alive.current = false);
  }, []);
  return async <T,>(path: string, done: (reply: T) => boolean): Promise<T | undefined> => {
    while (alive.current) {
      const reply = await getJson<T>(path);
      if (done(reply)) return reply;
      await wait();
    }
    return undefined;
  };
}

/** Sends what starts a job, and gives its id or what to say. */
async function start(path: string, body: unknown): Promise<{ id: number } | { error: string }> {
  const sent = await postJson<z.infer<typeof startedSchema>>(path, body);
  if (sent.ok) return sent.data;
  return { error: sent.refused ? sent.error : OFFLINE };
}

type ResultProps = {
  deck: Deck<DeckCard>;
  base: string;
  lookup: number;
  result: Result;
  labels: Record<string, string>;
  /** A title's own card, where titles are looked up and the catalogue's can be opened. */
  title?: (id: string, answered: (value: string | undefined) => void) => React.ReactNode;
};

/** One thing TMDB found: answered as it is where the catalogue holds it, and added with its answer where not. */
function Found({ deck, base, lookup, result, labels, title }: ResultProps) {
  const poll = usePoll();
  const overlay = useTitleOverlay();
  const [answer, setAnswer] = useState(result.answer ?? '');
  const [said, setSaid] = useState<Addition>();
  // The title it became, where that is another entry's: it is answered like one the catalogue held
  const [covering, setCovering] = useState<NonNullable<Addition['title']>>();
  const titleId = result.id ?? covering?.id;
  const add = async (value: string) => {
    setAnswer(value);
    setSaid({ state: 'adding', message: 'Adding it…' });
    const fail = (message: string, state: Addition['state'] = 'failed') => {
      setAnswer('');
      setSaid({ state, message });
    };
    const body = { lookup, position: result.position, answer: value, at: Date.now() };
    const started = await start(`${base}/additions`, body);
    if ('error' in started) return fail(started.error);
    try {
      const reply = await poll<Addition>(`${base}/additions/${started.id}`, ({ state }) => state !== 'adding');
      if (!reply) return;
      if (reply.state !== 'added' && reply.state !== 'waiting') return fail(reply.message, reply.state);
      setSaid(reply);
      deck.refresh();
      if (!reply.title) return;
      setCovering(reply.title);
      setAnswer(reply.title.answer ?? '');
      if (title) overlay.open(reply.title.id);
    } catch {
      fail(OFFLINE);
    }
  };
  const choose = (value: string) => {
    if (!titleId) return void add(value);
    setAnswer(value);
    deck.set({ id: titleId, name: result.name, current: answer || undefined }, value);
    setSaid({ state: 'added', message: 'Saved.' });
  };
  const id = title ? titleId : undefined;
  const open = id ? () => overlay.open(id) : undefined;
  const image = result.image ? (
    <Poster src={result.image} name="" className="h-18 w-12 shrink-0 object-cover" />
  ) : (
    <span aria-hidden className="block h-18 w-12 shrink-0 rounded-md bg-secondary" />
  );
  return (
    <li className="flex flex-col gap-2 border-b py-3">
      <div className="flex items-start gap-3">
        {open ? <TitlePicture open={open}>{image}</TitlePicture> : image}
        <span className="min-w-0 flex-1">
          {open ? <TitleName name={result.name} open={open} /> : <b className="font-semibold">{result.name}</b>}
          <span className="block text-sm text-muted-foreground">{result.about}</span>
          {titleId && <span className="block text-sm">Already in the catalogue.</span>}
          {result.note && <span className="block text-sm text-muted-foreground">{result.note}</span>}
        </span>
      </div>
      <select
        aria-label={`Your answer: ${result.name}`}
        value={answer}
        disabled={said?.state === 'adding' || (!titleId && (said?.state === 'added' || said?.state === 'waiting'))}
        onChange={(event) => choose(event.target.value)}
        className="min-h-11 w-full rounded-md border border-input bg-card px-2"
      >
        <option value="" disabled>
          {titleId ? 'Answer' : 'This one: add it and answer'}
        </option>
        {Object.entries(labels).map(([value, label]) => (
          <option key={value} value={value}>
            {label}
          </option>
        ))}
      </select>
      {titleId && <PutOnTv id={titleId} />}
      {said && (
        <p role="status" className={said.state === 'failed' ? 'text-sm text-destructive' : 'text-sm'}>
          {said.message}
        </p>
      )}
      {title && (
        <TitleSheet overlay={overlay}>
          {(open) => (
            <>
              {open === covering?.id && <p className="px-4 text-center text-sm">{covering.said}</p>}
              {title(open, (value) => setAnswer(value ?? ''))}
            </>
          )}
        </TitleSheet>
      )}
    </li>
  );
}

type Props = {
  deck: Deck<DeckCard>;
  slug: string;
  query: string;
  subject: Subject;
  labels: Record<string, string>;
  title?: ResultProps['title'];
  /** The level of its heading, under those of the page it is on. */
  as?: 'h2' | 'h3';
};

/** The search at TMDB for what the catalogue's own search did not find (SPEC §8.3). */
export function Lookup({ deck, slug, query, subject, labels, title, as: Heading = 'h3' }: Props) {
  const poll = usePoll();
  const base = `/api/lookup/${slug}`;
  const [state, setState] = useState<'searching' | { error: string } | (Reply & { id: number })>();
  const search = async () => {
    setState('searching');
    const started = await start(base, { subject, query });
    if ('error' in started) return setState(started);
    try {
      const reply = await poll<Reply>(`${base}/${started.id}`, (found) => found.state !== 'searching');
      if (reply) setState({ ...reply, id: started.id });
    } catch {
      setState({ error: OFFLINE });
    }
  };
  if (!state || (state !== 'searching' && ('error' in state || state.state === 'failed'))) {
    return (
      <div className="flex flex-col gap-2 pt-2">
        {state && <Notice bad>{'error' in state ? state.error : 'TMDB did not answer. Try again.'}</Notice>}
        <Button variant="outline" onClick={() => void search()}>
          {state ? 'Look it up again' : 'Not here? Look it up at TMDB'}
        </Button>
      </div>
    );
  }
  if (state === 'searching') {
    return (
      <p role="status" className="pt-2 text-muted-foreground">
        Searching TMDB…
      </p>
    );
  }
  if (!state.results.length) return <p role="status">TMDB has nothing by that name.</p>;
  return (
    <section aria-label="Found at TMDB">
      <Heading className="pt-2 text-sm font-semibold text-muted-foreground">Found at TMDB</Heading>
      <ul>
        {state.results.map((result) => (
          <Found key={result.position} deck={deck} base={base} lookup={state.id} result={result} labels={labels} title={title} />
        ))}
      </ul>
    </section>
  );
}
