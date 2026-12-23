import type { titles } from '../db/schema/index.js';

export type DocumentTitle = Pick<typeof titles.$inferSelect, 'type' | 'name' | 'tagline' | 'overview'> & {
  year: number | null;
  genres: string[];
  keywords: string[];
  cast: string[];
  directors: string[];
  creators: string[];
  countries: string[];
  networks: string[];
};

const oneLine = (text: string | null) => text?.replace(/\s+/g, ' ').trim() ?? '';
const field = (label: string, value: string) => value && `${label}: ${value}`;
const row = (...parts: string[]) => parts.filter(Boolean).join(' · ');
const clean = (values: string[]) => values.map(oneLine).filter(Boolean);
const list = (values: string[]) => clean(values).join(', ');
// Only the cast has a stored order. By code unit, so that the text is the same on every host
const sorted = (values: string[]) => clean(values).toSorted().join(', ');

/** The text a title is embedded from (SPEC §4.6). A missing field drops its label, and an empty line is left out. */
export function buildDocument(title: DocumentTitle): string {
  const name = oneLine(title.name);
  return [
    row(title.year === null ? name : `${name} (${title.year})`, title.type),
    field('Genres', sorted(title.genres)),
    field('Keywords', sorted(title.keywords)),
    field('Overview', [oneLine(title.tagline), oneLine(title.overview)].filter(Boolean).join(' ')),
    row(
      field('Cast', list(title.cast)),
      title.type === 'movie'
        ? field('Directed by', sorted(title.directors))
        : field('Created by', sorted(title.creators)),
    ),
    row(field('Country', sorted(title.countries)), field('Network', sorted(title.networks))),
  ]
    .filter(Boolean)
    .join('\n');
}
