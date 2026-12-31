import { describe, expect, it } from 'vitest';
import { conceptNames, listed, retired, tasteAbout } from './concepts.js';
import { params } from './params.js';
import { isWider, narrowSlugs, placed, type PlacedTags, placedTitles, type SpokenTitle, spokenTitles, tellsOrigin } from './placed.js';
import { neverTitles, viewerConcepts } from './tastes.js';

const COMEDY = 35;
const [alex, sam] = [1, 2];

type Fact = {
  type?: 'movie' | 'series';
  countries?: string[];
  overview?: string;
  keywords?: string[];
  genres?: number[];
  imdb?: string[];
  wikipedia?: string[];
};
const tagsOf = (facts: Record<string, Fact>): PlacedTags => {
  const rows = <T, R>(pick: (fact: Fact) => readonly T[] | undefined, make: (titleId: string, one: T) => R) =>
    Object.entries(facts).flatMap(([titleId, fact]) => (pick(fact) ?? []).map((one) => make(titleId, one)));
  return {
    titles: Object.entries(facts).map(([titleId, { type = 'movie', overview = null }]) => ({ titleId, type, name: 'A Title', overview })),
    countries: rows((fact) => fact.countries, (titleId, countryCode) => ({ titleId, countryCode })),
    genres: rows((fact) => fact.genres, (titleId, genreId) => ({ titleId, genreId })),
    imdbGenres: rows((fact) => fact.imdb, (titleId, genre) => ({ titleId, genre })),
    keywords: rows((fact) => fact.keywords, (titleId, name) => ({ titleId, name })),
    wikipediaCategories: rows((fact) => fact.wikipedia, (titleId, name) => ({ titleId, name })),
  };
};
const byCountry = placed.filter((one) => 'country' in one);
const byLanguage = placed.filter((one) => 'languages' in one);
const only = (slug: string) => byCountry.filter((one) => one.slug === slug);

describe('a title is British', () => {
  // No test of its own but the country, so that nothing else can keep a title out
  const isBritish = (fact: Fact) =>
    placedTitles(only('british-sitcom'), new Map([['sitcom', new Set(['tt1'])]]), tagsOf({ tt1: fact }), []).get('british-sitcom')!.has('tt1');

  it.each<[string, Fact]>([
    ['a series of no other country, wherever it is set', { type: 'series', countries: ['GB'], keywords: ['benidorm, spain'] }],
    ['a film of no other country', { countries: ['GB'] }],
    ['one that is set in both', { countries: ['GB'], keywords: ['los angeles, california'], overview: 'She leaves Yorkshire.' }],
    ['one made with others and set there', { countries: ['GB', 'US'], keywords: ['london, england'] }],
    ['one that only Wikipedia calls British, and that is set there', { countries: ['US'], wikipedia: ['2000s British mystery films', 'Films set in London'] }],
    ['one after a British novel', { countries: ['FR', 'GB'], wikipedia: ['Films based on British novels'] }],
  ])('when it is %s', (_, fact) => expect(isBritish(fact)).toBe(true));

  it.each<[string, Fact]>([
    ['a film with British money and an American story', { countries: ['GB'], keywords: ['new york city'] }],
    ['a film set in another country', { countries: ['GB'], keywords: ['oslo, norway'] }],
    ['one made with others that says nothing of Britain', { countries: ['GB', 'US'] }],
    ['one made with others about an American there', { countries: ['GB', 'US'], overview: 'An American student in London.' }],
    ['one that Wikipedia calls British and that says nothing else', { countries: ['US'], wikipedia: ['2010s British action films'] }],
    ['one set there and made elsewhere', { countries: ['US'], keywords: ['london, england'] }],
    ['one of New England and New South Wales', { countries: ['GB', 'AU'], overview: 'From New England to New South Wales.' }],
    ['one of which no country is known', {}],
  ])('and not when it is %s', (_, fact) => expect(isBritish(fact)).toBe(false));

  it('by what Wikipedia says of it, not of its places or its remakes', () => {
    for (const name of ['1990s British sitcoms', 'Films set in Yorkshire', 'Television shows based on British novels']) expect(tellsOrigin('GB', name), name).toBe(true);
    for (const name of ['Films shot in London', 'American remakes of British films', 'Films set in British Columbia', 'French comedy films']) {
      expect(tellsOrigin('GB', name), name).toBe(false);
    }
  });
});

describe('the categories worked out from others', () => {
  const british = { countries: ['GB'], genres: [COMEDY], imdb: ['Comedy'] };
  const comedies = (...ids: string[]) => new Map([['comedy', new Set(ids)]]);
  const found = (facts: Record<string, Fact>, wider = comedies(...Object.keys(facts)), corrections: Parameters<typeof placedTitles>[3] = []) =>
    placedTitles(only('british-comedy'), wider, tagsOf(facts), corrections).get('british-comedy');

  it('have names and slugs of their own, and stand on categories there are', () => {
    const known = new Set(listed.map(({ slug }) => slug));
    const slugs = placed.map(({ slug }) => slug);
    expect(new Set([...known, ...slugs]).size).toBe(known.size + slugs.length);
    expect(slugs.filter((slug) => retired.some(({ from }) => slug in from))).toEqual([]);
    for (const { slug, name, wider } of placed) {
      expect(slug).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
      expect(conceptNames.get(slug)).toBe(name);
      expect(tasteAbout(slug)).toBe('genres and themes');
      expect(wider.every((one) => conceptNames.has(one) && one !== slug)).toBe(true);
    }
    for (const { of, wider } of byCountry) expect(of.every((one) => known.has(one) && wider.includes(one))).toBe(true);
    expect(narrowSlugs.every((slug) => conceptNames.has(slug))).toBe(true);
  });

  it('hold what is in the wider one, of the country, and borne out', () => {
    const facts = { tt1: british, tt2: british, tt3: { ...british, countries: ['US'] }, tt4: { ...british, imdb: [] }, tt5: { ...british, genres: [] } };
    expect(found(facts, comedies('tt1', 'tt3', 'tt4', 'tt5'))).toEqual(new Set(['tt1']));
  });

  it('want a word of police or detection for crime, and one of two categories', () => {
    const crime = { countries: ['GB'], genres: [80] };
    const facts = { tt1: { ...crime, overview: 'An inspector calls.' }, tt2: { ...crime, keywords: ['murder mystery'] }, tt3: { ...crime, keywords: ['detective'] } };
    const wider = new Map([['police', new Set(['tt1', 'tt2'])], ['whodunnit', new Set(['tt3'])]]);
    expect(placedTitles(only('british-crime'), wider, tagsOf(facts), []).get('british-crime')).toEqual(new Set(['tt1', 'tt3']));
  });

  it('follow what a person said of the wider one, and first what they said of the category itself', () => {
    const facts = { tt1: british, tt2: { countries: ['GB'] }, tt3: british, tt4: { countries: ['US'] } };
    const say = (titleId: string, category: string, belongs: boolean) => ({ titleId, category, belongs });
    // Put into comedies by hand, it needs no genre to bear it out. The wider set is given as corrected
    expect(found(facts, comedies('tt1', 'tt2'), [say('tt2', 'comedy', true), say('tt3', 'comedy', false)])).toEqual(new Set(['tt1', 'tt2']));
    expect(found(facts, comedies('tt1'), [say('tt1', 'british-comedy', false), say('tt4', 'british-comedy', true)])).toEqual(new Set(['tt4']));
  });
});

describe('the categories that go by the language', () => {
  const made = (titleId: string, originalLanguage: string | null, countries: string[], type: SpokenTitle['type'] = 'movie') => ({ titleId, type, originalLanguage, countries });
  // Public titles, as TMDB describes them
  const [andhadhun, sholay, sacredGames, vikram, patherPanchali, passage, afterlife] = [
    made('tt8108198', 'hi', ['IN']),
    made('tt0073707', 'hi', ['IN']),
    made('tt6077448', 'hi', ['IN'], 'series'),
    made('tt9179430', 'ta', ['IN']),
    made('tt0048473', 'bn', ['IN']),
    made('tt0087892', 'en', ['GB', 'US']),
    made('tt1319716', 'en', ['GB', 'IN']),
  ] as const;
  const all = [andhadhun, sholay, sacredGames, vikram, patherPanchali, passage, afterlife];
  const of = (slug: string, among: readonly SpokenTitle[] = all, corrections: Parameters<typeof spokenTitles>[2] = []) =>
    [...spokenTitles(byLanguage, among, corrections).get(slug)!].sort();
  const ids = (...titles: SpokenTitle[]) => titles.map(({ titleId }) => titleId).sort();

  it('hold Hindi films from India as Bollywood', () => expect(of('bollywood')).toEqual(ids(andhadhun, sholay)));
  it('hold a Tamil film as Indian and not as Bollywood', () => {
    expect(of('indian-languages')).toContain(vikram.titleId);
    expect(of('bollywood')).not.toContain(vikram.titleId);
  });
  it('hold no English film as either, shot in India or co-produced there', () => {
    for (const slug of ['bollywood', 'indian-languages']) for (const { titleId } of [passage, afterlife]) expect(of(slug)).not.toContain(titleId);
  });
  it('hold series and other languages of India as Indian', () => expect(of('indian-languages')).toEqual(ids(andhadhun, sholay, sacredGames, vikram, patherPanchali)));
  it('hold no Hindi film made elsewhere alone', () => expect(of('indian-languages', [made('tt1', 'hi', ['GB'])])).toEqual([]));

  it('go by the original language alone elsewhere, Cantonese being Chinese', () => {
    const others = [made('tt1', 'ja', ['US']), made('tt2', 'zh', ['TW'], 'series'), made('tt3', 'cn', ['HK']), made('tt4', 'es', ['MX']), made('tt5', 'en', ['JP']), made('tt6', null, ['JP'])];
    expect(['japanese', 'chinese', 'spanish', 'korean'].map((slug) => of(slug, others))).toEqual([['tt1'], ['tt2', 'tt3'], ['tt4'], []]);
  });

  it('give no two of them one language, but for Bollywood', () => {
    const languages = byLanguage.filter(({ slug }) => slug !== 'bollywood').flatMap((one) => one.languages);
    expect(new Set(languages).size).toBe(languages.length);
    expect(languages).not.toContain('en');
  });

  it('follow first what a person said of the category itself', () => {
    const say = (titleId: string, category: string, belongs: boolean) => ({ titleId, category, belongs });
    const said = [say(sholay.titleId, 'bollywood', false), say(passage.titleId, 'indian-languages', true)];
    expect(of('bollywood', all, said)).toEqual(ids(andhadhun));
    expect(of('indian-languages', all, said)).toEqual(ids(andhadhun, sholay, sacredGames, vikram, patherPanchali, passage));
  });

  describe('beside a narrower one', () => {
    const byConcept = new Map([
      ['anime', new Set(['anime', 'foreign anime'])],
      ['japanese', new Set(['anime', 'japanese'])],
      ['bollywood', new Set(['hindi'])],
      ['indian-languages', new Set(['hindi', 'tamil'])],
    ]);
    const never = (...answers: [string, 'love' | 'fine' | 'never'][]) => {
      const said = answers.map(([concept, answer]) => ({ viewerId: alex, concept, answer }));
      return [...(neverTitles([], said.filter(({ answer }) => answer === 'never'), [], byConcept, said).get(alex) ?? [])];
    };

    it.each(['love', 'fine'] as const)('keep the anime of who never wants Japanese films, where that is answered %s', (answer) =>
      expect(never(['anime', answer], ['japanese', 'never'])).toEqual(['japanese']));
    it('lift the anime of who loves it', () => {
      const answers = [{ concept: 'anime', answer: 'love' as const }, { concept: 'japanese', answer: 'never' as const }];
      expect(viewerConcepts(answers, byConcept).get('anime')!.value).toBe(params.loved_concept_value);
    });
    it('keep out Bollywood where Indian films are fine', () => expect(never(['bollywood', 'never'], ['indian-languages', 'fine'])).toEqual(['hindi']));
    it('keep Bollywood where it is fine and Indian films are not', () => expect(never(['bollywood', 'fine'], ['indian-languages', 'never'])).toEqual(['tamil']));
    it('are known as wider', () => {
      expect([isWider('japanese', 'anime'), isWider('indian-languages', 'bollywood'), isWider('anime', 'japanese')]).toEqual([true, true, false]);
      expect(narrowSlugs).toEqual(expect.arrayContaining(['anime', 'bollywood', 'british-comedy']));
    });
  });
});

describe('an answer about a narrower category', () => {
  // `both` is a British sitcom, `british` a British comedy, `other` any comedy
  const byConcept = new Map([
    ['comedy', new Set(['both', 'british', 'other'])],
    ['sitcom', new Set(['both', 'foreign'])],
    ['british-comedy', new Set(['both', 'british'])],
    ['british-sitcom', new Set(['both'])],
    ['horror', new Set(['british'])],
  ]);
  type Answers = Parameters<typeof viewerConcepts>[0];
  const values = (answers: Answers) =>
    Object.fromEntries([...viewerConcepts(answers, byConcept)].map(([titleId, { value }]) => [titleId, value]).sort());
  const { loved_concept_value: love, favourite_concept_value: favourite } = params;

  it('lifts its titles, and those of a wider one it is taken from are held back', () => {
    expect(values([{ concept: 'british-comedy', answer: 'love' }])).toEqual({ both: love, british: love });
    expect(values([{ concept: 'comedy', answer: 'less' }, { concept: 'british-comedy', answer: 'love' }])).toEqual({ both: love, british: love, other: -1 });
    expect(values([{ concept: 'british-comedy', answer: 'less' }, { concept: 'comedy', answer: 'favourite' }])).toEqual({ both: -1, british: -1, other: favourite });
  });

  it('goes by the narrowest there is', () => {
    const answers: Answers = [{ concept: 'sitcom', answer: 'less' }, { concept: 'british-comedy', answer: 'less' }, { concept: 'british-sitcom', answer: 'love' }];
    expect(values(answers)).toEqual({ both: love, british: -1, foreign: -1 });
  });

  it('counts a title of several loved categories once', () => {
    const all = ['comedy', 'sitcom', 'british-comedy', 'british-sitcom'].map((concept) => ({ concept, answer: 'love' as const }));
    expect(values(all)).toEqual({ both: love, british: love, foreign: love, other: love });
    expect(viewerConcepts(all, byConcept).get('both')!.loved).toBe('british-sitcom');
  });

  it('leaves alone what is said of a category that is no wider one', () => {
    expect(values([{ concept: 'horror', answer: 'less' }, { concept: 'british-comedy', answer: 'love' }]).british).toBe(love - 1);
  });

  it('counts when it is `fine`, and says nothing when it is not known', () => {
    expect(values([{ concept: 'comedy', answer: 'less' }, { concept: 'british-comedy', answer: 'fine' }])).toEqual({ other: -1 });
    expect(values([{ concept: 'comedy', answer: 'less' }, { concept: 'british-comedy', answer: 'skip' }])).toEqual({ both: -1, british: -1, other: -1 });
  });

  it('goes before a `never` about a wider one, for the viewer who said it', () => {
    const never = (viewerId: number, concept: string) => ({ viewerId, concept, answer: 'never' as const });
    const refused = [never(alex, 'comedy'), never(sam, 'comedy')];
    const said = [...refused, { viewerId: alex, concept: 'british-sitcom', answer: 'love' as const }];
    expect(neverTitles([], refused, [], byConcept, said)).toEqual(new Map([[alex, new Set(['british', 'other'])], [sam, new Set(['both', 'british', 'other'])]]));
    expect(neverTitles([], [never(alex, 'british-comedy')], [], byConcept)).toEqual(new Map([[alex, new Set(['both', 'british'])]]));
    // Each of its own: a love of British comedies takes nothing from a `never` about sitcoms
    const sitcoms = [never(alex, 'sitcom')];
    expect(neverTitles([], sitcoms, [], byConcept, [...sitcoms, { viewerId: alex, concept: 'british-comedy' }])).toEqual(new Map([[alex, new Set(['both', 'foreign'])]]));
  });

  it('leaves out a title of a loved British category that is of another one answered `never`', () => {
    const refused = [{ viewerId: alex, concept: 'comedy' }, { viewerId: alex, concept: 'horror' }];
    const said = [...refused, { viewerId: alex, concept: 'british-comedy' }];
    expect(neverTitles([], refused, [], byConcept, said)).toEqual(new Map([[alex, new Set(['british', 'other'])]]));
    const narrowest = [{ viewerId: alex, concept: 'british-sitcom' }];
    expect(neverTitles([], narrowest, [], byConcept, [...said, ...narrowest])).toEqual(new Map([[alex, new Set(['both'])]]));
  });
});
