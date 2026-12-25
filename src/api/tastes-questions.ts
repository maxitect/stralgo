import { posterUrl } from '../addon/catalog.js';
import { readViewerOpinions } from '../db/opinions.js';
import { readComedians, readKnownTitles, readMostSeenPeople, readNames, searchPeople } from '../db/people.js';
import {
  countTastes,
  readConceptTags,
  readTitleSizes,
  readViewerConceptTastes,
  readViewerPersonTastes,
} from '../db/tastes.js';
import { conceptNames, concepts } from '../engine/concepts.js';
import { conceptTitles, orderConcepts, orderPeople } from '../engine/tastes.js';
import { loadLearnedPeople } from '../jobs/learned-people.js';
import type { tasteLists } from './schema/tastes.js';

// The page holds these ready, and asks for more while it still has some
const batch = 24;
const POSTERS = 3;
const RESULTS = 20;

const counted = (count: number, noun: string, plural = `${noun}s`) => `${count} ${count === 1 ? noun : plural}`;

async function personCards(personIds: number[]) {
  const names = await readNames(personIds);
  const known = await readKnownTitles(personIds);
  return personIds.map((personId) => {
    const titles = known.get(personId) ?? [];
    return {
      id: `p${personId}`,
      name: names.get(personId)!,
      meta: counted(titles.length, 'title'),
      titles: titles.slice(0, POSTERS).map((title) => title.name),
      posters: titles.slice(0, POSTERS).map((title) => posterUrl(title.titleId)),
    };
  });
}

/** Every concept of the catalogue, with its card. */
async function conceptCards(viewerId: number) {
  const byConcept = conceptTitles(concepts, await readConceptTags(concepts));
  const sizes = await readTitleSizes();
  const rated = new Set(
    (await readViewerOpinions(viewerId)).flatMap(({ titleId, opinion }) => (opinion === 'skip' ? [] : [titleId])),
  );
  return orderConcepts(byConcept, rated).map(({ slug, rated: mine }) => {
    const titles = [...byConcept.get(slug)!];
    const films = titles.filter((titleId) => sizes.get(titleId)!.type === 'movie').length;
    return {
      id: `c:${slug}`,
      name: conceptNames.get(slug)!,
      meta: [
        counted(films, 'film'),
        counted(titles.length - films, 'series', 'series'),
        mine ? `you rated ${mine}` : '',
      ]
        .filter(Boolean)
        .join(' · '),
      titles: [],
      posters: titles
        .sort((a, b) => sizes.get(b)!.votes - sizes.get(a)!.votes || a.localeCompare(b))
        .slice(0, POSTERS)
        .map(posterUrl),
    };
  });
}

async function people(viewerId: number, held: ReadonlySet<string>, today: Date) {
  const taken = new Set([
    ...(await readViewerPersonTastes(viewerId)).map((one) => one.personId),
    ...[...held].flatMap((id) => (/^p\d{1,9}$/.test(id) ? [Number(id.slice(1))] : [])),
  ]);
  const learned = (await loadLearnedPeople(today))
    .find(({ viewer }) => viewer.id === viewerId)!
    .people.flatMap(({ personId }) => (taken.has(personId) ? [] : [personId]));
  const excluded = [...taken];
  const ids = orderPeople(learned, await readMostSeenPeople(excluded, batch), await readComedians(excluded, batch));
  return personCards(ids.slice(0, batch));
}

/** The next cards for one tab of one viewer, and how many answers they have given. */
export async function tasteQuestions(viewerId: number, list: (typeof tasteLists)[number], held: string[], today: Date) {
  const holding = new Set(held);
  let questions;
  if (list === 'people') {
    questions = await people(viewerId, holding, today);
  } else {
    const answered = new Set((await readViewerConceptTastes(viewerId)).map((one) => `c:${one.concept}`));
    questions = (await conceptCards(viewerId)).filter(({ id }) => !answered.has(id) && !holding.has(id)).slice(0, batch);
  }
  return { answered: await countTastes(viewerId), questions };
}

/** Every answer of one viewer, the latest first. A concept that has left the list is not shown. */
export async function tasteAnswers(viewerId: number) {
  const ofPeople = await readViewerPersonTastes(viewerId);
  const ofConcepts = await readViewerConceptTastes(viewerId);
  const cards = new Map(
    [
      ...(await personCards(ofPeople.map((one) => one.personId))),
      ...(ofConcepts.length ? await conceptCards(viewerId) : []),
    ].map((card) => [card.id, card]),
  );
  return [
    ...ofPeople.map((one) => ({ id: `p${one.personId}`, ...one })),
    ...ofConcepts.map((one) => ({ id: `c:${one.concept}`, ...one })),
  ]
    .sort((a, b) => b.answeredAt.getTime() - a.answeredAt.getTime())
    .flatMap(({ id, answer }) => {
      const card = cards.get(id);
      return card ? [{ ...card, answer }] : [];
    });
}

/** The people whose name holds `query`, each with the viewer's own answer where they gave one. */
export async function tasteSearch(viewerId: number, query: string) {
  if (!query) return [];
  const found = await searchPeople(query, RESULTS);
  const answers = new Map((await readViewerPersonTastes(viewerId)).map((one) => [one.personId, one.answer]));
  const cards = await personCards(found.map((person) => person.personId));
  return cards.map((card, i) => ({ ...card, answer: answers.get(found[i]!.personId) }));
}
