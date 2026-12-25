import { activeViewers } from '../db/labels.js';
import { readNames, readTitleNames } from '../db/people.js';
import { loadLearnedPeople } from '../jobs/learned-people.js';

const STRONGEST = 15;
const EVIDENCE_TITLES = 4;

/** What the People page shows: each viewer's strongest learned people. */
export async function peopleEntries(today: Date) {
  const learned = (await loadLearnedPeople(today)).map(({ viewer, people }) => ({
    viewer,
    people: people.slice(0, STRONGEST),
  }));
  const names = await readNames(learned.flatMap(({ people }) => people.map((person) => person.personId)));
  const titleNames = await readTitleNames(
    learned.flatMap(({ people }) => people.flatMap((person) => person.titleIds.slice(0, EVIDENCE_TITLES))),
  );

  return {
    viewers: await activeViewers(),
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
