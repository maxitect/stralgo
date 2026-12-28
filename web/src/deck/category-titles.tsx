import type { categoryTitlesSchema, correctionSchema, tasteCardSchema } from '@schema/tastes';
import { type FormEvent, useState } from 'react';
import type { z } from 'zod';
import { Notice } from '@/components/notice';
import { Poster } from '@/components/poster';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { getJson, postJson } from '@/lib/api';
import { cn } from '@/lib/utils';
import { CloseOnly } from '../search/groups';
import { DeckSheet } from './answers-sheet';

type Card = z.infer<typeof tasteCardSchema>;
type Title = z.infer<typeof categoryTitlesSchema>[number];

const standing = ({ belongs, corrected, fixed, imdbGenre, probability }: Title) => {
  const likely = probability === null ? '' : `Jev gives it ${Math.round(probability * 100)}%`;
  if (!corrected && belongs) return imdbGenre ? `IMDb lists it as ${imdbGenre}` : likely;
  if (!corrected) return likely ? `Not in it. ${likely}` : 'Not in it';
  return `${belongs ? 'Put in' : 'Taken out'} ${fixed ? 'by someone else here' : 'by hand'}`;
};
const change = ({ belongs, corrected }: Title) => {
  if (belongs) return corrected ? 'Undo' : 'Doesn’t belong';
  return corrected ? 'Put back' : 'Put it in';
};

type Props = {
  slug: string;
  card: Card;
  /** The card as it is after a title was taken out or put in. */
  onChange: (card: Card) => void;
  className?: string;
};

/** What is wrong on a genre, concept or universe, put right by hand: its titles, and a search for any other (SPEC §8.3). */
export function CategoryTitles({ slug, card, onChange, className }: Props) {
  const base = `/api/tastes/${slug}/titles`;
  const category = card.id.slice(2);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [titles, setTitles] = useState<Title[] | 'loading' | 'failed'>('loading');
  const [saving, setSaving] = useState<string>();
  const [problem, setProblem] = useState<string>();
  const load = (words: string) => {
    setQuery(words);
    setTitles('loading');
    setProblem(undefined);
    getJson<Title[]>(`${base}?${new URLSearchParams({ category, q: words })}`).then(setTitles, () => setTitles('failed'));
  };
  const search = (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    load(String(new FormData(event.currentTarget).get('q') ?? '').trim());
  };
  const set = async (title: Title) => {
    setSaving(title.id);
    setProblem(undefined);
    const belongs = !title.belongs;
    const body = { category, title: title.id, belongs } satisfies z.infer<typeof correctionSchema>;
    const sent = await postJson<Card>(base, body);
    setSaving(undefined);
    if (!sent.ok) return setProblem(sent.error);
    // It stays in the list, so that the same button takes the change back
    setTitles((shown) =>
      Array.isArray(shown) ? shown.map((one) => (one.id === title.id ? { ...one, belongs, corrected: !one.corrected } : one)) : shown,
    );
    onChange(sent.data);
  };
  return (
    <DeckSheet
      trigger={
        <button
          type="button"
          className={cn('-mt-1.5 -mb-3 self-start rounded-md pt-1.5 pb-3 whitespace-nowrap underline underline-offset-3 hover:text-foreground', className)}
        >
          Wrong title?
        </button>
      }
      open={open}
      onOpenChange={(opening) => {
        setOpen(opening);
        if (opening) load('');
      }}
      quiet
      title={card.name}
      description="Take out what does not belong here, or search for what is missing. It goes for everyone in your household and is no answer about your taste."
    >
      <form onSubmit={search} className="flex gap-2">
        <Input type="search" name="q" maxLength={100} aria-label="Name of a film or series" placeholder="Name of a film or series" />
        <Button type="submit" className="shrink-0">
          Search
        </Button>
      </form>
      {problem && <Notice bad>{problem}</Notice>}
      {titles === 'loading' && <p className="text-muted-foreground">Loading…</p>}
      {titles === 'failed' && <p role="alert">Can’t load this. Close it and try again.</p>}
      {Array.isArray(titles) && !titles.length && (
        <p className="text-muted-foreground">{query ? 'Nothing by that name in the catalogue.' : 'No titles yet.'}</p>
      )}
      {query && Array.isArray(titles) && titles.length > 0 && titles.every((title) => title.close) && <CloseOnly />}
      {Array.isArray(titles) && titles.length > 0 && (
        <ul>
          {titles.map((title) => {
            const stands = standing(title);
            return (
              <li key={title.id} className="flex items-center gap-3 border-b py-2">
                <Poster src={title.poster} name="" className="h-18 w-12 shrink-0" />
                <span className="min-w-0 flex-1">
                  <b className={cn('font-semibold', !title.belongs && title.corrected && 'line-through')}>{title.name}</b>
                  <span className="block text-sm text-muted-foreground">{title.about}</span>
                  {stands && (
                    <span role="status" className="block text-sm">
                      {stands}
                    </span>
                  )}
                </span>
                {!title.fixed && (
                  <Button
                    variant="outline"
                    aria-label={`${change(title)}: ${title.name}`}
                    aria-disabled={saving === title.id}
                    onClick={() => void (saving ?? set(title))}
                    className="h-auto min-h-11 shrink-0"
                  >
                    {change(title)}
                  </Button>
                )}
              </li>
            );
          })}
        </ul>
      )}
    </DeckSheet>
  );
}
