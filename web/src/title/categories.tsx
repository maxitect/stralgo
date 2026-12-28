import type { titleCategoriesSchema } from '@schema/category';
import { type FormEvent, useState } from 'react';
import type { z } from 'zod';
import { Button } from '@/components/ui/button';
import { useLoad } from '@/lib/use-load';
import { PlaceRow } from '../category/place';
import { DeckSheet } from '../deck/answers-sheet';

function List({ id }: { id: string }) {
  const { data, failed, reload } = useLoad<z.infer<typeof titleCategoriesSchema>>(`/api/title/${id}/categories`);
  // Those changed or picked here stay in the list, so that what was done can be undone
  const [touched, setTouched] = useState<string[]>([]);
  if (!data) return failed ? <p role="alert">Can’t load this. Close it and try again.</p> : <p className="text-muted-foreground">Loading…</p>;
  const stays = (one: (typeof data)[number]) => one.place.belongs || one.place.by === 'person' || touched.includes(one.key);
  const rest = data.filter((one) => !stays(one)).sort((a, b) => a.name.localeCompare(b.name));
  const touch = (category: string) => setTouched((before) => (before.includes(category) ? before : [...before, category]));
  const add = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    const picked = String(new FormData(event.currentTarget).get('category') ?? '');
    if (picked) touch(picked);
  };
  return (
    <>
      {!data.some(stays) && <p className="text-muted-foreground">In no category yet.</p>}
      <ul>
        {data.filter(stays).map((one) => (
          <li key={one.key} className="flex items-center gap-3 border-b py-2">
            <PlaceRow
              category={one.key}
              title={id}
              name={one.name}
              place={one.place}
              onChange={() => {
                touch(one.key);
                // One worked out from others follows them
                void reload();
              }}
            >
              <a href={`/category/${one.key}`} className="font-semibold underline underline-offset-3">
                {one.name}
              </a>
            </PlaceRow>
          </li>
        ))}
      </ul>
      <form onSubmit={add} className="flex gap-2">
        <select name="category" aria-label="Another category" defaultValue="" className="min-h-11 min-w-0 flex-1 rounded-md border border-input bg-card px-2">
          <option value="" disabled>
            Another category
          </option>
          {rest.map((one) => (
            <option key={one.key} value={one.key}>
              {one.name}
            </option>
          ))}
        </select>
        <Button type="submit" variant="outline" className="shrink-0">
          Add
        </Button>
      </form>
    </>
  );
}

/** The categories of a title, each with who says so and the way to take it out, and a way to put it in others (SPEC §8.3). */
export function TitleCategories({ id }: { id: string }) {
  const [open, setOpen] = useState(false);
  return (
    <DeckSheet
      trigger={
        // As high as a finger needs, and no higher to the line
        <button type="button" className="-my-3 shrink-0 py-3 font-semibold underline underline-offset-3">
          Categories
        </button>
      }
      open={open}
      onOpenChange={setOpen}
      quiet
      title="Categories"
      description="A change goes for everyone in your household and is no answer about your taste. Rows follow a while after."
    >
      {open && <List id={id} />}
    </DeckSheet>
  );
}
