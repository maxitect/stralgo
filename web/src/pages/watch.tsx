import type { rowsPageSchema } from '@schema/rows';
import type { z } from 'zod';
import { Loading } from '@/components/load';
import { Poster } from '@/components/poster';
import type { Session } from '@/components/session';
import { Page } from '@/components/shell';
import { useLoad } from '@/lib/use-load';
import { useOpenTitle } from '../title/openable';

/** The rows that serve whoever is signed in, or the viewer they answer for (`slug`), each a line of posters to swipe (SPEC §8.3). */
export function WatchPage({ session, slug }: { session: Session; slug?: string }) {
  const { data, failed, reload } = useLoad<z.infer<typeof rowsPageSchema>>(slug ? `/api/rows/${slug}` : '/api/rows');
  const title = useOpenTitle();
  const run = data?.run;
  return (
    <Page wide className="min-[900px]:max-w-6xl">
      <div className="flex items-baseline justify-between gap-4">
        <h1>Watch</h1>
        {session.labelled && (
          <a href="/in-common" className="-my-3 py-3 font-semibold underline underline-offset-3">
            In common
          </a>
        )}
      </div>
      {!data && <Loading failed={failed} retry={reload} />}
      {data && !run?.rows.length && <p className="text-muted-foreground">No rows yet. They appear after the first rebuild.</p>}
      {run?.rows.map((row) => (
        <section key={row.id} className="min-w-0">
          <h2 className="mb-2.5">{row.title}</h2>
          {/* Out to the edges of the screen, so that a poster cut off there says that there is more. The room above and
              below holds the focus ring, and a swipe past the end leaves the page where it is */}
          <ul className="-mx-4 -my-1.5 flex snap-x scroll-px-4 gap-3 overflow-x-auto overscroll-x-contain px-4 py-1.5 min-[900px]:-mx-8 min-[900px]:scroll-px-8 min-[900px]:px-8">
            {row.items.map(({ titleId, name, poster }) => (
              <li key={titleId} className="w-28 shrink-0 snap-start min-[900px]:w-36">
                <button type="button" className="flex w-full flex-col gap-1 rounded-md text-left" onClick={() => title.open(titleId)}>
                  <Poster src={poster} name="" className="aspect-2/3 w-full object-cover" />
                  <span className="line-clamp-2 text-sm leading-tight break-words">{name}</span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ))}
      {run && run.offTaste.length > 0 && (
        <section>
          <h2>Picks left out as off taste</h2>
          <p className="text-sm text-muted-foreground">
            Each scored no higher than the pool median of the viewers it was picked for.
          </p>
          <ul className="min-[900px]:columns-3 min-[900px]:gap-8">
            {run.offTaste.map((name, index) => (
              <li key={index} className="border-b py-2">
                {name}
              </li>
            ))}
          </ul>
        </section>
      )}
      {run && <p className="text-sm text-muted-foreground">Chosen {run.when}.</p>}
      {title.sheet}
    </Page>
  );
}
