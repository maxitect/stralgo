import { Hono } from 'hono';
import type { z } from 'zod';
import { posterUrl } from '../addon/catalog.js';
import type { AccessEnv } from '../auth/access.js';
import { listAccounts } from '../db/accounts.js';
import { activeViewers } from '../db/labels.js';
import { readOpinions, readTitleCards } from '../db/opinions.js';
import { readCredits, readNames } from '../db/people.js';
import { readListedTitles } from '../db/tastes.js';
import { readVotes } from '../db/title-facts.js';
import { conceptNames, concepts } from '../engine/concepts.js';
import { PAIR_GROUPS, sortPairs, standOut } from '../engine/in-common.js';
import { franchises, partsOf } from '../engine/people.js';
import { isWider, placed } from '../engine/placed.js';
import { inCommonQuerySchema, type inCommonSchema } from './schema/in-common.js';
import type { HouseholdDb } from '../db/index.js';

type Viewer = Awaited<ReturnType<typeof activeViewers>>[number];

/** The titles of each person in them, and each title's franchise. */
async function peopleOf(titleIds: string[]) {
  const byTitle = Map.groupBy(await readCredits(titleIds), ({ titleId }) => titleId);
  const people = new Map<number, Set<string>>();
  for (const [titleId, credits] of byTitle) {
    for (const { personId } of partsOf(credits)) {
      const titles = people.get(personId) ?? new Set();
      people.set(personId, titles.add(titleId));
    }
  }
  const franchise = franchises(byTitle);
  return { people, franchiseOf: (titleId: string) => franchise.get(titleId) ?? titleId };
}

// British comedies are comedies: one of the two says enough
const akin = (one: string, other: string) => isWider(one, other) || isWider(other, one);

/** Two viewers' answers beside each other (SPEC §8.3). */
async function compare(db: HouseholdDb, [first, second]: [Viewer, Viewer]) {
  const active = new Set([first.id, second.id]);
  const answers = (await readOpinions(db)).filter(({ viewerId }) => active.has(viewerId));
  const rated = [...new Set(answers.flatMap(({ titleId, opinion }) => (opinion === 'skip' ? [] : [titleId])))];
  const groups = sortPairs(answers, first.id, second.id, await readVotes(rated));
  const shown = PAIR_GROUPS.filter((key) => key !== 'rest');
  const names = await readTitleCards(db, shown.flatMap((key) => groups[key].map(({ titleId }) => titleId)));
  const categories = await readListedTitles(db, [...concepts, ...placed]);
  const { people, franchiseOf } = await peopleOf(rated);
  const found = shown.map((key) => {
    const ids = groups[key].map(({ titleId }) => titleId);
    return { key, ids, genres: standOut(ids, rated, categories, { akin }), people: standOut(ids, rated, people, { countedAs: franchiseOf }) };
  });
  const accountOf = new Map((await listAccounts(db)).map(({ id, viewerId }) => [viewerId, id]));
  const both = new Set(PAIR_GROUPS.flatMap((key) => groups[key].map(({ titleId }) => titleId)));
  /** How many of the answers compared the other gave for the viewer. */
  const givenFor = (viewer: Viewer, other: Viewer) => {
    const giver = accountOf.get(other.id);
    return answers.filter((one) => giver && one.viewerId === viewer.id && one.givenBy === giver && both.has(one.titleId)).length;
  };
  const personNames = await readNames(found.flatMap((group) => group.people));
  return {
    answered: both.size,
    given: [givenFor(first, second), givenFor(second, first)] as [number, number],
    groups: found.map(({ key, ids, genres, people }) => ({
      key,
      titles: ids.map((id) => ({ id, name: names.get(id)!.name, poster: posterUrl(id) })),
      genres: genres.map((slug) => conceptNames.get(slug)!),
      people: people.map((id) => personNames.get(id)!),
    })),
  };
}

/** The In common page's data, under `/api/in-common`: any two viewers, the caller's own first where none are named. */
export const inCommonApi = () =>
  new Hono<AccessEnv>().get('/', async (c) => {
    const query = inCommonQuerySchema.parse(c.req.query());
    const viewers = await activeViewers(c.var.db);
    if (viewers.length < 2) return c.body(null, 404);
    const own = viewers.find(({ id }) => id === c.var.principal.viewerId) ?? viewers[0]!;
    const first = query.first === undefined ? own : viewers.find(({ slug }) => slug === query.first);
    const second = query.second === undefined ? viewers.find((one) => one !== first) : viewers.find(({ slug }) => slug === query.second);
    if (!first || !second || first === second) return c.body(null, 400);
    const summary = ({ slug, name }: Viewer) => ({ slug, name });
    return c.json({
      viewers: viewers.map(summary),
      pair: [summary(first), summary(second)],
      ...(await compare(c.var.db, [first, second])),
    } satisfies z.infer<typeof inCommonSchema>);
  });
