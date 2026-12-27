import type { tasteChangesSchema } from '@schema/tastes';
import { useEffect, useState } from 'react';
import type { z } from 'zod';
import { Button } from '@/components/ui/button';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { getJson, postJson } from '@/lib/api';

/** Tells the viewer which of their answers were about genres that have left the list, until they answer anew (SPEC §8.3). */
export function TasteChanges({ slug }: { slug: string }) {
  const path = `/api/tastes/${slug}/changes`;
  const [changes, setChanges] = useState<z.infer<typeof tasteChangesSchema>>([]);
  useEffect(() => {
    // A page that cannot ask now asks the next time
    getJson<z.infer<typeof tasteChangesSchema>>(path).then(setChanges, () => {});
  }, [path]);
  return (
    <Sheet open={changes.length > 0} onOpenChange={(open) => !open && setChanges([])}>
      <SheetContent
        side="bottom"
        className="max-h-[85dvh] overflow-y-auto rounded-t-lg bg-popover px-4 pb-[calc(1rem+env(safe-area-inset-bottom,0px))] min-[900px]:inset-y-0 min-[900px]:right-0 min-[900px]:left-auto min-[900px]:max-h-none min-[900px]:w-104 min-[900px]:max-w-none min-[900px]:rounded-none min-[900px]:border-l"
      >
        <SheetHeader className="px-0 pb-0">
          <SheetTitle>Some categories have changed</SheetTitle>
          <SheetDescription>You had answered these.</SheetDescription>
        </SheetHeader>
        <ul className="flex list-disc flex-col gap-2 pl-5">
          {changes.map((text) => (
            <li key={text}>{text}</li>
          ))}
        </ul>
        <Button
          onClick={() => {
            setChanges([]);
            void postJson(path);
          }}
        >
          Got it
        </Button>
      </SheetContent>
    </Sheet>
  );
}
