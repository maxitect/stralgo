import type { taste } from '../db/schema/index.js';
import { deleteRetiredTastes, readRetiredTastes } from '../db/tastes.js';
import { conceptNames, retired } from '../engine/concepts.js';
import type { HouseholdDb } from '../db/index.js';

const ANSWERS = {
  favourite: 'All-time favourite',
  love: 'Love it',
  fine: 'Fine',
  less: 'Less of this',
  never: 'Never',
} satisfies Partial<Record<(typeof taste.enumValues)[number], string>>;
const NOTHING_TO_DO = 'There is nothing to do.';
const quoted = (names: readonly string[]) => names.map((name) => `“${name}”`).join(' and ');
const namesOf = (slugs: readonly string[]) => quoted(slugs.map((slug) => conceptNames.get(slug)!));

/** The viewer's answers about concepts that have left the list. `asked`: what came in their place and has no answer yet. */
async function changesFor(db: HouseholdDb, viewerId: number) {
  const answers = new Map((await readRetiredTastes(db, viewerId)).map(({ concept, answer }) => [concept, answer]));
  return retired.flatMap(({ from, to, on }: { from: Record<string, string>; to: readonly string[]; on: string }) => {
    const given = Object.entries(from).flatMap(([slug, name]) => {
      const answer = answers.get(slug);
      // A skip asked for nothing, so nothing is lost
      return answer && answer !== 'skip' ? [{ name, answer }] : [];
    });
    return given.length ? [{ from, to, on, given, asked: to.filter((slug) => !answers.has(slug)) }] : [];
  });
}

/** The concepts the viewer must answer for an earlier answer to count again. They are asked about first (SPEC §8.3). */
export const conceptsToAnswer = async (db: HouseholdDb, viewerId: number) => (await changesFor(db, viewerId)).flatMap(({ asked }) => asked);

/**
 * Drops the earlier answers that nothing is asked about any more: all of them once the viewer was told, or those that
 * an answer about the concept `answered` settles.
 */
export async function forgetSettled(db: HouseholdDb, viewerId: number, answered?: string) {
  const settled = (await changesFor(db, viewerId)).filter(({ to, asked }) => !asked.length && (!answered || to.includes(answered)));
  await deleteRetiredTastes(db, viewerId, settled.flatMap(({ from }) => Object.keys(from)));
}

/** One text for each concept the viewer answered that has left the list, by the day it did, until they answer anew. */
export async function tasteChanges(db: HouseholdDb, viewerId: number): Promise<Map<string, string[]>> {
  const changes = (await changesFor(db, viewerId)).map(({ from, to, on, given, asked }) => ({ on, text: describe(from, to, given, asked) }));
  return new Map([...Map.groupBy(changes, ({ on }) => on)].map(([on, found]) => [on, found.map(({ text }) => text)]));
}

type Change = Awaited<ReturnType<typeof changesFor>>[number];

function describe(from: Change['from'], to: Change['to'], given: Change['given'], asked: Change['asked']) {
  const old = Object.values(from);
  const said = given.map(({ name, answer }) => (old.length > 1 ? `${ANSWERS[answer]} to “${name}”` : ANSWERS[answer])).join(' and ');
  if (!to.length) {
    return `The category ${quoted(old)} was removed. You said ${said}, which is no longer used. Your answers to other categories still count. ${NOTHING_TO_DO}`;
  }
  const what =
    old.length > 1
      ? `${quoted(old)} are one now: ${namesOf(to)}.`
      : to.length > 1
        ? `${quoted(old)} is two now: ${namesOf(to)}.`
        : `${quoted(old)} is part of ${namesOf(to)} now.`;
  // What the migration carried over: the same answer to both halves
  const [first, second] = given;
  if (second && first!.answer === second.answer && !asked.length) {
    return `${what} You said ${ANSWERS[first!.answer]} to both, and that still counts. ${NOTHING_TO_DO}`;
  }
  const next = asked.length ? `Please answer ${namesOf(asked)}.` : `Your answer to ${namesOf(to)} does. ${NOTHING_TO_DO}`;
  return `${what} You said ${said}, which no longer counts. ${next}`;
}
