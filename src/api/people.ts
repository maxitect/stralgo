import { Hono } from 'hono';
import type { z } from 'zod';
import { type AccessEnv, answerableBy } from '../auth/access.js';
import { readNames, readPeopleFacts, readTitleNames } from '../db/people.js';
import { loadLearnedPeople } from '../jobs/learned-people.js';
import type { peopleSchema } from './schema/people.js';
import type { HouseholdDb } from '../db/index.js';

const STRONGEST = 15;
const EVIDENCE_TITLES = 4;

/** Each viewer's strongest learned people (SPEC §8.3). */
async function learnedPeople(db: HouseholdDb, today: Date) {
  const learned = (await loadLearnedPeople(db, today)).map(({ viewer, people }) => ({
    viewer,
    people: people.slice(0, STRONGEST),
  }));
  const personIds = learned.flatMap(({ people }) => people.map((person) => person.personId));
  const names = await readNames(personIds);
  const facts = await readPeopleFacts(personIds);
  const titleNames = await readTitleNames(
    learned.flatMap(({ people }) => people.flatMap((person) => person.titleIds.slice(0, EVIDENCE_TITLES))),
  );
  return learned.map(({ viewer, people }) => ({
    viewer: { slug: viewer.slug, name: viewer.name },
    people: people.map(({ personId, titleIds }) => ({
      name: names.get(personId)!,
      ...facts.get(personId),
      count: titleIds.length,
      titles: titleIds.slice(0, EVIDENCE_TITLES).map((titleId) => titleNames.get(titleId)!),
    })),
  }));
}

/** The People page's data, under `/api/people`. */
export const peopleApi = () =>
  new Hono<AccessEnv>().get('/', async (c) =>
    c.json({
      viewers: (await answerableBy(c.var.db, c.var.principal)).map(({ slug, name }) => ({ slug, name })),
      learned: await learnedPeople(c.var.db, new Date()),
    } satisfies z.infer<typeof peopleSchema>),
  );
