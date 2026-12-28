import type { titleSummarySchema } from '@schema/title';
import { useCallback, useContext } from 'react';
import type { z } from 'zod';
import { Loading } from '@/components/load';
import { Poster } from '@/components/poster';
import { WatchTitle } from '@/components/put-on-tv';
import { Page } from '@/components/shell';
import { useLoad } from '@/lib/use-load';
import { usePlaced } from '../category/place';
import { TitleCategories } from './categories';
import { FactLines } from './fact-lines';
import { ImdbName } from './imdb-name';
import { OwnTitle } from './loaded';
import { TitleViewer } from './viewer';
import { Why } from './why';

/** A title for somebody who answers for no viewer: what is known of it, and no answers. */
function Facts({ id }: { id: string }) {
  const { data, failed, reload } = useLoad<z.infer<typeof titleSummarySchema>>(`/api/title/${id}`);
  // Its genres follow what is put right under _Categories_
  usePlaced(useCallback((_, title) => title === id && void reload(), [id, reload]));
  return (
    <Page>
      {!data ? (
        <>
          {failed && <h1>No title to show</h1>}
          <Loading failed={failed} retry={reload} />
        </>
      ) : (
        <>
          <Poster src={data.poster} name="" className="mx-auto aspect-2/3 w-48 object-cover" />
          <div className="text-center">
            <h1>
              <ImdbName id={data.id} name={data.name} />
            </h1>
            <p className="text-sm text-muted-foreground">
              {[data.type === 'series' ? 'Series' : 'Film', data.year, data.genres.slice(0, 3).join(', ')].filter(Boolean).join(' · ')}
              <FactLines facts={data.facts} />
            </p>
            {/* Its text stays in the middle in a wide window too: this page has one column */}
            <div className="text-sm text-muted-foreground min-[900px]:[&>span]:justify-center">
              <Why id={data.id} />
            </div>
          </div>
          <WatchTitle id={data.id} type={data.type} />
          {/* The button is higher than its line, and must not make the page so */}
          <div className="flex items-center justify-between gap-3 text-muted-foreground [&_button]:-my-2.5">
            <p>You answer for no viewer yet.</p>
            <TitleCategories id={data.id} />
          </div>
        </>
      )}
    </Page>
  );
}

/** A title by its id, for whoever's page this is. */
export function AnyTitle({ id, onAnswered }: { id: string; onAnswered?: (value: string | undefined) => void }) {
  const { slug } = useContext(TitleViewer);
  return slug ? <OwnTitle id={id} slug={slug} onAnswered={onAnswered} /> : <Facts id={id} />;
}
