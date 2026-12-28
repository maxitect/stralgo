import type { categoryPlaceSchema, correctionSchema } from '@schema/category';
import { useEffect, useState } from 'react';
import type { z } from 'zod';
import { Button } from '@/components/ui/button';
import { postJson } from '@/lib/api';

/** The address of the page of what an id of a card of `Tastes` stands for. */
export const categoryPage = (subject: string) => `/category/${subject.replace(/^c:/, '')}`;

export type Place = z.infer<typeof categoryPlaceSchema>;

/** Takes a title out of a category or puts it in, or with `null` takes back what was said of it. */
export async function savePlace(category: string, title: string, belongs: boolean | null) {
  const sent = await postJson<Place>(`/api/category/${category}`, { title, belongs } satisfies z.infer<typeof correctionSchema>);
  if (sent.ok) for (const tell of told) tell(category, title, sent.data);
  return sent;
}

type Tell = (category: string, title: string, place: Place) => void;
const told = new Set<Tell>();

/** Tells of every change on this page, also one made on a title's card that lies over its list. */
export function usePlaced(tell: Tell) {
  useEffect(() => {
    told.add(tell);
    return () => void told.delete(tell);
  }, [tell]);
}

type Props = {
  /** The category's key, and the title's id. */
  category: string;
  title: string;
  /** What the button is about, for a screen reader: the title, or on the title's own page the category. */
  name: string;
  place: Place;
  /** Called once the title was taken out, put in or left as it was sorted. */
  onChange?: () => void;
  /** What stands in the row, before who says so. */
  children: React.ReactNode;
};

/** A title in a category: who says so, and the way to take it out, put it in or undo that (SPEC §8.3). */
export function PlaceRow({ category, title, name, place, onChange, children }: Props) {
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string>();
  const undo = place.by === 'person';
  const label = undo ? 'Undo' : place.belongs ? 'Take out' : 'Put in';
  const change = async () => {
    if (saving) return;
    setSaving(true);
    setProblem(undefined);
    const sent = await savePlace(category, title, undo ? null : !place.belongs);
    setSaving(false);
    if (sent.ok) onChange?.();
    else setProblem(sent.error);
  };
  return (
    <>
      <span className="min-w-0 flex-1">
        {children}
        <span role="status" className="block text-sm break-words">
          {place.says}
        </span>
        {problem && (
          <span role="alert" className="block text-sm text-destructive">
            {problem}
          </span>
        )}
      </span>
      {!place.fixed && (
        <Button
          variant="outline"
          aria-label={`${label}: ${name}`}
          aria-disabled={saving}
          onClick={() => void change()}
          className="h-auto min-h-11 shrink-0"
        >
          {label}
        </Button>
      )}
    </>
  );
}
