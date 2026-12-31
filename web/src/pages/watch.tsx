import type { rowsPageSchema } from '@schema/rows';
import type { verdictsLeftSchema } from '@schema/verdicts';
import { useEffect, useRef } from 'react';
import type { z } from 'zod';
import { Loading } from '@/components/load';
import { PickedList } from '@/components/picked-row';
import { Poster } from '@/components/poster';
import type { Session } from '@/components/session';
import { Page } from '@/components/shell';
import { Button } from '@/components/ui/button';
import { useLoad } from '@/lib/use-load';
import { usePicked } from '@/lib/use-picked';
import { useOpenTitle } from '../title/openable';

/** One row, as a line of posters to swipe. */
function Row({ row, open, action }: { row: Data['rows'][number]; open: (id: string, row: string) => void; action?: React.ReactNode }) {
  return (
    <section className="min-w-0">
      <div className="mb-2.5 flex items-baseline justify-between gap-3">
        <h2>{row.title}</h2>
        {action}
      </div>
      {/* Out to the edges of the screen, so that a poster cut off there says that there is more. The room above and
          below holds the focus ring, and a swipe past the end leaves the page where it is */}
      <ul className="-mx-4 -my-1.5 flex snap-x scroll-px-4 gap-3 overflow-x-auto overscroll-x-contain px-4 py-1.5 min-[900px]:-mx-8 min-[900px]:scroll-px-8 min-[900px]:px-8">
        {row.items.map(({ titleId, name, poster }) => (
          <li key={titleId} className="w-28 shrink-0 snap-start min-[900px]:w-36">
            <button type="button" className="flex w-full flex-col gap-1 rounded-md text-left" onClick={() => open(titleId, row.id)}>
              <Poster src={poster} name="" className="aspect-2/3 w-full object-cover" />
              <span className="line-clamp-2 text-sm leading-tight break-words">{name}</span>
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}

type Data = NonNullable<z.infer<typeof rowsPageSchema>['run']>;

/** The way to _Would you watch these?_, while the viewer has titles to judge. */
function ToJudge({ slug }: { slug: string }) {
  const { data } = useLoad<z.infer<typeof verdictsLeftSchema>>(`/api/verdicts/${slug}/left`);
  if (!data?.left) return null;
  return (
    <Button variant="outline" asChild className="h-auto min-h-11 self-start whitespace-normal">
      <a href={`/verdicts/${slug}`}>
        Would you watch these?
        <span className="rounded-full bg-secondary px-2 tabular-nums">{data.left}</span>
      </a>
    </Button>
  );
}

/** The rows that serve whoever is signed in, or the viewer they answer for (`slug`), each a line of posters to swipe (SPEC §8.3). */
export function WatchPage({ session, slug }: { session: Session; slug?: string }) {
  const { data, failed, reload } = useLoad<z.infer<typeof rowsPageSchema>>(slug ? `/api/rows/${slug}` : '/api/rows');
  const title = useOpenTitle();
  const picked = usePicked();
  // A title put on or taken off, on its card or in the list, changes the rows
  const held = picked?.items.map(({ titleId }) => titleId).join();
  const shown = useRef(held);
  useEffect(() => {
    // The first read says nothing new: the rows were read with it
    if (shown.current !== undefined && held !== shown.current) void reload();
    shown.current = held;
  }, [held, reload]);
  const run = data?.run;
  // The viewer whose rows are shown, which the admin's own view of every row has none of
  const whose = slug ?? session.viewer;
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
      {whose && <ToJudge slug={whose} />}
      {!data && <Loading failed={failed} retry={reload} />}
      {data && !data.picked && !run?.rows.length && <p className="text-muted-foreground">No rows yet. They appear after the first rebuild.</p>}
      {data?.picked && (
        <Row row={data.picked} open={title.open} action={<PickedList name={data.picked.title} />} />
      )}
      {run?.rows.map((row) => (
        <Row key={row.id} row={row} open={title.open} />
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
