import { describe, expect, it } from 'vitest';
import { concepts, listed, parseEntityKey } from './concepts.js';
import { params } from './params.js';
import { conceptTitles, neverTitles, orderConcepts, orderPeople, viewerConcepts } from './tastes.js';
import { universes } from './universes.js';

const [alex, sam] = [1, 2];

const noTags = { genres: [], imdbGenres: [], keywords: [], collections: [], texts: [], wikidataGenres: [], wikipediaCategories: [] };

describe('the concepts', () => {
  it('have distinct slugs and names, and something to be found by', () => {
    for (const key of ['slug', 'name'] as const) expect(new Set(concepts.map((one) => one[key])).size).toBe(concepts.length);
    for (const { slug, genres, imdb, keywords, loose } of concepts) {
      expect(slug).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
      expect(genres.length + imdb.length + keywords.length + loose.length).toBeGreaterThan(0);

    }
  });

  it('take a title with any telling mark, once', () => {
    const horror = concepts.filter((one) => one.slug === 'horror');
    const found = conceptTitles(horror, {
      ...noTags,
      genres: [
        { titleId: 'tt1', genreId: 27 },
        { titleId: 'tt2', genreId: 18 },
      ],
      imdbGenres: [{ titleId: 'tt4', genre: 'Horror' }],
      keywords: [
        { titleId: 'tt1', keywordId: 1, name: 'folk horror' },
        { titleId: 'tt3', keywordId: 2, name: 'supernatural horror' },
      ],
    });
    expect(found).toEqual(new Map([['horror', new Set(['tt1', 'tt3', 'tt4'])]]));
  });

  it('take a title with loose marks only where enough of them, its name or its overview, bear it out', () => {
    const prison = concepts.filter((one) => one.slug === 'prison');
    const keyword = (titleId: string, name: string) => ({ titleId, keywordId: 1, name });
    const [found] = conceptTitles(prison, {
      ...noTags,
      keywords: [
        keyword('tt1', 'prison'),
        keyword('tt2', 'prison'),
        keyword('tt3', 'prison'),
        keyword('tt3', 'inmate'),
        keyword('tt4', 'prison'),
        keyword('tt4', 'inmate'),
        keyword('tt4', 'superhero'),
        keyword('tt6', 'prison'),
      ],
      texts: [
        { titleId: 'tt1', name: 'One', overview: 'A family moves to the coast.' },
        { titleId: 'tt2', name: 'Two', overview: 'Two men share a cell in a jail.' },
        // An overview or a name alone is not enough
        { titleId: 'tt5', name: 'Five', overview: 'A prison.' },
        { titleId: 'tt6', name: 'The Prison', overview: null },
      ],
    }).values();
    expect(found).toEqual(new Set(['tt2', 'tt3', 'tt6']));
  });

  it('count a genre beside a loose keyword, never on its own', () => {
    const [found] = conceptTitles(
      concepts.filter((one) => one.slug === 'monsters'),
      {
        ...noTags,
        imdbGenres: ['tt1', 'tt2'].map((titleId) => ({ titleId, genre: 'Horror' })),
        keywords: ['tt1', 'tt3'].map((titleId) => ({ titleId, keywordId: 1, name: 'creature' })),
        texts: [{ titleId: 'tt2', name: 'The Beast', overview: 'A creature.' }],
      },
    ).values();
    expect(found).toEqual(new Set(['tt1']));
  });

  it('take a title with all of a set of genres, unless it has one the set leaves out', () => {
    const [found] = conceptTitles(
      concepts.filter((one) => one.slug === 'romcom'),
      {
        ...noTags,
        genres: ['tt1', 'tt2', 'tt3'].flatMap((titleId) => [10749, 35].map((genreId) => ({ titleId, genreId }))).concat({ titleId: 'tt2', genreId: 18 }),
        imdbGenres: ['tt1', 'tt2'].flatMap((titleId) => ['Comedy', 'Romance'].map((genre) => ({ titleId, genre }))),
      },
    ).values();
    expect(found).toEqual(new Set(['tt1']));
  });

  it('take more where the concept is strict', () => {
    const doctors = concepts.filter((one) => one.slug === 'medical');
    const keyword = (titleId: string, name: string) => ({ titleId, keywordId: 1, name });
    const [found] = conceptTitles(doctors, {
      ...noTags,
      keywords: ['tt1', 'tt2'].map((titleId) => keyword(titleId, 'doctor')).concat(keyword('tt2', 'nurse')),
      texts: ['tt1', 'tt2'].map((titleId) => ({ titleId, name: titleId, overview: 'The patients of a small clinic.' })),
    }).values();
    expect(found).toEqual(new Set(['tt2']));
  });

  it('keep to the genres a concept must be within', () => {
    const gore = concepts.filter((one) => one.slug === 'gore');
    const [found] = conceptTitles(gore, {
      ...noTags,
      genres: [{ titleId: 'tt1', genreId: 27 }],
      keywords: ['tt1', 'tt2'].map((titleId) => ({ titleId, keywordId: 1, name: 'splatter horror' })),
    }).values();
    expect(found).toEqual(new Set(['tt1']));
  });
});

describe('the universes', () => {
  it('have slugs and names of their own, apart from the concepts and the studios and channels, and ids to be found by', () => {
    for (const key of ['slug', 'name'] as const) expect(new Set(listed.map((one) => one[key])).size).toBe(listed.length);
    for (const { slug, keywordIds, collections } of universes) {
      expect(slug).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
      expect(parseEntityKey(slug)).toBeUndefined();
      expect(keywordIds.length + collections.length).toBeGreaterThan(0);
    }
  });

  it('join a film series and a keyword, so that several series and collections are one', () => {
    const [found] = conceptTitles(
      universes.filter((one) => one.slug === 'star-wars'),
      {
        ...noTags,
        keywords: [{ titleId: 'tt1', keywordId: 391469, name: 'star wars' }],
        collections: [
          { titleId: 'tt2', collectionId: 10 },
          { titleId: 'tt3', collectionId: 645 },
        ],
      },
    ).values();
    expect(found).toEqual(new Set(['tt1', 'tt2']));
  });
});

describe('a universe', () => {
  it('takes no title it is told to leave out', () => {
    const [found] = conceptTitles(
      universes.filter((one) => one.slug === 'star-trek'),
      {
        ...noTags,
        keywords: [
          { titleId: 'tt1', keywordId: 327763, name: 'star trek' },
          { titleId: 'tt2', keywordId: 327763, name: 'star trek' },
          { titleId: 'tt2', keywordId: 1646, name: 'autism' },
        ],
      },
    ).values();
    expect(found).toEqual(new Set(['tt1']));
  });
});

describe('an answer about a concept that has left the list', () => {
  const byConcept = new Map([['police' as const, new Set(['tt1'])]]);
  const answer = (concept: string, said: 'love' | 'never') => ({ viewerId: alex, concept, answer: said });

  it('does nothing, while one about a kept concept still acts', () => {
    const refused = [answer('gone', 'never'), answer('police', 'never')];
    expect(neverTitles([], refused, [], byConcept)).toEqual(new Map([[alex, new Set(['tt1'])]]));
    expect(viewerConcepts([answer('gone', 'love')], byConcept)).toEqual(new Map());
    expect(viewerConcepts([answer('police', 'love')], byConcept).get('tt1')?.value).toBe(params.loved_concept_value);
  });
});

describe('neverTitles', () => {
  const person = 7;
  const credit = (titleId: string, role: 'cast' | 'director' | 'creator', billingOrder: number | null = null) => ({
    titleId,
    personId: person,
    role,
    billingOrder,
  });
  const credits = [
    credit('tt1', 'cast', 0),
    credit('tt2', 'director'),
    credit('tt3', 'creator'),
    credit('tt4', 'cast', params.guest_billing_order),
  ];

  it('takes a person’s parts, direction and creations, but no guest spot, for the viewer who said it', () => {
    const found = neverTitles([{ viewerId: alex, personId: person }], [], credits, new Map());
    expect(found).toEqual(new Map([[alex, new Set(['tt1', 'tt2', 'tt3'])]]));
  });

  it('joins a viewer’s concepts and people', () => {
    const found = neverTitles(
      [{ viewerId: alex, personId: person }],
      [
        { viewerId: alex, concept: 'horror' },
        { viewerId: sam, concept: 'horror' },
        { viewerId: sam, concept: 'gone' },
      ],
      credits,
      new Map([['horror', new Set(['tt9'])]]),
    );
    expect(found.get(alex)).toEqual(new Set(['tt1', 'tt2', 'tt3', 'tt9']));
    expect(found.get(sam)).toEqual(new Set(['tt9']));
  });
});

describe('the order of the cards', () => {
  it('asks about those who recur first, then those with most titles, a comedian every third', () => {
    expect(orderPeople([9, 8], [1, 9, 2, 3, 4, 5], [50, 2, 51])).toEqual([9, 8, 1, 2, 50, 3, 4, 51, 5]);
  });

  it('runs on when either list ends, and repeats no one', () => {
    expect(orderPeople([], [1], [1, 2, 3])).toEqual([1, 2, 3]);
    expect(orderPeople([], [1, 2, 3], [])).toEqual([1, 2, 3]);
  });

  it('asks about the concepts of most rated titles, then the largest, and no empty one', () => {
    const byConcept = new Map([
      ['small', new Set(['a'])],
      ['large', new Set(['b', 'c', 'd'])],
      ['rated', new Set(['r', 'e'])],
      ['empty', new Set<string>()],
    ]);
    expect(orderConcepts(byConcept, new Set(['r'])).map(({ slug }) => slug)).toEqual(['rated', 'large', 'small']);
  });
});

describe('viewerConcepts', () => {
  const byConcept = new Map([
    ['heist', new Set(['both', 'loved'])],
    ['spies', new Set(['loved'])],
    ['horror', new Set(['both', 'held'])],
    ['gore', new Set(['held'])],
  ]);
  const answers = [
    { concept: 'heist', answer: 'love' as const },
    { concept: 'spies', answer: 'love' as const },
    { concept: 'horror', answer: 'less' as const },
    { concept: 'gore', answer: 'less' as const },
  ];

  it('counts several matches once on each side', () => {
    const found = viewerConcepts(answers, byConcept);
    const love = params.loved_concept_value;

    expect(found.get('loved')).toEqual({ value: love, loved: 'heist', less: [] });
    expect(found.get('held')).toEqual({ value: -1, less: ['horror', 'gore'] });
    expect(found.get('both')).toEqual({ value: love - 1, loved: 'heist', less: ['horror'] });
  });

  it('counts a favourite above a love, over a `less`, and names it first', () => {
    const found = viewerConcepts([...answers, { concept: 'spies', answer: 'favourite' as const }], byConcept);
    expect(params.favourite_concept_value).toBeGreaterThan(params.loved_concept_value);
    expect(found.get('loved')).toEqual({ value: params.favourite_concept_value, loved: 'spies', less: [] });
    // Where no favourite matches, the scores are those of before
    expect(found.get('both')).toEqual(viewerConcepts(answers, byConcept).get('both'));
    const over = viewerConcepts([{ concept: 'heist', answer: 'favourite' }, answers[2]!], byConcept);
    expect(over.get('both')!.value).toBe(params.favourite_concept_value - 1);
    expect(over.get('both')!.value).toBeGreaterThan(0);
  });

  it('reads `favourite`, `love` and `less` alone', () => {
    const other = (['fine', 'never', 'skip'] as const).map((answer) => ({ concept: 'heist', answer }));
    expect(viewerConcepts(other, byConcept)).toEqual(new Map());
  });
});
