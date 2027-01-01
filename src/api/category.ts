import { Hono } from 'hono';
import type { z } from 'zod';
import { posterUrl } from '../addon/catalog.js';
import type { AccessEnv, Principal } from '../auth/access.js';
import { deleteCorrection, readCorrections, readModelWords, writeCorrection } from '../db/categories.js';
import { rebuildAfterAnswers } from '../db/job-requests.js';
import { isKnownTitle, readTitleCards } from '../db/opinions.js';
import { readKnownTitles, readNames, readPeopleFacts } from '../db/people.js';
import { readEntityNames, readListedTitles, readSubjectTitles, readTitleSizes, readWhoSays } from '../db/tastes.js';
import { search } from '../db/title-search.js';
import { conceptNames, imdbCounterparts, listed, parseEntityKey } from '../engine/concepts.js';
import { adjectiveOf, type Halves, placed, type Placed, type Spoken, type SpokenTitle } from '../engine/placed.js';
import { kindOf } from './tastes-questions.js';
import {
  categoryPageQuerySchema,
  type categoryPageSchema,
  type categoryPlaceSchema,
  categorySearchQuerySchema,
  type categorySearchSchema,
  correctionSchema,
  type titleCategoriesSchema,
} from './schema/category.js';
import type { HouseholdDb } from '../db/index.js';

const SHOWN = 60;
const FOUND = 20;

const categories = [...listed, ...placed];
type Category = (typeof categories)[number];
type Correction = Awaited<ReturnType<typeof readCorrections>>[number];
type Place = z.infer<typeof categoryPlaceSchema>;

const categoryOf = (key: string) => categories.find(({ slug }) => slug === key);

/** A member changes what is their own. The admin may change any (SPEC §8.3). */
const isFixed = (correction: Correction | undefined, principal: Principal) =>
  correction !== undefined && !principal.isAdmin && correction.userId !== principal.userId;

const namesOf = (slugs: readonly string[], joint: string) => slugs.map((slug) => conceptNames.get(slug)).join(joint);

/** Which of the two halves puts a title in a category worked out from others, or keeps it out. */
function halvesSay({ of, country }: Placed, halves: Halves): string {
  if (!halves.of.length) return `Not in ${namesOf(of, ' or ')}`;
  const wider = `In ${namesOf(halves.of, ' and ')}`;
  if (!halves.ofCountry) return `${wider}, but not known to be ${adjectiveOf(country)}`;
  return `${wider}, and ${adjectiveOf(country)}${halves.borneOut ? '' : ', but too little else bears it out'}`;
}

const languageNames = new Intl.DisplayNames(['en'], { type: 'language' });
const countryNames = new Intl.DisplayNames(['en'], { type: 'region' });
// TMDB's own codes
const languageOf = (code: string) => ({ cn: 'Cantonese', xx: 'no language' })[code] ?? languageNames.of(code)!;

/** What a title is, as far as a category that goes by the original language asks. */
function spokenSays({ madeIn }: Spoken, { type, originalLanguage, countries }: SpokenTitle): string {
  if (!originalLanguage) return 'Its original language is not known';
  const made = madeIn ? `, ${countries.includes(madeIn) ? '' : 'not '}made in ${countryNames.of(madeIn)}` : '';
  return `A ${type === 'movie' ? 'film' : 'series'} in ${languageOf(originalLanguage)}${made}`;
}

/** What puts a title in the category, in words. */
const ruleOf = ({ languages, madeIn, type }: Spoken) =>
  `${type === 'movie' ? 'Films' : 'Films and series'} whose original language is ${
    madeIn && languages.length > 1 ? `one of ${countryNames.of(madeIn)}` : languages.map(languageOf).join(' or ')
  }${madeIn ? ` and that were made in ${countryNames.of(madeIn)}` : ''}`;

/** Where each of the titles stands in each of the categories, and who says so. */
async function readPlaces(db: HouseholdDb, named: readonly Category[], titleIds: string[], principal: Principal) {
  const slugs = named.map(({ slug }) => slug);
  const who = await readWhoSays(db, named, titleIds);
  const words = await readModelWords(titleIds, slugs);
  const corrections = new Map((await readCorrections(db, slugs)).map((one) => [`${one.titleId} ${one.category}`, one]));
  return (titleId: string, one: Category): Place => {
    const key = `${titleId} ${one.slug}`;
    const { by, belongs, halves, spoken, byName } = who(titleId, one);
    const correction = corrections.get(key);
    const { reason, probability } = words.get(key) ?? {};
    const jev = probability !== undefined && `Jev gives it ${Math.round(probability * 100)}%`;
    const says = {
      person: () =>
        `${belongs ? 'Put in' : 'Taken out'} by ${!correction?.userId ? 'hand' : correction.userId === principal.userId ? 'you' : 'someone else here'}`,
      imdb: () => `IMDb lists it as ${imdbCounterparts.get(one.slug)}`,
      model: () =>
        belongs ? jev || (reason ? `The AI model says: ${reason}` : 'The AI model put it in') : jev ? `Not in it. ${jev}` : 'Not in it, says the AI model',
      rules: () => (!belongs ? 'Not in it' : byName ? 'Found by what Wikidata or Wikipedia calls it' : 'Found by its genres and keywords'),
      others: () => ('country' in one && halves ? halvesSay(one, halves) : 'languages' in one && spoken ? spokenSays(one, spoken) : ''),
    }[by]();
    return { belongs, by, says, fixed: isFixed(correction, principal) };
  };
}

/** The titles as the page lists them. `why`: what a search found each by, where that was not its name. */
async function entries(db: HouseholdDb, ids: string[], category: Category | undefined, principal: Principal, why = new Map<string, string>()) {
  const cards = await readTitleCards(db, ids);
  const place = category && (await readPlaces(db, [category], ids, principal));
  return ids.flatMap((id) => {
    const card = cards.get(id);
    if (!card) return [];
    const about = [card.type === 'movie' ? 'Film' : 'Series', card.year, why.get(id)].filter(Boolean).join(' · ');
    return [{ id, name: card.name, about, poster: posterUrl(id), place: place?.(id, category!) }];
  });
}

/** What an address names, with the ids of its titles: `p` and a person's id, or a category's, studio's or channel's key. */
async function readSubject(
  db: HouseholdDb,
  key: string,
): Promise<{ name: string; kind?: string; imdbId?: string; roles?: string; titleIds: string[] } | undefined> {
  const personId = /^p(\d{1,9})$/.exec(key)?.[1];
  if (personId) {
    const name = (await readNames([Number(personId)])).get(Number(personId));
    const known = (await readKnownTitles([Number(personId)])).get(Number(personId)) ?? [];
    if (name === undefined) return undefined;
    const facts = (await readPeopleFacts([Number(personId)])).get(Number(personId));
    return { name, ...facts, titleIds: known.map(({ titleId }) => titleId) };
  }
  const entity = parseEntityKey(key);
  const name = entity ? (await readEntityNames(entity.kind, [entity.id])).get(entity.id) : categoryOf(key)?.name;
  if (name === undefined) return undefined;
  return { name, kind: kindOf(key), titleIds: [...((await readSubjectTitles(db, new Set([key]))).get(key) ?? [])] };
}

const counted = (count: number, one: string, more: string) => (count ? [`${count} ${count === 1 ? one : more}`] : []);

/** Stores what a person said of a title, unless that is what it is sorted by. `fixed`: only the admin may change it. */
async function correct(db: HouseholdDb, { slug }: Category, { title, belongs }: z.infer<typeof correctionSchema>, principal: Principal) {
  const earlier = (await readCorrections(db, [slug])).find(({ titleId }) => titleId === title);
  if ((earlier?.belongs ?? null) === belongs) return 'stored';
  if (isFixed(earlier, principal)) return 'fixed';
  const sorted = (await readListedTitles(db, categories.filter((one) => one.slug === slug), true)).get(slug)!.has(title);
  if (belongs === null || sorted === belongs) await deleteCorrection(db, { titleId: title, category: slug });
  else await writeCorrection(db, { titleId: title, category: slug, belongs, userId: principal.userId });
  await rebuildAfterAnswers(db);
  return 'stored';
}

/** Every category that a title can be put in or taken out of, with who says where it stands. */
export async function titleCategories(db: HouseholdDb, titleId: string, principal: Principal): Promise<z.infer<typeof titleCategoriesSchema>> {
  const place = await readPlaces(db, categories, [titleId], principal);
  return categories.map((one) => ({ key: one.slug, name: one.name, place: place(titleId, one) }));
}

/** The page of one genre, concept, universe, person, studio or channel (SPEC §8.3), under `/api/category`. */
export const categoryApi = () =>
  new Hono<AccessEnv>()
    .get('/:subject', async (c) => {
      const query = categoryPageQuerySchema.safeParse(c.req.query());
      if (!query.success) return c.body(null, 400);
      const { from } = query.data;
      const key = c.req.param('subject');
      const subject = await readSubject(c.var.db, key);
      if (!subject) return c.body(null, 404);
      const category = categoryOf(key);
      const sizes = await readTitleSizes();
      const votes = (titleId: string) => sizes.get(titleId)?.votes ?? 0;
      const best = subject.titleIds.sort((a, b) => votes(b) - votes(a) || a.localeCompare(b));
      const films = best.filter((titleId) => sizes.get(titleId)?.type === 'movie').length;
      const corrections = category && !from ? await readCorrections(c.var.db, [category.slug]) : [];
      const corrected = corrections.sort((a, b) => b.correctedAt.getTime() - a.correctedAt.getTime()).map(({ titleId }) => titleId);
      return c.json({
        subject: /^p\d+$/.test(key) ? key : `c:${key}`,
        name: subject.name,
        imdbId: subject.imdbId,
        roles: subject.roles,
        about: [subject.kind, ...counted(films, 'film', 'films'), ...counted(best.length - films, 'series', 'series')].filter(Boolean).join(' · '),
        correctable: category !== undefined,
        madeOf:
          category && 'country' in category
            ? { categories: category.of.map((slug) => ({ key: slug, name: conceptNames.get(slug)! })), country: adjectiveOf(category.country) }
            : undefined,
        spoken: category && 'languages' in category ? ruleOf(category) : undefined,
        total: best.length,
        titles: await entries(c.var.db, best.slice(from, from + SHOWN), category, c.var.principal),
        corrected: await entries(c.var.db, corrected, category, c.var.principal),
      } satisfies z.infer<typeof categoryPageSchema>);
    })
    .get('/:subject/search', async (c) => {
      const query = categorySearchQuerySchema.safeParse(c.req.query());
      if (!query.success) return c.body(null, 400);
      const key = c.req.param('subject');
      const subject = await readSubject(c.var.db, key);
      if (!subject) return c.body(null, 404);
      const category = categoryOf(key);
      const members = new Set(subject.titleIds);
      const why = new Map<string, string>();
      const found: { titleId: string; close: boolean }[] = [];
      const seen = new Set<string>();
      for (const { kind, label, close, titleIds } of await search(c.var.db, query.data.q.trim())) {
        for (const titleId of titleIds) {
          if (seen.has(titleId)) continue;
          seen.add(titleId);
          found.push({ titleId, close });
          if (kind !== 'titles') why.set(titleId, label);
        }
      }
      const inIt = found.filter(({ titleId }) => members.has(titleId)).slice(0, FOUND);
      const others = category ? found.filter(({ titleId }) => !members.has(titleId)).slice(0, FOUND) : [];
      const shown = await entries(c.var.db, [...inIt, ...others].map(({ titleId }) => titleId), category, c.var.principal, why);
      return c.json({
        titles: shown.filter((one) => members.has(one.id)),
        others: shown.filter((one) => !members.has(one.id)),
        close: shown.length > 0 && [...inIt, ...others].every(({ close }) => close),
      } satisfies z.infer<typeof categorySearchSchema>);
    })
    .post('/:subject', async (c) => {
      const category = categoryOf(c.req.param('subject'));
      const parsed = correctionSchema.safeParse(await c.req.json().catch(() => null));
      if (!category || !parsed.success || !(await isKnownTitle(parsed.data.title))) return c.body(null, 400);
      const { title } = parsed.data;
      if ((await correct(c.var.db, category, parsed.data, c.var.principal)) === 'fixed') {
        return c.json({ error: 'Someone else here decided this. The admin can change it.' }, 403);
      }
      return c.json((await readPlaces(c.var.db, [category], [title], c.var.principal))(title, category) satisfies Place);
    });
