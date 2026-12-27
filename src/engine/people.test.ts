import { describe, expect, it } from 'vitest';
import { params } from './params.js';
import { learnedPeople, peopleAffinity, peopleComponent, viewerPeople } from './people.js';
import { buildProfile } from './profile.js';
import { assembleRows } from './rows.js';
import { score } from './score.js';

type Credit = Parameters<typeof peopleComponent>[0][number];

const DIRECTOR = 1;
const LEAD = 2;
const FIFTH = 3;
const CREATOR = 4;

const cast = (titleId: string, personId: number, billingOrder: number): Credit => ({
  titleId,
  personId,
  role: 'cast',
  billingOrder,
});
const made = (titleId: string, personId: number, role: 'director' | 'creator' = 'director'): Credit => ({
  titleId,
  personId,
  role,
  billingOrder: null,
});

/** Four others billed first, then the person given fifth. */
const filled = (titleId: string, fifth: number, from = 100) => [
  ...[0, 1, 2, 3].map((place) => cast(titleId, from + place, place)),
  cast(titleId, fifth, 4),
];

const liked = (...titleIds: string[]) => titleIds.map((titleId) => ({ titleId, kind: 'watched' as const, weight: 1 }));
const profile = (exemplars: string[], antiExemplars: string[] = []) => ({
  exemplars: liked(...exemplars),
  antiExemplars: liked(...antiExemplars),
});

const affinityOf = (found: ReturnType<typeof learnedPeople>, personId: number) =>
  found.find((person) => person.personId === personId)?.affinity;

describe('learned affinity', () => {
  const credits = [cast('a', LEAD, 0), cast('b', LEAD, 0), cast('c', FIFTH, 0)];

  it('needs two liked titles', () => {
    const found = learnedPeople(profile(['a', 'b', 'c']), credits);
    expect(affinityOf(found, LEAD)).toBeCloseTo(2 * params.people_cast_weights[0]!);
    expect(affinityOf(found, FIFTH)).toBeUndefined();
  });

  it('is lowered by a disliked title, and gone when dislikes outweigh', () => {
    const all = [...credits, cast('d', LEAD, 4), cast('e', LEAD, 0), cast('f', LEAD, 0)];
    const before = affinityOf(learnedPeople(profile(['a', 'b']), all), LEAD)!;
    expect(affinityOf(learnedPeople(profile(['a', 'b'], ['e']), all), LEAD)!).toBeLessThan(before);
    expect(affinityOf(learnedPeople(profile(['a', 'b'], ['e', 'f']), all), LEAD)).toBeUndefined();
  });

  it('puts a director above a fifth-billed actor of the same titles', () => {
    const same = ['a', 'b'].flatMap((id, index) => [made(id, DIRECTOR), ...filled(id, FIFTH, 100 + index * 10)]);
    const found = learnedPeople(profile(['a', 'b']), same);
    expect(affinityOf(found, DIRECTOR)!).toBeGreaterThan(affinityOf(found, FIFTH)!);
  });

  it('counts a person once per title, by their strongest role', () => {
    const both = ['a', 'b'].flatMap((id) => [made(id, DIRECTOR), cast(id, DIRECTOR, 0)]);
    expect(affinityOf(learnedPeople(profile(['a', 'b']), both), DIRECTOR)).toBe(2);
  });

  it('leaves out a guest', () => {
    const guests = [cast('a', LEAD, params.guest_billing_order), cast('b', LEAD, params.guest_billing_order)];
    expect(learnedPeople(profile(['a', 'b']), guests)).toEqual([]);
  });

  it('counts titles that share most of their cast as one franchise', () => {
    const ensemble = (titleId: string) => [0, 1, 2].map((place) => cast(titleId, 200 + place, place));
    const franchise = [...['a', 'b', 'c'].flatMap(ensemble), made('a', DIRECTOR), made('d', DIRECTOR)];
    const found = learnedPeople(profile(['a', 'b', 'c', 'd']), franchise);
    expect(found.map((person) => person.personId)).toEqual([DIRECTOR]);

    // One title outside the franchise makes its actor recur, and the franchise still counts once
    const outside = learnedPeople(profile(['a', 'b', 'c', 'd']), [...franchise, cast('d', 200, 0)]);
    expect(affinityOf(outside, 200)).toBeCloseTo(2 * params.people_cast_weights[0]!);
    expect(affinityOf(outside, 201)).toBeUndefined();
  });

  it('reads one viewer’s history alone', () => {
    const viewers = [
      { id: 1, slug: 'alex', name: 'Alex' },
      { id: 2, slug: 'sam', name: 'Sam' },
    ];
    const today = new Date(Date.UTC(2026, 0, 20));
    const seen = (titleId: string, viewerId: number) => ({
      titleId,
      snapshots: [],
      episodes: [],
      audience: { viewerIds: [viewerId], source: 'manual' as const },
      seen: [{ viewerId, createdAt: today }],
    });
    const all = [...credits, cast('s', LEAD, 0), cast('t', FIFTH, 0)];
    const found = (samsTitle: string) => {
      const inputs = { viewers, titles: [seen('a', 1), seen('b', 1), seen(samsTitle, 2)] };
      return viewers.map((viewer) => learnedPeople(buildProfile(viewer, inputs, today), all));
    };
    const [alex, sam] = found('s');
    expect(alex!.map((person) => person.personId)).toEqual([LEAD]);
    expect(sam).toEqual([]);
    expect(found('t')[0]).toEqual(alex);
  });
});

describe('named favourites', () => {
  const candidate = [cast('x', LEAD, 0)];

  it('lifts a candidate with no history, for that viewer alone', () => {
    const alex = peopleAffinity(profile([]), [], [{ personId: LEAD }]);
    const sam = peopleAffinity(profile([]), [], []);
    expect(alex.get(LEAD)).toBe(params.named_person_affinity);
    expect(peopleComponent(candidate, alex).value).toBeGreaterThan(peopleComponent([cast('y', FIFTH, 0)], alex).value);
    expect(peopleComponent(candidate, sam).value).toBe(0);
  });

  it('outranks the strongest learned person', () => {
    const credits = ['a', 'b', 'c', 'd'].map((id) => made(id, DIRECTOR));
    const affinity = peopleAffinity(profile(['a', 'b', 'c', 'd']), credits, [{ personId: LEAD }]);
    expect(affinity.get(LEAD)).toBeGreaterThanOrEqual(affinity.get(DIRECTOR)!);
  });
});

describe('the component', () => {
  it('lifts the score of a title with a named person, for that viewer alone', () => {
    const credits = [cast('tt1', LEAD, 0), cast('tt2', FIFTH, 0)];
    const alex = viewerPeople(peopleAffinity(profile([]), [], [{ personId: LEAD }]), credits);
    const sam = viewerPeople(peopleAffinity(profile([]), [], []), credits);
    const total = (people: typeof alex, imdbId: string) =>
      score(
        { taste: new Map(), people },
        { imdbId, type: 'movie', releaseDate: null, homeReleaseDate: null, rating: undefined },
        { library: new Map(), poolMeans: {} },
        new Date(Date.UTC(2026, 0, 1)),
      );
    expect(total(alex, 'tt1').total).toBeGreaterThan(total(alex, 'tt2').total);
    expect(total(alex, 'tt1').breakdown.people).toBeCloseTo(
      params.w_people * params.people_liked_share * params.people_cast_weights[0]!,
    );
    expect(total(sam, 'tt1').total).toBe(total(sam, 'tt2').total);
  });

  it.each([
    ['loved alone, at half', [DIRECTOR], [], 0.1],
    ['less alone, in full', [], [DIRECTOR], -0.2],
    ['loved and less in equal roles, which cancel', [DIRECTOR], [CREATOR], 0],
    ['loved the stronger, at half of what is left', [DIRECTOR], [LEAD], 0.02],
    ['less the stronger, in full', [LEAD], [DIRECTOR], -0.04],
  ])('counts %s', (_, loved, less, expected) => {
    const credits = [made('tt1', DIRECTOR), made('tt1', CREATOR, 'creator'), cast('tt1', LEAD, 0)];
    const named = (ids: number[]) => ids.map((personId) => ({ personId }));
    const people = viewerPeople(peopleAffinity(profile([]), credits, named(loved), named(less)), credits);
    const title = { imdbId: 'tt1', type: 'movie' as const, releaseDate: null, homeReleaseDate: null, rating: undefined };
    const { breakdown } = score({ taste: new Map(), people }, title, { library: new Map(), poolMeans: {} }, new Date(Date.UTC(2026, 0, 1)));
    expect(breakdown.people).toBeCloseTo(expected);
  });

  describe('an all-time favourite', () => {
    const credits = [made('tt1', DIRECTOR), made('tt1', CREATOR, 'creator'), cast('tt1', LEAD, 0), cast('tt1', FIFTH, 4)];
    const people = (loved: Parameters<typeof peopleAffinity>[2], less: number[] = []) =>
      viewerPeople(peopleAffinity(profile([]), credits, loved, less.map((personId) => ({ personId }))), credits);
    const title = { imdbId: 'tt1', type: 'movie' as const, releaseDate: null, homeReleaseDate: null, rating: undefined };
    const total = (...given: Parameters<typeof people>) =>
      score({ taste: new Map(), people: people(...given) }, title, { library: new Map(), poolMeans: {} }, new Date(Date.UTC(2026, 0, 1))).total;

    it.each([
      ['director', DIRECTOR],
      ['lead', LEAD],
      ['fifth in the cast', FIFTH],
    ])('raises the score above a loved %s', (_, personId) => {
      expect(total([{ personId, answer: 'favourite' }])).toBeGreaterThan(total([{ personId, answer: 'love' }]));
      expect(total([{ personId, answer: 'love' }])).toBe(total([{ personId }]));
    });

    it('raises it beside others who are loved, whose side is full', () => {
      const others = [{ personId: CREATOR }, { personId: LEAD }];
      expect(total([{ personId: DIRECTOR, answer: 'favourite' }, ...others])).toBeGreaterThan(total([{ personId: DIRECTOR }, ...others]));
      // Loved people alone stay at 1, however many
      expect(people([{ personId: DIRECTOR }, ...others]).get('tt1')!.value).toBe(params.people_liked_share);
    });

    it('wins over a `less` of the same role, which cancels a love', () => {
      expect(total([{ personId: DIRECTOR }], [CREATOR])).toBe(0);
      expect(total([{ personId: DIRECTOR, answer: 'favourite' }], [CREATOR])).toBeGreaterThan(0);
    });
  });

  it('takes the strongest person plus a share of each further one', () => {
    const affinity = new Map([
      [DIRECTOR, 0.5],
      [LEAD, 0.5],
    ]);
    const lead = 0.5 * params.people_cast_weights[0]!;
    expect(peopleComponent([made('x', DIRECTOR), cast('x', LEAD, 0)], affinity)).toEqual({
      value: params.people_liked_share * (0.5 + params.people_further_share * lead),
      person: { personId: DIRECTOR, role: 'director' },
    });
  });

  it('stays from 0 to 1 whatever the input', () => {
    let seed = 7;
    const next = (limit: number) => (seed = (seed * 48271) % 2147483647) % limit;
    const roles = ['cast', 'director', 'creator'] as const;
    for (let run = 0; run < 500; run++) {
      const ids = Array.from({ length: next(8) }, () => `t${next(6)}`);
      const credits = Array.from({ length: next(60) }, (): Credit => {
        const role = roles[next(3)]!;
        return { titleId: `t${next(6)}`, personId: next(12), role, billingOrder: role === 'cast' ? next(600) : null };
      });
      const entries = () => ids.map((titleId) => ({ titleId, kind: 'watched' as const, weight: next(400) / 100 }));
      const affinity = peopleAffinity({ exemplars: entries(), antiExemplars: entries() }, credits, [
        { personId: next(12) },
      ]);
      const values = [...affinity.values(), peopleComponent(credits, affinity).value];
      for (const value of values) {
        expect(value).toBeGreaterThanOrEqual(0);
        expect(value).toBeLessThanOrEqual(1);
      }
    }
  });
});

describe('the person a reason names', () => {
  const today = new Date(Date.UTC(2026, 5, 1));
  const id = (n: number) => `tt${String(n).padStart(7, '0')}`;
  const candidate = (imdbId: string) => ({
    imdbId,
    type: 'movie' as const,
    releaseDate: '2015-01-01',
    homeReleaseDate: null,
    rating: { averageRating: 8, voteCount: 50_000 },
  });
  // A full row and three more, each with less taste than the one before: 0.55 to 0.11 of the score
  const pool = Array.from({ length: params.row_size + 3 }, (_, index) => id(index + 1));
  const tastes = pool.map((titleId, index) => [titleId, { taste: 1 - index / 55, exemplars: [] }] as const);
  const TOP = pool[0]!;
  const OUT = pool.at(-1)!;

  const viewer = (n: number, slug: string, credits: Credit[], named: number[] = []) => ({
    id: n,
    slug,
    taste: new Map(tastes),
    clusters: { movie: [], series: [], mixed: [] },
    people: viewerPeople(
      peopleAffinity(
        profile([]),
        [],
        named.map((personId) => ({ personId })),
      ),
      credits,
    ),
  });
  const rows = (viewers: ReturnType<typeof viewer>[], over: Partial<Parameters<typeof assembleRows>[0]> = {}) =>
    assembleRows(
      {
        viewers,
        candidates: pool.map(candidate),
        library: new Map(),
        titles: [],
        vectors: new Map(),
        dismissals: [],
        seenElsewhere: [],
        never: new Map(),
        opinions: [],
        impressions: [],
        picks: [],
        recentPicks: [],
        poolMeans: { movie: 6.3 },
        ...over,
      },
      today,
    );
  const itemIn = (found: ReturnType<typeof rows>, titleId: string) =>
    found.flatMap((row) => row.items).find((item) => item.titleId === titleId);

  it.each([
    ['cast', cast(OUT, LEAD, 0), LEAD],
    ['director', made(OUT, DIRECTOR), DIRECTOR],
    ['creator', made(OUT, CREATOR, 'creator'), CREATOR],
  ])('names the person who brings a title into the row, with the role: %s', (role, credit, personId) => {
    expect(itemIn(rows([viewer(1, 'alex', [credit])]), OUT)).toBeUndefined();
    expect(itemIn(rows([viewer(1, 'alex', [credit], [personId])]), OUT)?.person).toEqual({ personId, role });
  });

  it('keeps the usual reason for a title that is in the row anyway', () => {
    const item = itemIn(rows([viewer(1, 'alex', [made(TOP, DIRECTOR)], [DIRECTOR])]), TOP)!;
    expect(item.breakdown.people).toBeGreaterThan(0);
    expect(item.person).toBeUndefined();
  });

  it('names no one where the row has room for every title', () => {
    const found = rows([viewer(1, 'alex', [made(OUT, DIRECTOR)], [DIRECTOR])], { candidates: [candidate(OUT)] });
    expect(itemIn(found, OUT)).not.toHaveProperty('person');
  });

  it('leaves a curator pick and a watchlist title their own reasons', () => {
    const alex = [viewer(1, 'alex', [made(OUT, DIRECTOR)], [DIRECTOR])];
    const picked = { titleId: OUT, viewerId: 1, reason: 'Picked', pickedAt: today };
    expect(itemIn(rows(alex, { recentPicks: [picked] }), OUT)).not.toHaveProperty('person');
    expect(itemIn(rows(alex, { library: new Map([[OUT, 'watchlist' as const]]) }), OUT)).not.toHaveProperty('person');
  });

  // Fifth billing adds six places' worth of score
  const fifth = (titleId: string) => filled(titleId, LEAD);

  it('names no one for a title the re-rank brings up from below the cut', () => {
    const low = id(99);
    // Every other title is alike, so the re-rank lifts the one that is not
    const vectors = new Map(pool.map((titleId) => [titleId, [1, 0]])).set(low, [0, 1]);
    const found = rows([viewer(1, 'alex', fifth(low), [LEAD])], {
      candidates: [...pool, low].map(candidate),
      vectors,
    });
    expect(itemIn(found, low)!.breakdown.people).toBeGreaterThan(0);
    expect(itemIn(found, low)).not.toHaveProperty('person');
  });

  it('names no one for the first title past the line, though it ties with it and the re-rank lifts it', () => {
    // One more level title than the row holds: the last by id is the one left over
    const level = Array.from({ length: params.row_size + 1 }, (_, index) => id(index + 1));
    const last = level.at(-1)!;
    const alex = {
      ...viewer(1, 'alex', [], [DIRECTOR]),
      taste: new Map(level.map((titleId) => [titleId, { taste: 0.5, exemplars: [] }] as const)),
      people: viewerPeople(
        new Map([[DIRECTOR, 1]]),
        level.map((titleId) => made(titleId, DIRECTOR)),
      ),
    };
    const vectors = new Map(level.map((titleId) => [titleId, [1, 0]])).set(last, [0, 1]);
    const found = rows([alex], { candidates: level.map(candidate), vectors });
    expect(itemIn(found, level[0]!)!.person).toBeDefined();
    expect(itemIn(found, last)).not.toHaveProperty('person');
  });

  it('names the person who lifts a title into the shared row by changing who is lowest', () => {
    const tasted = (n: number, slug: string, outTaste: number, named: number[]) => ({
      ...viewer(n, slug, [made(OUT, DIRECTOR)], named),
      taste: new Map(tastes).set(OUT, { taste: outTaste, exemplars: [] }),
    });
    // Without the director Alex is the lowest, far below the line. With them Sam is
    const both = (named: number[]) => [tasted(1, 'alex', 0.18, named), tasted(2, 'sam', 0.45, [])];
    const inShared = (named: number[]) => rows(both(named))[0]!.items.find((item) => item.titleId === OUT);
    expect(inShared([])).toBeUndefined();
    expect(inShared([DIRECTOR])?.person).toEqual({ personId: DIRECTOR, role: 'director' });
  });

  it('carries no person into the next row for a title the re-rank dropped', () => {
    // The eight below the cut are like nothing, so the re-rank leaves out the last of the alike ones
    const alike = pool.length - 9;
    const vectors = new Map(
      pool.map((titleId, index) => {
        const axis = index >= alike && titleId !== OUT ? index - alike + 1 : 0;
        return [titleId, Array.from({ length: 9 }, (_, at) => (at === axis ? 1 : 0))] as const;
      }),
    );
    const named = () => viewer(1, 'alex', fifth(OUT), [LEAD]);
    expect(itemIn(rows([named()]), OUT)?.person).toEqual({ personId: LEAD, role: 'cast' });

    const both = [named(), { ...named(), id: 2, slug: 'sam' }];
    const found = rows(both, { vectors });
    const rowOf = found.find((row) => row.items.some((item) => item.titleId === OUT))!;
    expect(rowOf.rowId).toBe('for-alex-movie');
    expect(itemIn(found, OUT)).not.toHaveProperty('person');
  });

  const shownOn = (titleIds: string[], days: number) =>
    titleIds.flatMap((titleId) =>
      Array.from({ length: days }, (_, day) => ({ titleId, shownOn: `2026-05-${String(20 + day).padStart(2, '0')}` })),
    );

  it('reads the line after decay: what decay drops below the person’s own title names no one', () => {
    // Tastes so close that the decay of a few shown days is more than what is between the line and OUT
    const close = pool.map((titleId, index) => [titleId, { taste: 1 - index / 550, exemplars: [] }] as const);
    const named = [{ ...viewer(1, 'alex', [made(OUT, DIRECTOR)], [DIRECTOR]), taste: new Map(close) }];
    expect(itemIn(rows(named), OUT)?.person).toBeDefined();
    const found = rows(named, { impressions: shownOn(pool.slice(-4, -1), params.cooldown_after_days - 1) });
    expect(itemIn(found, OUT)).toBeDefined();
    expect(itemIn(found, OUT)).not.toHaveProperty('person');
  });

  it('reads the line after cooldown: a row with room left names no one', () => {
    const named = [viewer(1, 'alex', [made(OUT, DIRECTOR)], [DIRECTOR])];
    const cooling = pool.slice(0, pool.length - params.row_size);
    const found = rows(named, { impressions: shownOn(cooling, params.cooldown_after_days) });
    expect(itemIn(found, cooling[0]!)).toBeUndefined();
    expect(itemIn(found, OUT)).not.toHaveProperty('person');
  });

  it('never names a person for an exploration draw', () => {
    // All level, so that a title from far down the ranking is level with the line too
    const many = Array.from({ length: params.explore_rank_min + 20 }, (_, index) => id(index + 1));
    const alex = {
      ...viewer(1, 'alex', [], [DIRECTOR]),
      taste: new Map(many.map((titleId) => [titleId, { taste: 0.5, exemplars: [] }] as const)),
      people: viewerPeople(
        new Map([[DIRECTOR, 1]]),
        many.map((titleId) => made(titleId, DIRECTOR)),
      ),
    };
    const items = rows([alex], { candidates: many.map(candidate) }).find((row) => row.rowId === 'for-alex-movie')!.items;
    const drawn = items.filter((item) => many.indexOf(item.titleId) >= params.row_size);
    expect(drawn).toHaveLength(params.explore_slots);
    for (const item of drawn) expect(item).not.toHaveProperty('person');
    for (const item of items.filter((item) => !drawn.includes(item))) expect(item.person).toBeDefined();
  });

  it('takes the person of the viewer with the largest people part in a shared row', () => {
    const credits = [cast(OUT, LEAD, 1), made(OUT, DIRECTOR)];
    const shared = (first: number, second: number) =>
      rows([viewer(1, 'alex', credits, [first]), viewer(2, 'sam', credits, [second])])[0]!;
    const named = (row: ReturnType<typeof shared>) => row.items.find((item) => item.titleId === OUT)?.person?.personId;
    expect(shared(LEAD, DIRECTOR).rowId).toBe('for-us-movie');
    expect(named(shared(LEAD, DIRECTOR))).toBe(DIRECTOR);
    expect(named(shared(DIRECTOR, LEAD))).toBe(DIRECTOR);
    // Equal parts: the first viewer in configuration order
    const tied = [made(OUT, DIRECTOR), made(OUT, CREATOR, 'creator')];
    const row = rows([viewer(1, 'alex', tied, [CREATOR]), viewer(2, 'sam', tied, [DIRECTOR])])[0]!;
    expect(named(row)).toBe(CREATOR);
  });
});
