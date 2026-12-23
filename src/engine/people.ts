import type { favouritePeople, titlePeople } from '../db/schema/index.js';
import { params } from './params.js';
import type { buildProfile } from './profile.js';

type Credit = Pick<typeof titlePeople.$inferSelect, 'titleId' | 'personId' | 'role' | 'billingOrder'>;
type Profile = Pick<ReturnType<typeof buildProfile>, 'exemplars' | 'antiExemplars'>;
type Favourite = Pick<typeof favouritePeople.$inferSelect, 'personId'>;
type Part = Pick<Credit, 'personId' | 'role'> & { weight: number };

export const isGuest = ({ role, billingOrder }: Pick<Credit, 'role' | 'billingOrder'>) =>
  role === 'cast' && (billingOrder ?? 0) >= params.guest_billing_order;

/** What each person counts for in one title, by their strongest role there. Guests are left out. */
function partsOf(credits: readonly Credit[]): Part[] {
  const cast = credits
    .filter((credit) => credit.role === 'cast' && !isGuest(credit))
    .sort((a, b) => (a.billingOrder ?? 0) - (b.billingOrder ?? 0) || a.personId - b.personId);
  const weighted = [
    ...credits.filter((credit) => credit.role !== 'cast').map(({ personId, role }) => ({ personId, role, weight: 1 })),
    ...cast.map(({ personId, role }, place) => ({ personId, role, weight: params.people_cast_weights[place] ?? 0 })),
  ];
  const parts = new Map<number, Part>();
  for (const part of weighted) {
    if (part.weight > (parts.get(part.personId)?.weight ?? 0)) parts.set(part.personId, part);
  }
  return [...parts.values()];
}

/**
 * The franchise of each title, as the id of one title of it. The catalogue holds no franchise, so titles that share
 * `people_franchise_shared_cast` of their cast count as one, and so do titles linked through a third.
 */
function franchises(titles: ReadonlyMap<string, readonly Credit[]>): Map<string, string> {
  const casts = [...titles].map(([titleId, credits]) => ({
    titleId,
    cast: new Set(credits.filter((c) => c.role === 'cast' && !isGuest(c)).map((c) => c.personId)),
  }));
  const parent = new Map(casts.map(({ titleId }) => [titleId, titleId]));
  const root = (titleId: string): string => {
    const up = parent.get(titleId)!;
    return up === titleId ? titleId : root(up);
  };
  casts.forEach((a, index) => {
    for (const b of casts.slice(index + 1)) {
      if ([...a.cast].filter((id) => b.cast.has(id)).length >= params.people_franchise_shared_cast) parent.set(root(b.titleId), root(a.titleId));
    }
  });
  return new Map(casts.map(({ titleId }) => [titleId, root(titleId)]));
}

/**
 * The people who recur in what a viewer likes, strongest first: the liked titles they are in, less the disliked
 * ones, a franchise counting once. `affinity` is the sum of SPEC §5.3, not yet scaled.
 */
export function learnedPeople(profile: Profile, credits: readonly Credit[]) {
  const byTitle = Map.groupBy(credits, (credit) => credit.titleId);
  const entries = [
    ...profile.exemplars.map((entry) => ({ ...entry, sign: 1 })),
    ...profile.antiExemplars.map((entry) => ({ ...entry, sign: -1 })),
  ];
  const franchiseOf = franchises(new Map(entries.map(({ titleId }) => [titleId, byTitle.get(titleId) ?? []])));

  const found = new Map<number, { titleIds: string[]; liked: Map<string, number>; disliked: Map<string, number> }>();
  for (const { titleId, weight, sign } of entries) {
    const franchise = franchiseOf.get(titleId)!;
    for (const part of partsOf(byTitle.get(titleId) ?? [])) {
      let person = found.get(part.personId);
      if (!person) found.set(part.personId, (person = { titleIds: [], liked: new Map(), disliked: new Map() }));
      const side = sign > 0 ? person.liked : person.disliked;
      side.set(franchise, Math.max(side.get(franchise) ?? 0, weight * part.weight));
      if (sign > 0) person.titleIds.push(titleId);
    }
  }

  const sum = (side: ReadonlyMap<string, number>) => [...side.values()].reduce((total, value) => total + value, 0);
  return [...found]
    .filter(([, { liked }]) => liked.size >= params.people_min_titles)
    .map(([personId, { titleIds, liked, disliked }]) => ({ personId, titleIds, affinity: sum(liked) - sum(disliked) }))
    .filter((person) => person.affinity > 0)
    .sort((a, b) => b.affinity - a.affinity || a.personId - b.personId);
}

/** One viewer's affinity for each person they have one for, from 0 to 1. `favourites` are that viewer's own. */
export function peopleAffinity(profile: Profile, credits: readonly Credit[], favourites: readonly Favourite[]) {
  const affinity = new Map<number, number>(
    learnedPeople(profile, credits).map((person) => [
      person.personId,
      Math.min(1, person.affinity / params.people_full_affinity) * params.learned_affinity_scale,
    ]),
  );
  for (const { personId } of favourites) {
    affinity.set(personId, Math.max(params.named_person_affinity, affinity.get(personId) ?? 0));
  }
  return affinity;
}

/**
 * The `people` component of one candidate, from 0 to 1 (SPEC §6.4): its strongest person, plus a share of each
 * further one. `person` is the strongest, with the role they have in the candidate.
 */
export function peopleComponent(credits: readonly Credit[], affinity: ReadonlyMap<number, number>) {
  const [person, ...others] = partsOf(credits)
    .map(({ personId, role, weight }) => ({ personId, role, value: (affinity.get(personId) ?? 0) * weight }))
    .filter(({ value }) => value > 0)
    .sort((a, b) => b.value - a.value || a.personId - b.personId);
  if (!person) return { value: 0, person: undefined };
  const further = others.reduce((total, other) => total + other.value, 0);
  return {
    value: Math.min(1, person.value + params.people_further_share * further),
    person: { personId: person.personId, role: person.role },
  };
}

/** `peopleComponent` for each title one of the viewer's people is in, by title id. */
export function viewerPeople(affinity: ReadonlyMap<number, number>, credits: readonly Credit[]) {
  const found = new Map<string, ReturnType<typeof peopleComponent>>();
  for (const [titleId, rows] of Map.groupBy(credits, (credit) => credit.titleId)) {
    const component = peopleComponent(rows, affinity);
    if (component.person) found.set(titleId, component);
  }
  return found;
}

export type ViewerPeople = ReturnType<typeof viewerPeople>;

/**
 * The person a reason names (SPEC §6.9): the strongest one, when `people` lifts the title more than any other
 * component. `lifts` holds each component's weighted part of the score.
 */
export function leadingPerson<Person>(lifts: { people: number } & Record<string, number>, person: Person | undefined) {
  const { people, ...others } = lifts;
  return Object.values(others).every((other) => people > other) ? person : undefined;
}
