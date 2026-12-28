import type { inCommonSchema } from '@schema/in-common';
import { useState } from 'react';
import type { z } from 'zod';
import { Loading } from '@/components/load';
import { Poster } from '@/components/poster';
import { Page } from '@/components/shell';
import { Button } from '@/components/ui/button';
import { useLoad } from '@/lib/use-load';
import { useOpenTitle } from '../title/openable';

type Data = z.infer<typeof inCommonSchema>;
type Group = Data['groups'][number];
type Names = [string, string];

const HEADINGS: Record<Group['key'], (names: Names) => string> = {
  bothLiked: ([first, second]) => `${first} and ${second} both like`,
  bothDisliked: ([first, second]) => `${first} and ${second} both didn’t like`,
  firstLikedSecondNot: ([first, second]) => `${first} liked, ${second} didn’t`,
  secondLikedFirstNot: ([first, second]) => `${second} liked, ${first} didn’t`,
  firstLikedSecondWould: ([first, second]) => `${first} liked, ${second} would watch`,
  secondLikedFirstWould: ([first, second]) => `${second} liked, ${first} would watch`,
};

// A group can hold hundreds, so it opens on the most telling
const SHOWN = 8;

const counted = (count: number) => `${count} ${count === 1 ? 'title' : 'titles'}`;

function Titles({ group, names, open }: { group: Group; names: Names; open: (id: string) => void }) {
  const [all, setAll] = useState(false);
  const { key, titles, genres, people } = group;
  return (
    <section aria-labelledby={key} className="flex min-w-0 flex-col gap-2 rounded-lg border bg-card p-4">
      <h2 id={key}>{HEADINGS[key](names)}</h2>
      <p className="text-sm text-muted-foreground">{titles.length ? counted(titles.length) : 'None yet.'}</p>
      {genres.length > 0 && <p className="text-sm">Genres that stand out: {genres.join(', ')}</p>}
      {people.length > 0 && <p className="text-sm">People who stand out: {people.join(', ')}</p>}
      {titles.length > 0 && (
        <ul className="grid grid-cols-4 gap-2">
          {(all ? titles : titles.slice(0, SHOWN)).map(({ id, name, poster }) => (
            <li key={id}>
              <button type="button" onClick={() => open(id)} className="block w-full">
                <Poster src={poster} name={name} className="aspect-2/3 w-full object-cover" />
              </button>
            </li>
          ))}
        </ul>
      )}
      {!all && titles.length > SHOWN && (
        <Button variant="quiet" className="self-start" onClick={() => setAll(true)}>
          Show all {titles.length}
        </Button>
      )}
    </section>
  );
}

const select = 'min-h-12 w-full rounded-md border border-input bg-card px-3 font-normal';

/** Which two, where the household has more. */
function Choose({ viewers, pair }: Pick<Data, 'viewers' | 'pair'>) {
  const choose = (at: number, slug: string) => {
    const next = [pair[0].slug, pair[1].slug];
    // Naming the other of the two swaps them
    if (next[1 - at] === slug) next[1 - at] = next[at]!;
    next[at] = slug;
    location.assign(`/in-common?${new URLSearchParams({ first: next[0]!, second: next[1]! })}`);
  };
  return (
    <div className="grid grid-cols-2 gap-2.5">
      {pair.map((one, at) => (
        <label key={at} className="flex flex-col gap-1 text-sm font-semibold">
          {at === 0 ? 'Compare' : 'with'}
          <select value={one.slug} onChange={(event) => choose(at, event.target.value)} className={select}>
            {viewers.map(({ slug, name }) => (
              <option key={slug} value={slug}>
                {name}
              </option>
            ))}
          </select>
        </label>
      ))}
    </div>
  );
}

/** Two viewers' answers side by side. Where the caller answers for somebody else (`slug`), that viewer comes first. */
export function InCommonPage({ slug }: { slug?: string }) {
  const { data, failed, reload } = useLoad<Data>(`/api/in-common${location.search || (slug ? `?first=${slug}` : '')}`);
  const { open, sheet } = useOpenTitle();
  if (!data) {
    return (
      <Page wide>
        <h1>In common</h1>
        <Loading failed={failed} retry={reload} />
      </Page>
    );
  }
  const names: Names = [data.pair[0].name, data.pair[1].name];
  const elsewhere = data.answered - data.groups.reduce((sum, { titles }) => sum + titles.length, 0);
  return (
    <Page wide>
      <h1>In common</h1>
      {data.viewers.length > 2 && <Choose viewers={data.viewers} pair={data.pair} />}
      {data.answered === 0 ? (
        <p>
          {names[0]} and {names[1]} have no title in common yet. <i>Rate</i> asks each about what the other has seen.
        </p>
      ) : (
        <>
          <p className="text-muted-foreground">
            {counted(data.answered)} answered by both.
            {elsewhere > 0 && ` ${elsewhere} in none of these, such as one that both found fine.`}
            {data.given.map((count, at) => count > 0 && ` ${names[1 - at]} gave ${count} of ${names[at]}’s answers.`)}
          </p>
          <div className="contents min-[900px]:grid min-[900px]:grid-cols-2 min-[900px]:items-start min-[900px]:gap-5">
            {data.groups.map((group) => (
              <Titles key={group.key} group={group} names={names} open={open} />
            ))}
          </div>
        </>
      )}
      {sheet}
    </Page>
  );
}
