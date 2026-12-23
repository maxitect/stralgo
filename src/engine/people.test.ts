import { describe, expect, it } from 'vitest';
import { params } from './params.js';
import { leadingPerson, learnedPeople, peopleAffinity, peopleComponent, viewerPeople } from './people.js';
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
    const alex = peopleAffinity(profile(['a', 'b']), credits, []);
    expect(peopleAffinity(profile(['a', 'b']), [...credits, cast('s', LEAD, 0), cast('s', FIFTH, 1)], [])).toEqual(alex);
    expect(peopleAffinity(profile(['c']), credits, [])).toEqual(new Map());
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
    expect(total(alex, 'tt1').breakdown.people).toBeCloseTo(params.w_people * params.people_cast_weights[0]!);
    expect(total(sam, 'tt1').total).toBe(total(sam, 'tt2').total);
  });

  it('takes the strongest person plus a share of each further one', () => {
    const affinity = new Map([
      [DIRECTOR, 0.5],
      [LEAD, 0.5],
    ]);
    const lead = 0.5 * params.people_cast_weights[0]!;
    expect(peopleComponent([made('x', DIRECTOR), cast('x', LEAD, 0)], affinity)).toEqual({
      value: 0.5 + params.people_further_share * lead,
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
  const lifts = { people: 0.4, taste: 0.2, quality: 0.1 };
  const affinity = new Map([[LEAD, 1], [DIRECTOR, 1], [CREATOR, 1]]);

  it.each([
    ['cast', cast('x', LEAD, 0)],
    ['director', made('x', DIRECTOR)],
    ['creator', made('x', CREATOR, 'creator')],
  ])('names the person and the role: %s', (role, credit) => {
    const { person } = peopleComponent([credit], affinity);
    expect(leadingPerson(lifts, person)).toEqual({ personId: credit.personId, role });
  });

  it('keeps the usual reason when taste lifts the title more', () => {
    const { person } = peopleComponent([cast('x', LEAD, 0)], affinity);
    expect(leadingPerson({ ...lifts, taste: 0.5 }, person)).toBeUndefined();
  });
});
