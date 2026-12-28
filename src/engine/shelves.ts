import type { conceptTastes, personTastes, titlePeople } from '../db/schema/index.js';
import { params } from './params.js';
import { isGuest } from './people.js';

type ViewerId = (typeof personTastes.$inferSelect)['viewerId'];
type Person = Pick<typeof personTastes.$inferSelect, 'viewerId' | 'personId'>;
type Concept = Pick<typeof conceptTastes.$inferSelect, 'viewerId' | 'concept'>;
type Credit = Pick<typeof titlePeople.$inferSelect, 'titleId' | 'personId' | 'role' | 'billingOrder'>;

const PREFIX = 'fav-';

/** The id of a favourite's row. It names what the favourite is of, and no viewer, so that it never changes. */
export const shelfRowId = (key: string) => `${PREFIX}${key}`;
export const isShelfRow = (rowId: string) => rowId.startsWith(PREFIX);

/** A favourite with too little to show gets no row (SPEC §2.3). */
export const isTooShort = (rowId: string, held: number) => isShelfRow(rowId) && held < params.favourite_row_min_titles;

/** What a favourite's row is made of: `viewerIds` call it an all-time favourite, `titleIds` belong to it. */
export type Shelf = { rowId: string; viewerIds: ViewerId[]; titleIds: ReadonlySet<string> };

/** A person's key among the favourites. A concept, universe, studio or channel is its own (`conceptTastes`). */
export const personKey = (personId: number) => `person-${personId}`;

/**
 * One row's matter for each all-time favourite (SPEC §2.3): a person's titles are those that have them as more than a
 * guest, as for a `never`; those of anything else are in `byConcept`.
 */
export function favouriteShelves(
  people: readonly Person[],
  concepts: readonly Concept[],
  credits: readonly Credit[],
  byConcept: ReadonlyMap<string, ReadonlySet<string>>,
): Shelf[] {
  const ofPerson = Map.groupBy(
    credits.filter((credit) => !isGuest(credit)),
    ({ personId }) => personId,
  );
  const shelf = (key: string, fans: readonly { viewerId: ViewerId }[], titleIds: ReadonlySet<string>) => ({
    rowId: shelfRowId(key),
    viewerIds: fans.map(({ viewerId }) => viewerId),
    titleIds,
  });
  return [
    ...Array.from(Map.groupBy(concepts, ({ concept }) => concept), ([slug, fans]) =>
      shelf(slug, fans, byConcept.get(slug) ?? new Set()),
    ),
    ...Array.from(Map.groupBy(people, ({ personId }) => personId), ([personId, fans]) =>
      shelf(personKey(personId), fans, new Set(ofPerson.get(personId)?.map(({ titleId }) => titleId))),
    ),
  ];
}
