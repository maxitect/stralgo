// SPEC §8.3: categories worked out from one that is there already and a country, or from the language a title was made
// in. No model is asked about them, so they are no part of the wording that titles are judged by.

import type {
  categoryCorrections,
  keywords,
  titleCategories,
  titleCountries,
  titleGenres,
  titleImdbGenres,
  titleKeywords,
  titles,
} from '../db/schema/index.js';
import type { WikiName } from './wiki-names.js';

type Slug = (typeof titleCategories.$inferSelect)['category'];
type Members = ReadonlyMap<Slug, ReadonlySet<string>>;
type Correction = Pick<typeof categoryCorrections.$inferSelect, 'titleId' | 'category' | 'belongs'>;

const countries = {
  GB: {
    adjective: 'British',
    itself:
      /\b(?:london|(?<!new )england|british(?! columbia)|britain|scotland|scottish|(?<!new south )wales|welsh|yorkshire|northern ireland|united kingdom|u\.?k\.?)\b/i,
    elsewhere: /\b(?:america|americans?|usa|u\.s\.a?|new york|los angeles|california|texas|chicago|hollywood|white house|australian?)\b/i,
    called: /\bBritish\b.*\b(?:films?|series|sitcoms?|shows?|miniseries)\b/i,
  },
};
type Country = keyof typeof countries;
export const adjectiveOf = (country: Country) => countries[country].adjective;

/** What bears a title out: one of TMDB's genres, one of IMDb's, and words of its name, overview or keywords. Each that is there must hold. */
type Within = { genres?: readonly number[]; imdb?: readonly string[]; about?: RegExp };

const detection = /\b(?:polic|detecti|inspector|constable|sergeant|superintendent|scotland yard|investigat|sleuth|whodun|cosy crime|solv)/i;

/**
 * `of`: a title is in one of these. `wider`: an answer about this category goes before one about any of these, for the
 * titles in both. `within` says it more strictly than the wider category does, where that takes in too much.
 */
const place = (slug: string, name: string, country: Country, of: readonly Slug[], wider: readonly Slug[], within: Within = {}) => ({
  slug, name, country, of, wider, within,
});

const byCountry = [
  place('british-comedy', 'British comedies', 'GB', ['comedy'], ['comedy'], { genres: [35], imdb: ['Comedy'] }),
  place('british-sitcom', 'British sitcoms', 'GB', ['sitcom'], ['sitcom', 'british-comedy', 'comedy']),
  place('british-gangsters', 'British gangsters', 'GB', ['gangsters'], ['gangsters', 'crime'], { genres: [80] }),
  place('british-crime', 'British crime and detectives', 'GB', ['police', 'whodunnit'], ['police', 'whodunnit', 'crime', 'mystery'], { genres: [80, 9648], about: detection }),
];
export type Placed = (typeof byCountry)[number];

/** `madeIn`: a country among those of the title. `type`: films or series alone. `languages` are TMDB's codes. */
type Made = { madeIn?: string; type?: (typeof titles.$inferSelect)['type']; wider?: readonly Slug[] };
const speak = (slug: string, name: string, languages: readonly string[], { madeIn, type, wider = [] }: Made = {}) => ({
  slug, name, languages, madeIn, type, wider,
});

// The scheduled languages of India that have a code of two letters
const indian = ['as', 'bn', 'gu', 'hi', 'kn', 'ks', 'ml', 'mr', 'ne', 'or', 'pa', 'sa', 'sd', 'ta', 'te', 'ur'];

/** A name says "language" where the films of several countries share it. */
const byLanguage = [
  speak('bollywood', 'Bollywood', ['hi'], { madeIn: 'IN', type: 'movie', wider: ['indian-languages'] }),
  speak('indian-languages', 'Indian films and series', indian, { madeIn: 'IN' }),
  speak('japanese', 'Japanese films and series', ['ja']),
  speak('korean', 'Korean films and series', ['ko']),
  // TMDB has a code of its own for Cantonese
  speak('chinese', 'Chinese-language films and series', ['zh', 'cn']),
  speak('french', 'French-language films and series', ['fr']),
  speak('spanish', 'Spanish-language films and series', ['es']),
  speak('german', 'German-language films and series', ['de']),
  speak('italian', 'Italian films and series', ['it']),
  speak('turkish', 'Turkish films and series', ['tr']),
  speak('russian', 'Russian-language films and series', ['ru']),
];
export type Spoken = (typeof byLanguage)[number];

/** Every category that is worked out and not judged. */
export const placed = [...byCountry, ...byLanguage];

// A judged category can be narrower than one of these too
const narrower: readonly { slug: Slug; wider: readonly Slug[] }[] = [
  ...placed.filter(({ wider }) => wider.length),
  { slug: 'anime', wider: ['japanese'] },
];
export const narrowSlugs = narrower.map(({ slug }) => slug);

/** Whether `category` is a wider one than `slug`. */
export const isWider = (category: Slug, slug: Slug) => narrower.some((one) => one.slug === slug && one.wider.includes(category));

export type SpokenTitle = Pick<typeof titles.$inferSelect, 'type' | 'originalLanguage'> & { titleId: string; countries: readonly string[] };

export const isSpoken = ({ languages, madeIn, type }: Spoken, title: SpokenTitle) =>
  title.originalLanguage !== null &&
  languages.includes(title.originalLanguage) &&
  (!madeIn || title.countries.includes(madeIn)) &&
  (!type || title.type === type);

/** What a person said of the category itself goes before what it holds by its rule. */
function corrected(slug: Slug, found: ReadonlySet<string>, corrections: readonly Correction[]) {
  const titleIds = new Set(found);
  for (const { titleId, category, belongs } of corrections) {
    if (category !== slug) continue;
    if (belongs) titleIds.add(titleId);
    else titleIds.delete(titleId);
  }
  return titleIds;
}

/** The titles of each category that goes by the original language. */
export const spokenTitles = (list: readonly Spoken[], among: readonly SpokenTitle[], corrections: readonly Correction[]) =>
  new Map(
    list.map((one) => [
      one.slug,
      corrected(one.slug, new Set(among.flatMap((title) => (isSpoken(one, title) ? [title.titleId] : []))), corrections),
    ]),
  );

/** What is known of the titles that may be of a country. */
export type PlacedTags = {
  titles: readonly (Pick<typeof titles.$inferSelect, 'type' | 'name' | 'overview'> & { titleId: string })[];
  countries: readonly (typeof titleCountries.$inferSelect)[];
  genres: readonly (typeof titleGenres.$inferSelect)[];
  imdbGenres: readonly (typeof titleImdbGenres.$inferSelect)[];
  keywords: readonly (Pick<typeof titleKeywords.$inferSelect, 'titleId'> & Pick<typeof keywords.$inferSelect, 'name'>)[];
  wikipediaCategories: readonly WikiName[];
};

// Where a title is set, what it is about or based on, and no word on who made it
const subject = /\b(?:set (?:in|on)|about|based on)\b(.*)/i;
const besides = /\b(?:set in|shot in|about|based on|remakes)\b/i;
const calls = (country: Country, name: string) => !besides.test(name) && countries[country].called.test(name);
const setsIn = (country: Country, name: string) => countries[country].itself.test(subject.exec(name)?.[1] ?? '');

/** Whether a category of Wikipedia says something of the country. */
export const tellsOrigin = (country: Country, name: string) => calls(country, name) || setsIn(country, name);

/** What each title says of itself, by its id. */
function bySelf(tags: PlacedTags) {
  const by = <T extends { titleId: string }>(rows: readonly T[]) => Map.groupBy(rows, ({ titleId }) => titleId);
  const [countriesOf, genresOf, imdbOf, keywordsOf, categoriesOf] = [
    by(tags.countries), by(tags.genres), by(tags.imdbGenres), by(tags.keywords), by(tags.wikipediaCategories),
  ];
  return new Map(
    tags.titles.map(({ titleId, type, name, overview }) => {
      const names = keywordsOf.get(titleId)?.map((one) => one.name) ?? [];
      return [
        titleId,
        {
          type,
          countries: countriesOf.get(titleId)?.map(({ countryCode }) => countryCode) ?? [],
          genres: genresOf.get(titleId)?.map(({ genreId }) => genreId) ?? [],
          imdb: imdbOf.get(titleId)?.map(({ genre }) => genre) ?? [],
          keywords: names,
          words: [name, overview ?? '', ...names].join('\n'),
          categories: categoriesOf.get(titleId)?.map((one) => one.name) ?? [],
        },
      ];
    }),
  );
}
type Self = ReturnType<typeof bySelf> extends Map<string, infer One> ? One : never;

/**
 * Whether a title is of a country (SPEC §8.3, D50). A series that names no other country is, and a film too unless it
 * speaks of a place elsewhere and of none there. One made with others, or that Wikipedia alone calls so, is only where
 * it speaks of a place there and of none elsewhere: money and studios make no British film.
 */
function isOf(country: Country, { type, countries: codes, keywords: names, words, categories }: Self): boolean {
  const { itself, elsewhere } = countries[country];
  const alone = codes.length === 1 && codes[0] === country;
  if (alone && type === 'series') return true;
  if (!codes.includes(country) && !categories.some((name) => calls(country, name))) return false;
  const here = itself.test(words) || categories.some((name) => setsIn(country, name));
  // TMDB names a place by its country or state: "oslo, norway"
  const there = elsewhere.test(words) || names.some((name) => /^[^,]+, [^,]+$/.test(name) && !itself.test(name));
  return alone ? here || !there : here && !there;
}

const bearsOut = ({ genres, imdb, about }: Within, self: Self) =>
  (!genres || genres.some((one) => self.genres.includes(one))) &&
  (!imdb || imdb.some((one) => self.imdb.includes(one))) &&
  (!about || about.test(self.words));

/**
 * What a title's place in one of these categories rests on: the wider ones it is in, whether it is of the country, and
 * whether the rest bears it out. A title that a person put in a wider category needs nothing more to bear it out.
 */
export function placedHalves(wider: Members, tags: PlacedTags, corrections: readonly Correction[]) {
  const selves = bySelf(tags);
  const byHand = new Set(corrections.flatMap((one) => (one.belongs ? [`${one.category} ${one.titleId}`] : [])));
  return ({ country, of, within }: Placed, titleId: string) => {
    const self = selves.get(titleId);
    return {
      of: of.filter((category) => wider.get(category)?.has(titleId)),
      ofCountry: self !== undefined && isOf(country, self),
      borneOut: self !== undefined && (of.some((category) => byHand.has(`${category} ${titleId}`)) || bearsOut(within, self)),
    };
  };
}
export type Halves = ReturnType<ReturnType<typeof placedHalves>>;
export const isPlaced = ({ of, ofCountry, borneOut }: Halves) => of.length > 0 && ofCountry && borneOut;

/** The titles of each of these categories. What a person said of the category itself goes first. */
export function placedTitles(list: readonly Placed[], wider: Members, tags: PlacedTags, corrections: readonly Correction[]) {
  const halves = placedHalves(wider, tags, corrections);
  return new Map(
    list.map((one) => {
      const candidates = one.of.flatMap((category) => [...(wider.get(category) ?? [])]);
      const found = new Set(candidates.filter((titleId) => isPlaced(halves(one, titleId))));
      return [one.slug, corrected(one.slug, found, corrections)];
    }),
  );
}

/**
 * The titles that each category still speaks for once a viewer answered a narrower one: a narrower answer goes before a
 * wider one (SPEC §8.3). `answered` holds the categories of every answer that says something.
 */
export function narrowed(answered: ReadonlySet<Slug>, byConcept: Members): Members {
  const left = new Map(byConcept);
  for (const { slug, wider } of narrower) {
    const own = answered.has(slug) ? byConcept.get(slug) : undefined;
    if (!own?.size) continue;
    for (const category of wider) {
      const titleIds = left.get(category);
      if (titleIds) left.set(category, new Set([...titleIds].filter((titleId) => !own.has(titleId))));
    }
  }
  return left;
}
