import type { searchPageSchema } from '@schema/title-search';
import { Search } from 'lucide-react';
import { type FormEvent, useContext, useEffect, useRef, useState } from 'react';
import type { z } from 'zod';
import { Loading } from '@/components/load';
import { Poster } from '@/components/poster';
import { PutOnTv } from '@/components/put-on-tv';
import { Page } from '@/components/shell';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { getJson } from '@/lib/api';
import { useLoad } from '@/lib/use-load';
import { DescribeButton, NOT_NEAR } from '../deck/described';
import { Lookup } from '../deck/lookup';
import { LABELS, UNSEEN } from '../deck/rate-answers';
import { saved } from '../deck/saved';
import { SEEN } from '../deck/seen';
import { CloseOnly, GroupHeading, NOTHING } from '../search/groups';
import { AnyTitle } from '../title/any';
import { TitleName, TitlePicture } from '../title/links';
import { ownDeck } from '../title/loaded';
import { useTitleOverlay } from '../title/overlay';
import { TitleSheet } from '../title/sheet';
import { TitleViewer } from '../title/viewer';

type Data = z.infer<typeof searchPageSchema>;
type Title = Data['groups'][number]['titles'][number];

// While somebody types: asked once they stop
const PAUSE_MS = 250;

const MAX_LETTERS = 100;

const inAddress = () => (new URLSearchParams(location.search).get('q') ?? '').slice(0, MAX_LETTERS);

/** The search on every page (SPEC §8.3). */
export function SearchPage() {
  const { slug } = useContext(TitleViewer);
  const base = slug ? `/api/search/${slug}` : '/api/search';
  const [typed, setTyped] = useState(inAddress);
  const [query, setQuery] = useState(() => inAddress().trim());
  const { data, failed, reload } = useLoad<Data>(`${base}?${new URLSearchParams({ q: query })}`);
  // The groups opened, each with what has been read of it, and the answers given since they were read
  const [opened, setOpened] = useState<Record<string, Title[]>>({});
  const [answered, setAnswered] = useState<Record<string, Pick<Title, 'opinion' | 'givenBy' | 'note'>>>({});
  const [described, setDescribed] = useState<{ query: string; titles: Title[] }>();
  const overlay = useTitleOverlay();
  const shown = useRef<Data>(undefined);
  const latest = useRef(query);

  useEffect(() => {
    const words = typed.trim();
    // With a title over the list, the address is the title's
    if (words === query || overlay.id) return;
    const timer = setTimeout(() => look(words), PAUSE_MS);
    return () => clearTimeout(timer);
  });
  const look = (words: string) => {
    latest.current = words;
    setQuery(words);
    setOpened({});
    history.replaceState(history.state, '', words ? `?${new URLSearchParams({ q: words })}` : location.pathname);
  };
  const search = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    look(typed.trim());
  };
  // The results of the last words stay while the next are on their way, so that nothing jumps under a finger
  if (data) shown.current = data;
  const groups = query ? (data ?? shown.current)?.groups : undefined;

  // What was found by description is one more group, while the words are the same
  const near = described?.query === query ? described.titles : undefined;
  const shownGroups: Data['groups'] = [
    ...(groups ?? []),
    ...(near?.length
      ? [{ key: 'description', kind: 'description' as const, label: 'Nearest to your description', total: near.length, close: false, titles: near }]
      : []),
  ];

  // An answer changes why a title is not recommended, which only the server can say, once it has the answer
  const follow = (id: string, value: string | undefined) => {
    const put = (now: (typeof answered)[string]) => setAnswered((before) => ({ ...before, [id]: now }));
    put({ opinion: value as Title['opinion'], givenBy: undefined, note: undefined });
    const deck = ownDeck(slug!);
    void saved(deck, id)
      .then(() => deck.one(id))
      .then(({ current, givenBy, note }) => put({ opinion: current as Title['opinion'], givenBy, note }), () => {});
  };

  const more = async (key: string, have: Title[]) => {
    // What is shown may still be of the words before
    if (!data) return;
    const params = new URLSearchParams({ q: query, group: key, from: String(have.length) });
    const next = await getJson<Data>(`${base}?${params}`).catch(() => null);
    const found = next?.groups[0]?.titles;
    // The words may have changed while it was on its way
    if (found && latest.current === query) setOpened((before) => ({ ...before, [key]: [...have, ...found] }));
  };

  return (
    <Page wide>
      <h1>Search</h1>
      <form onSubmit={search} role="search" className="flex gap-2 min-[900px]:max-w-md">
        <Input
          type="search"
          name="q"
          autoFocus={!typed}
          maxLength={MAX_LETTERS}
          value={typed}
          onChange={(event) => setTyped(event.target.value)}
          aria-label="Name of a film, series, person or genre"
          placeholder="Title, person or genre"
        />
        <Button type="submit" aria-label="Search" className="shrink-0">
          <Search aria-hidden="true" className="size-5" />
        </Button>
      </form>
      {query && !data && (failed || !groups) && <Loading failed={failed} retry={reload} />}
      {groups && !groups.length && <p className="text-muted-foreground">{NOTHING}</p>}
      {shownGroups.length > 0 && (
        <div>
          {!!groups?.length && groups.every((group) => group.close) && <CloseOnly />}
          {shownGroups.map((group) => {
            const titles = opened[group.key] ?? group.titles;
            return (
              <section key={group.key} aria-label={group.label}>
                <GroupHeading group={group} as="h2" />
                <ul className="min-[900px]:grid min-[900px]:grid-cols-2 min-[900px]:gap-x-6">
                  {titles.map((title) => {
                    const { opinion: answer, givenBy, note } = { ...title, ...answered[title.id] };
                    const open = () => overlay.open(title.id);
                    return (
                      <li key={title.id} className="flex items-start gap-3 border-b py-3">
                        <TitlePicture open={open}>
                          <Poster src={title.poster} name="" className="h-18 w-12 shrink-0 object-cover" />
                        </TitlePicture>
                        <span className="min-w-0 flex-1">
                          <TitleName name={title.name} open={open} />
                          <span className="block text-sm text-muted-foreground">
                            {[title.type === 'series' ? 'Series' : 'Film', title.year].filter(Boolean).join(' · ')}
                          </span>
                          {answer && (
                            <span className="block text-sm">
                              {[LABELS[answer], givenBy && `answered by ${givenBy}`].filter(Boolean).join(', ')}
                            </span>
                          )}
                          {note && <span className="block text-sm text-muted-foreground">{note}</span>}
                          <PutOnTv id={title.id} className="mt-1.5 flex" />
                        </span>
                      </li>
                    );
                  })}
                </ul>
                {titles.length < group.total && (
                  <Button variant="quiet" className="min-h-11" onClick={() => void more(group.key, titles)}>
                    {`Show more of ${group.total}`}
                    <span className="sr-only">: {group.label}</span>
                  </Button>
                )}
              </section>
            );
          })}
        </div>
      )}
      {near && !near.length && <p className="text-muted-foreground">{NOT_NEAR}</p>}
      {slug && data && query && !near && (
        <DescribeButton
          key={`described ${query}`}
          deck={ownDeck(slug)}
          slug={slug}
          query={query}
          answerField="opinion"
          found={(cards) =>
            latest.current === query &&
            setDescribed({ query, titles: cards.map((card) => ({ ...card, opinion: card.current as Title['opinion'] })) })
          }
        />
      )}
      {slug && data && query && (
        <Lookup
          as="h2"
          key={query}
          deck={ownDeck(slug)}
          slug={slug}
          query={query}
          subject="title"
          labels={{ ...SEEN, ...UNSEEN }}
          title={(id, answered) => <AnyTitle id={id} onAnswered={answered} />}
        />
      )}
      <TitleSheet overlay={overlay}>
        {(id) => <AnyTitle id={id} onAnswered={(value) => follow(id, value)} />}
      </TitleSheet>
    </Page>
  );
}
