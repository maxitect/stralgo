import { photoUrl, posterUrl } from '../addon/catalog.js';
import { usernames } from '../db/accounts.js';
import { readTitleCards, readViewerOpinions } from '../db/opinions.js';
import { isKnownPerson, readComedians, readKnownTitles, readMostSeenPeople, readNames, readPeopleFacts, readPortraits } from '../db/people.js';
import {
  countTastes,
  readAskedEntities,
  readEntityNames,
  readListedTitles,
  readSubjectTitles,
  readTitleSizes,
  readTypical,
  readViewerConceptTastes,
  readViewerPersonTastes,
  hasOwnTaste,
} from '../db/tastes.js';
import { conceptNames, concepts, entityKey, parseEntityKey } from '../engine/concepts.js';
import { tastesAskedAgain } from '../db/schema/index.js';
import { searchCategories, searchEntities, searchPeople } from '../db/title-search.js';
import { params } from '../engine/params.js';
import { placed } from '../engine/placed.js';
import { askedChannels, askedStudios } from '../engine/studios.js';
import { knownByFace, orderConcepts, orderPeople } from '../engine/tastes.js';
import { universes } from '../engine/universes.js';
import { loadLearnedPeople } from '../jobs/learned-people.js';
import type { tasteLists } from './schema/tastes.js';
import { tastesToLookAt } from './look-again.js';
import { conceptsToAnswer } from './taste-changes.js';
import { readOffer } from './taste-offers.js';
import { cardIdOf } from './still-never.js';
import type { HouseholdDb } from '../db/index.js';

// The page holds these ready, and asks for more while it still has some
const batch = 24;
// The page shows three where a second row does not fit
const POSTERS = 6;
const RESULTS = 20;

const KINDS = { studio: 'Studio', channel: 'Channel', keyword: 'Theme' } as const;
/** What a set of titles is, where it is no concept. */
type Kind = (typeof KINDS)[keyof typeof KINDS] | 'Universe' | undefined;

const counted = (count: number, noun: string, plural = `${noun}s`) => `${count} ${count === 1 ? noun : plural}`;

async function personCards(personIds: number[]) {
  const names = await readNames(personIds);
  const known = await readKnownTitles(personIds);
  const facts = await readPeopleFacts(personIds);
  const faces = new Map(
    (await readPortraits(personIds)).filter(knownByFace).map((one) => [one.personId, photoUrl(one.profilePath!)]),
  );
  return personIds.map((personId) => {
    const titles = known.get(personId) ?? [];
    return {
      id: `p${personId}`,
      name: names.get(personId)!,
      meta: counted(titles.length, 'title'),
      titles: titles.slice(0, POSTERS).map((title) => title.name),
      posters: titles.slice(0, POSTERS).map((title) => posterUrl(title.titleId)),
      photo: faces.get(personId),
      ...facts.get(personId),
    };
  });
}

/** The viewer's answers that say something of a title: every one but a skip. */
const ratedBy = async (db: HouseholdDb, viewerId: number) =>
  new Set((await readViewerOpinions(db, viewerId)).flatMap(({ titleId, opinion }) => (opinion === 'skip' ? [] : [titleId])));

/**
 * The posters of a card (SPEC §8.3). A concept shows the most typical of its best known titles. A universe, studio or
 * channel shows its best known, a studio's shared among the companies that made each, so that a co-production does not
 * speak for it. Two titles of one name, a film and its remake, are not both shown.
 */
export async function examples(titleIds: string[], sizes: Awaited<ReturnType<typeof readTitleSizes>>, kind: Kind) {
  const known = (titleId: string) => {
    const { votes, companies } = sizes.get(titleId)!;
    return kind === 'Studio' ? votes / Math.max(companies, 1) : votes;
  };
  const best = [...titleIds].sort((a, b) => known(b) - known(a) || a.localeCompare(b));
  const typical = kind ? [] : await readTypical(titleIds, best.slice(0, params.taste_example_pool), params.taste_example_pool);
  const byName = new Map<string, string>();
  for (const titleId of [...typical, ...best]) {
    const name = sizes.get(titleId)!.name.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
    if (!byName.has(name)) byName.set(name, titleId);
    if (byName.size === POSTERS) break;
  }
  return [...byName.values()];
}

/** The card of a set of titles: how many of each type are known, and examples of them. */
async function setCard(
  key: string,
  name: string,
  kind: Kind,
  titleIds: ReadonlySet<string>,
  sizes: Awaited<ReturnType<typeof readTitleSizes>>,
  rated: ReadonlySet<string>,
) {
  const titles = [...titleIds];
  const films = titles.filter((titleId) => sizes.get(titleId)!.type === 'movie').length;
  const series = titles.length - films;
  const mine = titles.filter((titleId) => rated.has(titleId)).length;
  return {
    id: `c:${key}`,
    name,
    meta: [
      kind,
      // A concept says both counts, a universe, studio or channel only those it has
      films || !kind ? counted(films, 'film') : '',
      series || !kind ? counted(series, 'series', 'series') : '',
      mine ? `you rated ${mine}` : '',
    ]
      .filter(Boolean)
      .join(' · '),
    titles: [],
    posters: (await examples(titles, sizes, kind)).map(posterUrl),
    ...(!kind || kind === 'Universe' ? { correctable: true } : {}),
  };
}

const universeSlugs = new Set(universes.map(({ slug }) => slug));

/** What the key names, where it is no concept. */
export function kindOf(key: string): Kind {
  const entity = parseEntityKey(key);
  return entity ? KINDS[entity.kind] : universeSlugs.has(key) ? 'Universe' : undefined;
}

/** The cards of the keys, in their order, of those with a name. */
export async function setCards(db: HouseholdDb, viewerId: number, keys: string[]) {
  const byKey = await readSubjectTitles(db, new Set(keys));
  const sizes = await readTitleSizes();
  const rated = await ratedBy(db, viewerId);
  const entities = keys.flatMap((key) => parseEntityKey(key) ?? []);
  const names = new Map(conceptNames);
  for (const kind of ['studio', 'channel', 'keyword'] as const) {
    const ids = entities.flatMap((one) => (one.kind === kind ? [one.id] : []));
    for (const [id, name] of await readEntityNames(kind, ids)) names.set(entityKey(kind, id), name);
  }
  return Promise.all(
    keys.flatMap((key) => {
      const name = names.get(key);
      if (!name) return [];
      return [setCard(key, name, kindOf(key), byKey.get(key) ?? new Set(), sizes, rated)];
    }),
  );
}

const placedSlugs = new Set(placed.map(({ slug }) => slug));

/**
 * The concepts of the catalogue not yet taken: those in the place of one the viewer had answered, then those they rated
 * most of.
 */
async function conceptQuestions(db: HouseholdDb, viewerId: number, taken: ReadonlySet<string>) {
  const open = orderConcepts(await readListedTitles(db, [...concepts, ...placed]), await ratedBy(db, viewerId))
    .filter(({ slug, size }) => !placedSlugs.has(slug) || size >= params.taste_placed_min_titles)
    .map(({ slug }) => slug)
    .filter((slug) => !taken.has(slug));
  const first = new Set(await conceptsToAnswer(db, viewerId));
  return [...open.filter((slug) => first.has(slug)), ...open.filter((slug) => !first.has(slug))].slice(0, batch);
}

/**
 * The universes, and the studios and channels that people know by name (`engine/studios.ts`), with enough titles in
 * the catalogue to be worth asking about, a turn each. Each kind is
 * in the order of the concepts: those the viewer rated most of, then the largest.
 */
async function studioQuestions(db: HouseholdDb, viewerId: number, taken: ReadonlySet<string>) {
  const rated = await ratedBy(db, viewerId);
  const ofUniverses = orderConcepts(await readListedTitles(db, universes), rated)
    .filter(({ slug, size }) => size >= params.taste_universe_min_titles && !taken.has(slug))
    .map(({ slug }) => slug);
  const entities = async (kind: 'studio' | 'channel', known: readonly number[], min: number) => {
    const among = known.filter((id) => !taken.has(entityKey(kind, id)));
    const found = await readAskedEntities(kind, { among, min, rated: [...rated], limit: batch });
    return found.map(({ id }) => entityKey(kind, id));
  };
  const queues = [
    ofUniverses,
    await entities('studio', askedStudios, params.taste_studio_min_titles),
    await entities('channel', askedChannels, params.taste_channel_min_titles),
  ];
  const turns = Math.max(...queues.map((queue) => queue.length));
  return Array.from({ length: turns }, (_, turn) => queues.flatMap((queue) => queue[turn] ?? []))
    .flat()
    .slice(0, batch);
}

/** A skip given for the viewer says nothing of them, so they are still asked. */
const counts = (forThem: boolean) => ({ answer, givenBy }: { answer: string; givenBy: string | null }) =>
  forThem || answer !== 'skip' || !givenBy;

async function people(db: HouseholdDb, viewerId: number, held: ReadonlySet<string>, today: Date, forThem: boolean) {
  const taken = new Set([
    ...(await readViewerPersonTastes(db, viewerId)).filter(counts(forThem)).map((one) => one.personId),
    ...[...held].flatMap((id) => (/^p\d{1,9}$/.test(id) ? [Number(id.slice(1))] : [])),
  ]);
  const learned = (await loadLearnedPeople(db, today))
    .find(({ viewer }) => viewer.id === viewerId)!
    .people.flatMap(({ personId }) => (taken.has(personId) ? [] : [personId]));
  const excluded = [...taken];
  const ids = orderPeople(learned, await readMostSeenPeople(excluded, batch), await readComedians(excluded, batch));
  return personCards(ids.slice(0, batch));
}

/** The cards of ids of any kind, in their order. */
async function cardsOf(db: HouseholdDb, viewerId: number, ids: string[]) {
  const people = ids.flatMap((id) => (id.startsWith('p') ? [Number(id.slice(1))] : []));
  const sets = ids.flatMap((id) => (id.startsWith('c:') ? [id.slice(2)] : []));
  const found = new Map(
    [...(await personCards(people)), ...(sets.length ? await setCards(db, viewerId, sets) : [])].map((card) => [card.id, card]),
  );
  return ids.flatMap((id) => found.get(id) ?? []);
}

/** What the viewer answered before the present levels, each with that answer, and how many more wait. */
async function askedAgain(db: HouseholdDb, viewer: { id: number; slug: string }, held: ReadonlySet<string>, forThem: boolean) {
  let waiting = (await tastesToLookAt(db, viewer)).filter(({ id }) => !held.has(id));
  // What they said themselves is theirs to look at again
  if (forThem) {
    const theirs = await Promise.all(
      waiting.map(({ id }) =>
        hasOwnTaste(db, { viewerId: viewer.id, ...(id.startsWith('p') ? { personId: Number(id.slice(1)) } : { concept: id.slice(2) }) }),
      ),
    );
    waiting = waiting.filter((_, i) => !theirs[i]);
  }
  const next = new Map(waiting.slice(0, batch).map(({ id, answer }) => [id, answer]));
  const cards = await cardsOf(db, viewer.id, [...next.keys()]);
  return {
    questions: cards.map((card) => ({ ...card, earlier: tastesAskedAgain.find((one) => one === next.get(card.id)) })),
    left: waiting.length - next.size,
  };
}

/** The card of what the viewer keeps turning down or may think again about, for one page, if there is any to show (SPEC §8.3). */
export async function offerCard(db: HouseholdDb, viewerId: number, page: 'rate' | 'tastes', today: string, now: Date, options: Parameters<typeof readOffer>[5]) {
  const offer = await readOffer(db, viewerId, page, today, now, options);
  if (!offer) return undefined;
  if (offer.kind === 'doubted') {
    const { liked, seen, wanted } = offer;
    const [card] = await cardsOf(db, viewerId, [cardIdOf(offer.key)]);
    const shown = offer.titleIds.slice(0, POSTERS);
    const known = await readTitleCards(db, shown);
    return card && { ...card, photo: undefined, titles: shown.map((id) => known.get(id)!.name), posters: shown.map(posterUrl), doubt: { liked, seen, wanted } };
  }
  const { key, refused, asked, titleIds } = offer;
  const [card] = await setCards(db, viewerId, [key]);
  return card && { ...card, offer: { refused, asked, keepsOut: titleIds.length } };
}

/** The tab of _Tastes_ that asks about what the card is of. */
function tabOf(id: string): (typeof tasteLists)[number] {
  if (id.startsWith('p')) return 'people';
  const key = id.slice(2);
  const kind = parseEntityKey(key)?.kind;
  return universeSlugs.has(key) || kind === 'studio' || kind === 'channel' ? 'studios' : 'concepts';
}

/** The next cards for one tab of one viewer, and how many answers they have given. `offeredOn`: the day of an offer. */
export async function tasteQuestions(
  db: HouseholdDb,
  viewer: { id: number; slug: string },
  list: (typeof tasteLists)[number],
  held: string[],
  today: Date,
  offeredOn: string,
  forThem = false,
) {
  const { id: viewerId } = viewer;
  const holding = new Set(held);
  if (list === 'again') return { answered: await countTastes(db, viewerId), ...(await askedAgain(db, viewer, holding, forThem)) };
  // The first card of its tab, so only a page that holds none yet is given it
  const found = held.length ? undefined : await offerCard(db, viewerId, 'tastes', offeredOn, today, { forThem, refused: list !== 'people' });
  const offer = found && tabOf(found.id) === list ? found : undefined;
  const first = offer ? [offer] : [];
  let questions;
  if (list === 'people') {
    questions = [...first, ...(await people(db, viewerId, holding, today, forThem))];
  } else {
    const taken = new Set([
      ...(await readViewerConceptTastes(db, viewerId)).filter(counts(forThem)).map((one) => one.concept),
      ...held.map((id) => id.slice(2)),
    ]);
    if (offer) taken.add(offer.id.slice(2));
    const keys = list === 'concepts' ? await conceptQuestions(db, viewerId, taken) : await studioQuestions(db, viewerId, taken);
    questions = [...first, ...(await setCards(db, viewerId, keys))];
  }
  return { answered: await countTastes(db, viewerId), questions };
}

/** Every answer of one viewer, the latest first. A concept or universe that has left its list is not shown. */
export async function tasteAnswers(db: HouseholdDb, viewerId: number) {
  const ofPeople = await readViewerPersonTastes(db, viewerId);
  const ofConcepts = await readViewerConceptTastes(db, viewerId);
  const answers = [
    ...ofPeople.map((one) => ({ id: `p${one.personId}`, ...one })),
    ...ofConcepts.map((one) => ({ id: `c:${one.concept}`, ...one })),
  ];
  const cards = new Map((await cardsOf(db, viewerId, answers.map(({ id }) => id))).map((card) => [card.id, card]));
  const names = await usernames(db);
  const saidAt = ({ answeredAt, confirmedAt }: (typeof answers)[number]) => (confirmedAt ?? answeredAt).getTime();
  return answers
    .sort((a, b) => saidAt(b) - saidAt(a))
    .flatMap(({ id, answer, givenBy }) => {
      const card = cards.get(id);
      return card ? [{ ...card, answer, givenBy: names.get(givenBy!) }] : [];
    });
}

/** The concepts whose name holds `query` or nearly, or the universes, studios and channels. */
async function searchSets(viewerId: number, query: string, list: 'concepts' | 'studios') {
  const found = await searchCategories(query);
  if (list === 'concepts') return found.filter((slug) => !universeSlugs.has(slug));
  const entities = await Promise.all(
    (['studio', 'channel'] as const).map(async (kind) =>
      (await searchEntities(kind, query, RESULTS)).map((id) => entityKey(kind, id)),
    ),
  );
  return [...found.filter((slug) => universeSlugs.has(slug)), ...entities.flat()];
}

/** What a tab holds under a name like `query`, each with the viewer's own answer where they gave one. */
export async function tasteSearch(db: HouseholdDb, viewerId: number, query: string, list: (typeof tasteLists)[number]) {
  if (!query) return [];
  if (list === 'again') return [];
  if (list !== 'people') {
    const keys = (await searchSets(viewerId, query, list)).slice(0, RESULTS);
    if (!keys.length) return [];
    const answered = new Map((await readViewerConceptTastes(db, viewerId)).map((one) => [`c:${one.concept}`, one]));
    const names = await usernames(db);
    return (await setCards(db, viewerId, keys)).map((card) => ({
      ...card,
      answer: answered.get(card.id)?.answer,
      givenBy: names.get(answered.get(card.id)?.givenBy ?? ''),
    }));
  }
  const found = await searchPeople(query, RESULTS);
  const answers = new Map((await readViewerPersonTastes(db, viewerId)).map((one) => [one.personId, one]));
  const names = await usernames(db);
  const cards = await personCards(found.map((person) => person.personId));
  return cards.map((card, i) => {
    const one = answers.get(found[i]!.personId);
    return { ...card, answer: one?.answer, givenBy: names.get(one?.givenBy ?? '') };
  });
}

/** What a tab holds of one person, category, studio or channel, with the viewer's own answer. */
export async function tasteCard(db: HouseholdDb, viewerId: number, id: string) {
  if (id.startsWith('p') && !(await isKnownPerson(Number(id.slice(1))))) return undefined;
  const [card] = await cardsOf(db, viewerId, [id]);
  if (!card) return undefined;
  const answered = id.startsWith('p')
    ? (await readViewerPersonTastes(db, viewerId)).find((one) => `p${one.personId}` === id)
    : (await readViewerConceptTastes(db, viewerId)).find((one) => `c:${one.concept}` === id);
  const names = await usernames(db);
  return { ...card, answer: answered?.answer, givenBy: names.get(answered?.givenBy ?? '') };
}
