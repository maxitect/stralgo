// SPEC §8.3: what Wikidata's genres and the categories of the English Wikipedia call the concepts. What is not here is
// stored and does nothing. Universes have marks enough, and Wikipedia has no category of that kind for some concepts.

import type { titleCategories } from '../db/schema/index.js';

type Slug = (typeof titleCategories.$inferSelect)['category'];
type Names = {
  /** The kind of film or series: "heist" is in the genre "heist film" and in the category "2000s heist films". */
  kind?: string;
  /** Words that say it on their own, wherever they stand: "sitcoms". */
  word?: string;
};
export type WikiName = { titleId: string; name: string };

const wikiNames: Readonly<Record<Slug, Names>> = {
  action: { kind: '(?<!live[ -])action' },
  adventure: { kind: 'adventure|swashbuckler|treasure hunt' },
  animation: { kind: '(?<!live-action/)animated|animation|anime|stop-motion' },
  comedy: { kind: 'comedy|parody', word: 'sitcoms?' },
  crime: { kind: 'crime' },
  documentary: { kind: 'documentary|docuseries' },
  drama: { kind: 'drama|melodrama' },
  family: { kind: "family|children's" },
  childrens: { kind: "children's|preschool" },
  fantasy: { kind: '(?<!science )fantasy|fairy tale' },
  'science-fiction': { kind: 'science fiction|cyberpunk|space opera|mecha' },
  history: { kind: 'historical|period|costume' },
  horror: { kind: 'horror|slasher|splatter' },
  mystery: { kind: 'mystery|detective|whodunit' },
  romance: { kind: 'romance|romantic' },
  thriller: { kind: 'thriller|suspense' },
  war: { kind: '(?<!cold |civil |clone |star |world )(?:anti-)?war' },
  western: { kind: '(?:neo-)?western' },
  music: { kind: 'concert|music|hip hop' },
  reality: { kind: 'reality' },
  'talk-shows': { word: 'talk shows?' },
  soaps: { word: 'soap operas?|telenovelas?' },
  news: { kind: 'news' },
  politics: { kind: 'political' },
  heist: { kind: 'heist|caper' },
  'time-travel': { kind: 'time[- ]travel|time loop' },
  whodunnit: { kind: 'whodunit|murder mystery|detective' },
  mockumentary: { word: 'mockumentar(?:y|ies)' },
  'true-crime': { kind: 'true crime' },
  zombies: { kind: 'zombie' },
  superheroes: { kind: 'superhero' },
  'stand-up': { word: 'stand-up comedy' },
  anime: { kind: 'anime' },
  musicals: { kind: 'musical', word: 'musicals' },
  vampires: { kind: 'vampire|werewolf' },
  supernatural: { kind: 'supernatural|ghost|haunted house|demon|paranormal' },
  monsters: { kind: 'monster|kaiju|natural horror' },
  'serial-killers': { kind: 'serial killer' },
  gore: { kind: 'slasher|splatter|gore|torture' },
  spies: { kind: 'spy|espionage' },
  gangsters: { kind: 'gangster|mafia|mob|yakuza' },
  police: { kind: 'police|detective|buddy cop' },
  courtroom: { kind: 'courtroom|legal|trial' },
  medical: { kind: 'medical' },
  prison: { kind: 'prison' },
  revenge: { kind: 'revenge|vigilante' },
  disasters: { kind: 'disaster' },
  'survival-stories': { kind: 'survival|robinsonade' },
  apocalypse: { kind: '(?:post-)?apocalyptic|dystopian' },
  space: { kind: 'space' },
  aliens: { kind: 'alien' },
  robots: { kind: 'robot|mecha' },
  'martial-arts': { kind: 'martial arts|kung fu|wuxia|karate' },
  samurai: { kind: 'samurai|ninja|jidaigeki' },
  sport: { kind: 'sports?|boxing|football|baseball|basketball|hockey|wrestling|surfing' },
  food: { kind: 'cooking|food|culinary', word: 'cooking shows?' },
  nature: { kind: 'nature|wildlife' },
  'game-shows': { word: '(?:game|quiz) shows?|panel games?' },
  'growing-up': { kind: 'coming-of-age|(?:high )?school|teen|teenage' },
  lgbtq: { kind: '(?:LGBTQ?|gay|lesbian|queer|transgender|bisexual)(?:-related)?' },
  christmas: { kind: 'christmas' },
  'true-stories': { kind: 'biographical|docudrama', word: 'based on actual events' },
  'video-games': { word: 'based on video games|video game adaptation' },
  romcom: { kind: 'romantic comedy' },
  'dark-comedy': { kind: '(?:black|dark) comedy' },
  satire: { kind: 'satire|satirical|parody|spoof' },
  sitcom: { word: 'sitcoms?' },
  sketch: { kind: 'sketch', word: 'sketch comedy' },
  'adult-animation': { kind: 'adult animat(?:ed|ion)' },
  'road-trip': { kind: 'road' },
};

/** Which of the two a title that was not judged is put in a concept by. */
type Says = 'wikidata' | 'wikipedia' | 'either' | 'both';

/**
 * The concepts where the names help the rules: of the titles they add, three of four or more belong, by the labels of
 * T074 and T090 and by hand (SPEC §11, D44). For every other concept they only guide the model.
 */
export const wikiMarks: ReadonlyMap<Slug, Says> = new Map(
  Object.entries({
    'science-fiction': 'both',
    whodunnit: 'either',
    supernatural: 'both',
    spies: 'wikipedia',
    gangsters: 'wikipedia',
    medical: 'either',
    revenge: 'wikidata',
    apocalypse: 'both',
    'adult-animation': 'wikipedia',
  }),
);

const forms = "(?:films?|movies?|fiction|television (?:series|shows?|programs?|programmes?|dramas?|specials?|sitcoms?|films?)|web series|sitcoms?|miniseries|anime and manga)";
// "Teen Choice Award–winning films", "Rating controversies in film", "Films about quizzes and game shows"
const besides = /\bawards?\b|controvers|\b(?:films|series|shows|programs) about\b/i;
const say = (source: string) => new RegExp(source, 'i');
const either = (one: RegExp | undefined, other: RegExp | undefined) => (name: string) => Boolean(one?.test(name) || other?.test(name));

const patterns = new Map(
  Object.entries(wikiNames).map(([slug, { kind, word }]) => {
    const alone = word ? say(`(?<![\\w-])(?:${word})(?!\\w)`) : undefined;
    return [
      slug,
      {
        genre: either(kind ? say(`(?<![\\w-])(?:${kind})(?!\\w)`) : undefined, alone),
        // Up to two more words between: "crime comedy films", "Western (genre) films"
        category: either(kind ? say(`(?<![\\w-])(?:${kind})(?: \\(genre\\)| [\\w'’–-]+){0,2} ${forms}(?![\\w-])`) : undefined, alone),
      },
    ];
  }),
);

/** Whether a genre of Wikidata, by its English name, is of the concept's kind. */
export const isWikidataGenre = (slug: Slug, name: string) => patterns.get(slug)?.genre(name) ?? false;

/** Whether a category of the English Wikipedia is of the concept's kind, whatever decade or country it adds. */
export const isWikipediaCategory = (slug: Slug, name: string) => !besides.test(name) && (patterns.get(slug)?.category(name) ?? false);

const slugs = [...patterns.keys()];
export const knownGenre = (name: string) => slugs.some((slug) => isWikidataGenre(slug, name));
export const knownCategory = (name: string) => slugs.some((slug) => isWikipediaCategory(slug, name));

/** The titles that the names put in a concept, by its line in `wikiMarks`. */
export function wikiTitles(slug: Slug, genres: readonly WikiName[], categories: readonly WikiName[]): Set<string> {
  const says = wikiMarks.get(slug);
  if (!says) return new Set();
  const named = (rows: readonly WikiName[], test: typeof isWikidataGenre) =>
    new Set(rows.flatMap(({ titleId, name }) => (test(slug, name) ? [titleId] : [])));
  const byGenre = says === 'wikipedia' ? new Set<string>() : named(genres, isWikidataGenre);
  const byCategory = says === 'wikidata' ? new Set<string>() : named(categories, isWikipediaCategory);
  if (says === 'both') return new Set([...byGenre].filter((titleId) => byCategory.has(titleId)));
  return new Set([...byGenre, ...byCategory]);
}
