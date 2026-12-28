import { describe, expect, it } from 'vitest';
import { concepts } from './concepts.js';
import { conceptTitles } from './tastes.js';
import { isWikidataGenre, isWikipediaCategory, knownCategory, knownGenre, wikiMarks, wikiTitles } from './wiki-names.js';

const slugs = concepts.map(({ slug }) => slug);
const of = (test: (slug: string, name: string) => boolean, name: string) => slugs.filter((slug) => test(slug, name)).sort();

describe('a name of Wikidata or Wikipedia', () => {
  it.each([
    ['2020s buddy comedy films', ['comedy']],
    ['Hard science fiction films', ['science-fiction']],
    ['1990s British gangster films', ['gangsters']],
    ['American crime comedy films', ['comedy', 'crime']],
    ['2014 Western (genre) films', ['western']],
    ['2010s American black comedy television series', ['comedy', 'dark-comedy']],
    ['British sitcoms', ['comedy', 'sitcom']],
    ['Horror films based on actual events', ['horror', 'true-stories']],
  ])('files a title under its kind, whatever the decade and country: %s', (name, kinds) => {
    expect(of(isWikipediaCategory, name)).toEqual(kinds);
  });

  it.each([
    'Films about astronauts',
    'Films about educators',
    'Television series about teenagers',
    'Films about quizzes and game shows',
    'Films set in prison',
    'Cold War films',
    'World War II films',
    'Star Wars films',
    'Teen Choice Award–winning films',
    'Rating controversies in film',
    'Films with live action and animation',
    'Crime novels adapted into films',
    '1999 films',
  ])('says nothing by what occurs in a title, or by a word that means something else: %s', (name) => {
    expect(of(isWikipediaCategory, name)).toEqual([]);
    expect(knownCategory(name)).toBe(false);
  });

  it('is a genre of more than one kind on Wikidata too, and one that nobody listed is none', () => {
    expect(of(isWikidataGenre, 'crime comedy film')).toEqual(['comedy', 'crime']);
    expect(of(isWikidataGenre, 'neo-noir')).toEqual([]);
    expect(knownGenre('Hopecore')).toBe(false);
    expect(knownGenre('dystopian television series')).toBe(true);
  });

  it('is listed for the concepts there are, each of them', () => {
    expect([...wikiMarks.keys()].filter((slug) => !slugs.includes(slug))).toEqual([]);
  });
});

describe('the rules', () => {
  const genre = (titleId: string, name: string) => ({ titleId, name });
  const none = { genres: [], imdbGenres: [], keywords: [], collections: [], texts: [], wikidataGenres: [], wikipediaCategories: [] };
  const list = (slug: string) => concepts.filter((one) => one.slug === slug);

  it('go by the one that was right for the concept, by either, or by both together', () => {
    const data = [genre('tt1', 'detective film'), genre('tt2', 'vigilante film'), genre('tt3', 'spy film'), genre('tt4', 'dystopian film'), genre('tt5', 'dystopian film')];
    const pedia = [genre('tt6', 'American detective films'), genre('tt7', '2000s vigilante films'), genre('tt8', 'British spy films'), genre('tt5', 'Dystopian films')];
    expect(wikiTitles('whodunnit', data, pedia)).toEqual(new Set(['tt1', 'tt6']));
    expect(wikiTitles('revenge', data, pedia)).toEqual(new Set(['tt2']));
    expect(wikiTitles('spies', data, pedia)).toEqual(new Set(['tt8']));
    expect(wikiTitles('apocalypse', data, pedia)).toEqual(new Set(['tt5']));
  });

  it('do not go by names where these were not shown to help', () => {
    const data = [genre('tt1', 'musical film')];
    const pedia = [genre('tt1', 'American musical films')];
    expect(wikiTitles('musicals', data, pedia)).toEqual(new Set());
    expect(conceptTitles(list('musicals'), { ...none, wikidataGenres: data, wikipediaCategories: pedia }).get('musicals')).toEqual(new Set());
  });

  it('take a title in by such a name, unless the concept leaves its kind out', () => {
    const wikipediaCategories = [genre('tt1', 'British spy films'), genre('tt2', 'American spy films')];
    const keywords = [{ titleId: 'tt2', keywordId: 1, name: 'superhero' }];
    expect(conceptTitles(list('spies'), { ...none, wikipediaCategories, keywords }).get('spies')).toEqual(new Set(['tt1']));
  });
});
