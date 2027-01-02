import { and, inArray } from 'drizzle-orm';
import { loadSettings } from '../db/settings.js';
import { dayIn } from '../day.js';
import { picksSince } from '../db/curator.js';
import { readDismissals } from '../db/dismissals.js';
import { homeRelease } from '../db/home-releases.js';
import type { HouseholdDb } from '../db/index.js';
import { activeViewers } from '../db/labels.js';
import { loadTastes } from '../db/rows-inputs.js';
import { titleOpinions, titles } from '../db/schema/index.js';
import { readWatches } from '../db/watches.js';
import { params } from '../engine/params.js';
import { watchableDate } from '../engine/score.js';
import { worthShowing } from '../engine/seen.js';
import { neverTitles } from '../engine/tastes.js';

const WEEK_MS = 7 * 86_400_000;

export type Shareable = {
  titleId: (typeof titles.$inferSelect)['imdbId'];
  by: { slug: string; opinion: 'favourite' | 'loved' }[];
  /** Who has neither seen it nor answered. */
  to: string[];
};

/** The titles of which the curator may choose one to show to another (SPEC §7.2): the brief's list, and the ingest's. */
export async function readShareable(db: HouseholdDb, now: Date): Promise<Shareable[]> {
  const viewers = await activeViewers(db);
  if (viewers.length < 2) return [];
  const loves = await db
    .select()
    .from(titleOpinions)
    .where(
      and(
        inArray(titleOpinions.opinion, ['favourite', 'loved']),
        inArray(titleOpinions.viewerId, viewers.map(({ id }) => id)),
      ),
    );
  const ids = [...new Set(loves.map(({ titleId }) => titleId))];
  if (!ids.length) return [];
  const watches = await readWatches(db, ids);
  const fits = worthShowing({ viewers, titles: [...watches].map(([titleId, watch]) => ({ titleId, ...watch })) });

  const { never, byConcept, concepts } = await loadTastes(db);
  const refused = neverTitles(never.people, never.concepts, never.credits, byConcept, concepts);
  // Anything picked in the brief's weeks would be refused as a repeat, and what was chosen for this stays off longer
  const since = (weeks: number) => new Date(now.getTime() - weeks * WEEK_MS);
  const picked = (await picksSince(db, since(Math.max(params.curator_share_again_weeks, params.curator_brief_weeks))))
    .filter(({ forOther, pickedAt }) => forOther || pickedAt >= since(params.curator_brief_weeks))
    .map(({ titleId }) => titleId!);
  const out = new Set([
    ...picked,
    ...(await readDismissals(db, ids)).map(({ titleId }) => titleId),
    ...[...refused.values()].flatMap((held) => [...held]),
  ]);

  const { timezone, releaseRegions } = await loadSettings(db);
  const day = dayIn(timezone, now);
  const watchable = new Set(
    (
      await db
        .select({ imdbId: titles.imdbId, type: titles.type, releaseDate: titles.releaseDate, homeReleaseDate: await homeRelease(db, releaseRegions) })
        .from(titles)
        .where(inArray(titles.imdbId, ids))
    ).flatMap((title) => {
      const from = watchableDate(title);
      return from !== null && from <= day ? [title.imdbId] : [];
    }),
  );

  return [...fits]
    .flatMap(([titleId, { by, wanted }]) => {
      const answers = watches.get(titleId)!.opinions;
      const of = (viewerId: number) => answers.find((one) => one.viewerId === viewerId);
      // Who has answered is left to the engine: "I'd watch it" brings the title to For Us by itself (SPEC §6.1)
      const to = viewers.filter(({ id }) => wanted.includes(id) && (of(id)?.opinion ?? 'skip') === 'skip');
      if (!to.length || out.has(titleId) || !watchable.has(titleId)) return [];
      const lovers = viewers.filter(({ id }) => by.includes(id));
      return [
        {
          titleId,
          by: lovers.map(({ id, slug }) => ({ slug, opinion: of(id)!.opinion as 'favourite' | 'loved' })),
          to: to.map(({ slug }) => slug),
          favourite: lovers.some(({ id }) => of(id)!.opinion === 'favourite'),
          latest: Math.max(...lovers.map(({ id }) => of(id)!.updatedAt.getTime())),
        },
      ];
    })
    .sort((a, b) => Number(b.favourite) - Number(a.favourite) || b.latest - a.latest || a.titleId.localeCompare(b.titleId))
    .slice(0, params.curator_share_listed)
    .map(({ titleId, by, to }) => ({ titleId, by, to }));
}
