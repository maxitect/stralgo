import type { z } from 'zod';
import { posterUrl } from '../addon/catalog.js';
import type { Principal } from '../auth/access.js';
import { deleteCorrection, readCorrections, readOfImdbGenre, readProbabilities, writeCorrection } from '../db/categories.js';
import { readTitleCards } from '../db/opinions.js';
import { readListedTitles, readTitleSizes } from '../db/tastes.js';
import { searchGroups } from './search-groups.js';
import { imdbCounterparts, listed } from '../engine/concepts.js';
import { placed } from '../engine/placed.js';
import { examples, kindOf } from './tastes-questions.js';
import type { categoryTitlesSchema, correctionSchema } from './schema/tastes.js';

// What the sheet lists before a search. The rest of a large category is found by name
const SHOWN = 60;
const FOUND = 20;

type Title = z.infer<typeof categoryTitlesSchema>[number];
type Correction = Awaited<ReturnType<typeof readCorrections>>[number];

/** A member changes what is their own. The admin may change any (SPEC §8.3). */
const isFixed = (correction: Correction | undefined, principal: Principal) =>
  correction !== undefined && !principal.isAdmin && correction.userId !== principal.userId;

const subjectOf = (category: string) => [...listed, ...placed].find(({ slug }) => slug === category)!;

/** The titles of a concept or universe, or with a `query` those of the catalogue it finds. */
export async function categoryTitlesFor(category: string, query: string, principal: Principal): Promise<Title[]> {
  const subject = subjectOf(category);
  const members = (await readListedTitles([subject])).get(category)!;
  const corrections = new Map((await readCorrections([category])).map((one) => [one.titleId, one]));
  let ids: string[];
  // What each was found by, where that was not its name, and whether a typo was forgiven
  const why = new Map<string, { label?: string; close: boolean }>();
  if (query) {
    for (const { kind, label, close, ids: found } of await searchGroups(query, undefined, 0, FOUND)) {
      for (const id of found) if (!why.has(id)) why.set(id, { label: kind === 'titles' ? undefined : label, close });
    }
    ids = [...why.keys()];
  } else {
    const sizes = await readTitleSizes();
    const best = [...members].sort((a, b) => sizes.get(b)!.votes - sizes.get(a)!.votes || a.localeCompare(b));
    // Those on the card come first: they are why the sheet was opened. Then what people put right, to be undone
    const onCard = await examples([...members], sizes, kindOf(category));
    ids = [...new Set([...onCard, ...corrections.keys(), ...best])].slice(0, SHOWN + corrections.size);
  }
  const cards = await readTitleCards(ids);
  const genre = imdbCounterparts.get(category);
  const ofGenre = genre ? await readOfImdbGenre(genre, ids) : undefined;
  const probabilities = await readProbabilities(category, ids);
  return ids.flatMap((id) => {
    const card = cards.get(id);
    if (!card) return [];
    const correction = corrections.get(id);
    return [
      {
        id,
        name: card.name,
        about: [card.type === 'movie' ? 'Film' : 'Series', card.year, why.get(id)?.label].filter(Boolean).join(' · '),
        close: why.get(id)?.close ?? false,
        poster: posterUrl(id),
        belongs: members.has(id),
        imdbGenre: genre && ofGenre?.has(id) ? genre : null,
        probability: probabilities.get(id) ?? null,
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
