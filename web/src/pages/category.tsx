import type { categoryPageSchema, categorySearchSchema } from '@schema/category';
import { Search } from 'lucide-react';
import { type FormEvent, useCallback, useContext, useState } from 'react';
import type { z } from 'zod';
import { Loading } from '@/components/load';
import { Poster } from '@/components/poster';
import { Page } from '@/components/shell';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { getJson } from '@/lib/api';
import { useLoad } from '@/lib/use-load';
import { SubjectAnswer } from '../category/answer';
import { CategoryLink } from '../category/link';
import { type Place, PlaceRow, usePlaced } from '../category/place';
import { CloseOnly } from '../search/groups';
import { AnyTitle } from '../title/any';
import { ImdbName } from '../title/imdb-name';
import { TitleName, TitlePicture } from '../title/links';
import { useTitleOverlay } from '../title/overlay';
import { TitleSheet } from '../title/sheet';
import { TitleViewer } from '../title/viewer';

type Data = z.infer<typeof categoryPageSchema>;
type Title = Data['titles'][number];
type Found = z.infer<typeof categorySearchSchema>;

type ListProps = {
  titles: Title[];
  category: string;
  /** How each title stands since it was changed on this page. */
  changed: Record<string, Place>;
  open: (title: string) => void;
};

const Titles = ({ titles, category, changed, open }: ListProps) => (
  <ul className="min-[900px]:grid min-[900px]:grid-cols-2 min-[900px]:gap-x-6">
    {titles.map(({ id, name, about, poster, place }) => {
      const what = (
        <>
          <TitleName name={name} open={() => open(id)} />
          <span className="block text-sm text-muted-foreground">{about}</span>
        </>
      );
      return (
        <li key={id} className="flex items-center gap-3 border-b py-3">
          <TitlePicture open={() => open(id)}>
            <Poster src={poster} name="" className="h-18 w-12 shrink-0 object-cover" />
          </TitlePicture>
          {place ? (
            <PlaceRow category={category} title={id} name={name} place={changed[id] ?? place}>
              {what}
            </PlaceRow>
          ) : (
            <span className="min-w-0 flex-1">{what}</span>
          )}
        </li>
      );
    })}
  </ul>
);

/** One genre, concept, universe, person, studio or channel: the viewer's answer about it, and its titles (SPEC §8.3). */
export function CategoryPage({ category }: { category: string }) {
  const { slug } = useContext(TitleViewer);
  const base = `/api/category/${category}`;
  const { data, failed, reload } = useLoad<Data>(base);
  const [more, setMore] = useState<Title[]>([]);
  const [found, setFound] = useState<Found | 'loading' | 'failed'>();
  const [changed, setChanged] = useState<Record<string, Place>>({});
  const [stuck, setStuck] = useState(false);
  usePlaced(
    useCallback((of: string, title: string, place: Place) => of === category && setChanged((before) => ({ ...before, [title]: place })), [category]),
  );
  const overlay = useTitleOverlay();
  if (!data) {
    return (
      <Page>
        {failed && <h1>No category to show</h1>}
        <Loading failed={failed} retry={reload} />
      </Page>
    );
  }
  const titles = [...data.titles, ...more];
  const search = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const q = String(new FormData(event.currentTarget).get('q') ?? '').trim();
    if (!q) return setFound(undefined);
    setFound('loading');
    getJson<Found>(`${base}/search?${new URLSearchParams({ q })}`).then(setFound, () => setFound('failed'));
  };
  // Those taken out since are no longer among the ones the server counts
  const from = titles.filter((one) => (changed[one.id] ?? one.place)?.belongs !== false).length;
  const next = () =>
    getJson<Data>(`${base}?${new URLSearchParams({ from: String(from) })}`).then(
      (part) => {
        setStuck(false);
        setMore((before) => [...before, ...part.titles.filter((one) => !titles.some((have) => have.id === one.id))]);
      },
      () => setStuck(true),
    );
  const list = (shown: Title[]) => (
    <Titles
      titles={shown}
      category={category}
      changed={changed}
      open={overlay.open}
    />
  );
  return (
    <Page wide>
      <div>
        <h1>{data.imdbId ? <ImdbName id={data.imdbId} name={data.name} /> : data.name}</h1>
        <p className="text-sm text-muted-foreground">{[data.roles, data.about].filter(Boolean).join(' · ')}</p>
      </div>
      {slug && (
        <div className="min-[900px]:max-w-md">
          <SubjectAnswer slug={slug} subject={data.subject} />
        </div>
      )}
      <div className="flex flex-col gap-2 min-[900px]:max-w-md">
        <form onSubmit={search} role="search" className="flex gap-2">
          <Input type="search" name="q" maxLength={100} aria-label={`Search in ${data.name}`} placeholder="Name of a film or series" />
          <Button type="submit" aria-label="Search" className="shrink-0">
            <Search aria-hidden="true" className="size-5" />
          </Button>
        </form>
        {data.correctable && (
          <p className="text-sm text-muted-foreground">
            A title taken out or put in is so for everyone in your household, and is no answer about your taste. Rows follow a while after: what
            is put in something you answered “Never” leaves yours.
          </p>
        )}
        {data.madeOf && (
          <p className="text-sm text-muted-foreground">
            Worked out from{' '}
            {data.madeOf.categories.map((one, i) => (
              <span key={one.key}>
                {i > 0 && ' or '}
                <CategoryLink href={`/category/${one.key}`} className="underline underline-offset-3">
                  {one.name}
                </CategoryLink>
              </span>
            ))}{' '}
            and what is {data.madeOf.country}: each title says how it stands in both. What is wrong in the first is best taken out there, and then
            leaves here too. What is not {data.madeOf.country} is taken out here.
          </p>
        )}
        {data.spoken && <p className="text-sm text-muted-foreground">{data.spoken}. What is wrong is put right here.</p>}
      </div>
      {found === 'loading' && <p className="text-muted-foreground">Loading…</p>}
      {found === 'failed' && <p role="alert">Can’t search now. Try again.</p>}
      {found && typeof found === 'object' && (
        <>
          {found.close && <CloseOnly />}
          <section aria-label={`In ${data.name}`}>
            <h2>In {data.name}</h2>
            {found.titles.length ? list(found.titles) : <p className="text-muted-foreground">Nothing here by that name.</p>}
          </section>
          {found.others.length > 0 && (
            <section aria-label="Not in it">
              <h2>Not in it</h2>
              {list(found.others)}
            </section>
          )}
        </>
      )}
      {!found && (
        <>
          {data.corrected.length > 0 && (
            <details>
              <summary className="min-h-11 cursor-pointer py-2.5 font-semibold">Put right by hand</summary>
              {list(data.corrected)}
            </details>
          )}
          <section aria-label="Titles">
            {titles.length ? list(titles) : <p className="text-muted-foreground">No titles yet.</p>}
            {stuck && <p role="alert">Can’t load more now. Try again.</p>}
            {titles.length < data.total && (
              <Button variant="quiet" className="min-h-11" onClick={() => void next()}>
                Show more
              </Button>
            )}
          </section>
        </>
      )}
      <TitleSheet overlay={overlay}>{(title) => <AnyTitle id={title} />}</TitleSheet>
    </Page>
  );
}
