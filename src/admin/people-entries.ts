import { activeViewers } from '../db/labels.js';
import { readFavourites, readKnownTitles, readNames, readTitleNames, searchPeople } from '../db/people.js';
import { loadLearnedPeople } from '../jobs/learned-people.js';

export const RESULTS = 20;
const STRONGEST = 15;
const KNOWN_TITLES = 2;
const EVIDENCE_TITLES = 4;

/** What the People page shows: what the search found, and each viewer's favourites and strongest learned people. */
export async function peopleEntries(query: string, today: Date) {
  const found = query ? await searchPeople(query, RESULTS) : [];
  const known = await readKnownTitles(
    found.map((person) => person.personId),
    KNOWN_TITLES,
  );
  const favourites = await readFavourites();
  const learned = (await loadLearnedPeople(today)).map(({ viewer, people }) => ({
    viewer,
    people: people.slice(0, STRONGEST),
  }));
  const names = await readNames(learned.flatMap(({ people }) => people.map((person) => person.personId)));
  const titleNames = await readTitleNames(
    learned.flatMap(({ people }) => people.flatMap((person) => person.titleIds.slice(0, EVIDENCE_TITLES))),
  );

  return {
    query,
    viewers: await activeViewers(),
    found: found.map((person) => ({ ...person, known: known.get(person.personId) ?? [] })),
    favourites,
    learned: learned.map(({ viewer, people }) => ({
      viewer,
      people: people.map(({ personId, titleIds }) => ({
        name: names.get(personId)!,
        count: titleIds.length,
        titles: titleIds.slice(0, EVIDENCE_TITLES).map((titleId) => titleNames.get(titleId)!),
      })),
    })),
  };
}
