export type DocumentTitle = {
  type: 'movie' | 'series';
  name: string;
  year: number | null;
  genres: string[];
  keywords: string[];
  tagline: string | null;
  overview: string | null;
  cast: string[];
  directors: string[];
  creators: string[];
  countries: string[];
  networks: string[];
};

const oneLine = (text: string | null) => text?.replace(/\s+/g, ' ').trim() ?? '';
const field = (label: string, value: string) => value && `${label}: ${value}`;
const row = (...parts: string[]) => parts.filter(Boolean).join(' · ');

/** The text a title is embedded from. A missing field drops its label, and an empty line is left out. */
export function buildDocument(title: DocumentTitle): string {
  const list = (values: string[]) => values.join(', ');
  return [
    row(title.year === null ? title.name : `${title.name} (${title.year})`, title.type),
    field('Genres', list(title.genres)),
    field('Keywords', list(title.keywords)),
    field('Overview', [oneLine(title.tagline), oneLine(title.overview)].filter(Boolean).join(' ')),
    row(
      field('Cast', list(title.cast)),
      title.type === 'movie'
        ? field('Directed by', list(title.directors))
        : field('Created by', list(title.creators)),
    ),
    row(field('Country', list(title.countries)), field('Network', list(title.networks))),
  ]
    .filter(Boolean)
    .join('\n');
}
