import type { titlePlaceSchema } from '@schema/rows';
import { useContext } from 'react';
import type { z } from 'zod';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle, SheetTrigger } from '@/components/ui/sheet';
import { useLoad } from '@/lib/use-load';
import { TitleViewer } from './viewer';

type Place = NonNullable<z.infer<typeof titlePlaceSchema>['place']>;

const figure = (value: number | boolean | null) =>
  typeof value === 'boolean' ? (value ? 'yes' : 'no') : (value?.toFixed(3) ?? '–');

/** The figures behind a title's place in its row, for the admin. */
function Breakdown({ place, breakdown }: { place: Place; breakdown: NonNullable<Place['breakdown']> }) {
  return (
    <Sheet>
      {/* As high as a finger needs, and no higher to the line */}
      <SheetTrigger className="-my-3 shrink-0 py-3 font-semibold underline underline-offset-3">Why this?</SheetTrigger>
      <SheetContent
        side="bottom"
        className="max-h-[85dvh] overflow-y-auto rounded-t-lg bg-popover px-4 pb-[calc(1rem+env(safe-area-inset-bottom,0px))] text-left text-foreground min-[900px]:inset-y-0 min-[900px]:right-0 min-[900px]:left-auto min-[900px]:max-h-none min-[900px]:w-104 min-[900px]:max-w-none min-[900px]:rounded-none min-[900px]:border-l"
      >
        <SheetHeader className="px-0 pb-0 min-[900px]:pr-10">
          <SheetTitle>Why this?</SheetTitle>
          <SheetDescription>
            {place.row}, place {place.rank}. {place.reason}
          </SheetDescription>
        </SheetHeader>
        {breakdown.anchored && (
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
            {breakdown.parts.map(({ name, value }) => (
              <tr key={name} className="border-b">
                <td className="py-1.5 capitalize">{name}</td>
                <td className="py-1.5 text-right">{figure(value)}</td>
              </tr>
            ))}
            <tr>
              <th scope="row" className="py-1.5 text-left">
                {breakdown.anchored ? 'Similarity' : 'Total'}
              </th>
              <th className="py-1.5 text-right">{figure(breakdown.score)}</th>
            </tr>
          </tbody>
        </table>
      </SheetContent>
    </Sheet>
  );
}

/**
 * The line of a title's page that says why it is, or is not, recommended. `note` says why not, and then stands in
 * place of the row's reason. The reason of another viewer's row is in the admin's breakdown alone.
 */
export function Why({ id, note }: { id: string; note?: string }) {
  const { slug } = useContext(TitleViewer);
  // The entry of the history says which row it was opened from
  const row = (history.state as { row?: unknown } | null)?.row;
  const { data } = useLoad<z.infer<typeof titlePlaceSchema>>(
    `/api/rows/title/${id}${typeof row === 'string' ? `?${new URLSearchParams({ row })}` : ''}`,
  );
  const place = data?.place;
  const reason = place && (!place.viewer || place.viewer === slug) ? place.reason : undefined;
  return (
    // A line kept, whether there is something to say or not
    <span className="flex min-h-5 items-start justify-center gap-2 leading-5 min-[900px]:justify-start">
      <span className="line-clamp-2 min-w-0">{note ?? reason}</span>
      {place?.breakdown && <Breakdown place={place} breakdown={place.breakdown} />}
    </span>
  );
}
