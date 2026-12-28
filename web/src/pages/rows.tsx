import type { rowsPageSchema } from '@schema/rows';
import { useRef, useState } from 'react';
import type { z } from 'zod';
import { Loading } from '@/components/load';
import { Poster } from '@/components/poster';
import { Page } from '@/components/shell';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { useLoad } from '@/lib/use-load';
import { ratingText } from '../title/facts';
import { useOpenTitle } from '../title/openable';

type Run = NonNullable<z.infer<typeof rowsPageSchema>['run']>;
type Row = Run['rows'][number];
type Item = Row['items'][number];

const figure = (value: number | boolean | null) =>
  typeof value === 'boolean' ? (value ? 'yes' : 'no') : (value?.toFixed(3) ?? '–');

/** Why one title is where it is: the reason, and the figures behind it. */
function Why({ row, item, open }: { row: Row; item: Item; open: () => void }) {
  return (
    <>
      <SheetHeader className="px-0 pb-0 min-[900px]:pr-10">
        <SheetTitle>{item.name}</SheetTitle>
        <SheetDescription>
          {row.title}, place {item.rank}. {item.reason}
        </SheetDescription>
      </SheetHeader>
      <Button variant="outline" className="min-h-11" onClick={open}>
        About {item.name}
      </Button>
      {row.anchored && (
        <p className="text-sm text-muted-foreground">
          This row is in order of similarity to the one title watched. Its figures do not compare with another row’s.
        </p>
      )}
      <table className="w-full border-collapse text-sm tabular-nums">
        <caption className="sr-only">Score breakdown</caption>
        <thead>
          <tr className="border-b text-left">
            <th scope="col" className="py-1.5">
              Part
            </th>
            <th scope="col" className="py-1.5 text-right">
              Score
            </th>
          </tr>
        </thead>
        <tbody>
          {item.parts.map(({ name, value }) => (
            <tr key={name} className="border-b">
              <td className="py-1.5 capitalize">{name}</td>
              <td className="py-1.5 text-right">{figure(value)}</td>
            </tr>
          ))}
          <tr>
            <th scope="row" className="py-1.5 text-left">
              {row.anchored ? 'Similarity' : 'Total'}
            </th>
            <th className="py-1.5 text-right">{figure(item.score)}</th>
          </tr>
        </tbody>
      </table>
    </>
  );
}

export function RowsPage() {
  const { data, failed, reload } = useLoad<z.infer<typeof rowsPageSchema>>('/api/rows');
  const [why, setWhy] = useState<{ row: Row; item: Item }>();
  const opener = useRef<HTMLElement>(null);
  const title = useOpenTitle();
  const run = data?.run;
  return (
    <Page wide className="min-[900px]:max-w-6xl">
      <h1>Today’s rows</h1>
      {!data && <Loading failed={failed} retry={reload} />}
      {data && !run && <p className="text-muted-foreground">No run yet. The rows appear after the first rebuild.</p>}
      {run && <p className="text-sm text-muted-foreground">Latest run: {run.when}. Tap a title to see why it is there.</p>}
      {run?.rows.map((row) => (
        <section key={row.id}>
          <h2 className="mb-2.5">{row.title}</h2>
          <ul className="grid grid-cols-3 gap-3 min-[900px]:grid-cols-6 min-[1200px]:grid-cols-8">
            {row.items.map((item) => (
              // Rows off screen cost nothing to lay out
              <li key={item.rank} className="[content-visibility:auto] [contain-intrinsic-size:auto_16rem]">
                <button
                  type="button"
                  className="flex w-full flex-col gap-1 rounded-md text-left"
                  onClick={(event) => {
                    opener.current = event.currentTarget;
                    setWhy({ row, item });
                  }}
                >
                  <Poster src={item.poster} name="" className="aspect-2/3 w-full object-cover" />
                  <b className="text-sm leading-tight font-semibold break-words">{item.name}</b>
                  {item.rating !== undefined && <span className="text-xs">{ratingText(item.rating)}</span>}
                  <span className="text-xs text-muted-foreground">{item.reason}</span>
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
      <Sheet open={Boolean(why)} onOpenChange={(open) => !open && setWhy(undefined)}>
        <SheetContent
          side="bottom"
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            opener.current?.focus();
          }}
          className="max-h-[85dvh] overflow-y-auto rounded-t-lg bg-popover px-4 pb-[calc(1rem+env(safe-area-inset-bottom,0px))] min-[900px]:inset-y-0 min-[900px]:right-0 min-[900px]:left-auto min-[900px]:max-h-none min-[900px]:w-104 min-[900px]:max-w-none min-[900px]:rounded-none min-[900px]:border-l"
        >
          {why && <Why row={why.row} item={why.item} open={() => title.open(why.item.titleId)} />}
          {title.sheet}
        </SheetContent>
      </Sheet>
    </Page>
  );
}
