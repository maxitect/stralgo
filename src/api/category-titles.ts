import type { z } from 'zod';
import { posterUrl } from '../addon/catalog.js';
import type { Principal } from '../auth/access.js';
import { deleteCorrection, readCorrections, writeCorrection } from '../db/categories.js';
import { readTitleCards } from '../db/opinions.js';
import type { taste } from '../db/schema/index.js';
import { readListedTitles, readRetiredTastes, readTitleSizes } from '../db/tastes.js';
import { searchTitles } from '../db/title-search.js';
import { conceptNames, listed, retired } from '../engine/concepts.js';
import { examples, kindOf } from './tastes-questions.js';
import type { categoryTitlesSchema, correctionSchema, tasteChangesSchema } from './schema/tastes.js';

// What the sheet lists before a search. The rest of a large category is found by name
const SHOWN = 60;
const FOUND = 20;

type Title = z.infer<typeof categoryTitlesSchema>[number];
type Correction = Awaited<ReturnType<typeof readCorrections>>[number];

/** A member changes what is their own. The admin may change any (SPEC §8.3). */
const isFixed = (correction: Correction | undefined, principal: Principal) =>
  correction !== undefined && !principal.isAdmin && correction.userId !== principal.userId;

const subjectOf = (category: string) => listed.find(({ slug }) => slug === category)!;

/** The titles of a concept or universe, or with a `query` those of the catalogue it finds. */
export async function categoryTitlesFor(category: string, query: string, principal: Principal): Promise<Title[]> {
  const subject = subjectOf(category);
  const members = (await readListedTitles([subject])).get(category)!;
  const corrections = new Map((await readCorrections([category])).map((one) => [one.titleId, one]));
  let ids: string[];
  if (query) ids = await searchTitles(query, FOUND);
  else {
    const sizes = await readTitleSizes();
    const best = [...members].sort((a, b) => sizes.get(b)!.votes - sizes.get(a)!.votes || a.localeCompare(b));
    // Those on the card come first: they are why the sheet was opened. Then what people put right, to be undone
    const onCard = await examples([...members], sizes, kindOf(category));
    ids = [...new Set([...onCard, ...corrections.keys(), ...best])].slice(0, SHOWN + corrections.size);
  }
  const cards = await readTitleCards(ids);
  return ids.flatMap((id) => {
    const card = cards.get(id);
    if (!card) return [];
    const correction = corrections.get(id);
    return [
      {
        id,
        name: card.name,
        about: [card.type === 'movie' ? 'Film' : 'Series', card.year].filter(Boolean).join(' · '),
        poster: posterUrl(id),
        belongs: members.has(id),
        corrected: correction !== undefined,
        fixed: isFixed(correction, principal),
      },
    ];
  });
}

/**
 * Stores that a title belongs to a concept or universe or does not, unless that is what it was sorted by, which then
 * holds again. `fixed`: someone else said so, and only the admin may change it.
 */
export async function correct(
  { category, title, belongs }: z.infer<typeof correctionSchema>,
  principal: Principal,
): Promise<'stored' | 'fixed'> {
  const earlier = (await readCorrections([category])).find(({ titleId }) => titleId === title);
  if (earlier?.belongs === belongs) return 'stored';
  if (isFixed(earlier, principal)) return 'fixed';
  const sorted = (await readListedTitles([subjectOf(category)], true)).get(category)!.has(title);
  if (sorted === belongs) await deleteCorrection({ titleId: title, category });
  else await writeCorrection({ titleId: title, category, belongs, userId: principal.userId });
  return 'stored';
}

const ANSWERS = {
  love: 'Love it',
  fine: 'Fine',
  less: 'Less of this',
  never: 'Never',
} satisfies Partial<Record<(typeof taste.enumValues)[number], string>>;
const quoted = (names: readonly string[]) => names.map((name) => `“${name}”`).join(' and ');

/** One text for each concept the viewer answered that has left the list, until they have read it. */
export async function tasteChanges(viewerId: number): Promise<z.infer<typeof tasteChangesSchema>> {
  const answers = new Map((await readRetiredTastes(viewerId)).map(({ concept, answer }) => [concept, answer]));
  return retired.flatMap(({ from, to }) => {
    const given = Object.entries(from).flatMap(([slug, name]) => {
      const answer = answers.get(slug);
      // A skip asked for nothing, so nothing is lost
      return answer && answer !== 'skip' ? [{ name, answer }] : [];
    });
    if (!given.length) return [];
    const old = Object.values(from);
    const now = to.map((slug) => conceptNames.get(slug)!);
    const said = given.map(({ name, answer }) => (old.length > 1 ? `${ANSWERS[answer]} to “${name}”` : ANSWERS[answer])).join(' and ');
    if (!now.length) return [`${quoted(old)} is no longer asked about. You said ${said}, which does nothing any more.`];
    const [first, second] = given;
    // What the migration carried over: the same answer to both halves
    const kept = second && first!.answer === second.answer && answers.has(to[0]!);
    const what =
      old.length > 1
        ? `${quoted(old)} are one now: ${quoted(now)}.`
        : now.length > 1
          ? `${quoted(old)} is two now: ${quoted(now)}.`
          : `${quoted(old)} is part of ${quoted(now)} now.`;
    if (kept) return [`${what} You said ${ANSWERS[first!.answer]} to both, and that still counts.`];
    const answered = to.every((slug) => answers.has(slug));
    return [
      `${what} You said ${said}, which no longer counts. ${answered ? `Your answer to ${quoted(now)} does.` : `Please answer ${quoted(now)}.`}`,
    ];
  });
}
