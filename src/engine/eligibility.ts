import type { externalWatches, imdbRatings, titleOpinions, titles } from '../db/schema/index.js';
import type { engagement } from './engagement.js';
import { params } from './params.js';
import { watchableDate, weightedRating } from './score.js';
import type { lovedByOne } from './seen.js';

type Title = typeof titles.$inferSelect;
type ViewerId = (typeof externalWatches.$inferSelect)['viewerId'];
type Mark = Pick<typeof externalWatches.$inferSelect, 'titleId'>;

export type Candidate = Pick<Title, 'imdbId' | 'type' | 'releaseDate' | 'homeReleaseDate'> & {
  /** Absent for a title IMDb has not rated. */
  rating?: Pick<typeof imdbRatings.$inferSelect, 'averageRating' | 'voteCount'>;
};

export type Context = {
  /** The viewers the row serves. */
  viewerIds: readonly ViewerId[];
  /** The engagement kind of each library title. */
  library: ReadonlyMap<string, ReturnType<typeof engagement>['kind']>;
  /** A null viewer dismisses for the viewers together: it holds only for a row that serves several. */
  dismissals: readonly (Mark & { viewerId: ViewerId | null })[];
  seenElsewhere: readonly Mark[];
  opinions: readonly Pick<typeof titleOpinions.$inferSelect, 'titleId' | 'viewerId' | 'opinion'>[];
  /** The titles each viewer's `never` answers name, by `neverTitles`. */
  never: ReadonlyMap<ViewerId, ReadonlySet<string>>;
  curatorPicks: ReadonlySet<string>;
  /** Who said they would watch a title that only others have, by `wantedUnseen`. For rows that are a viewer's own. */
  wanted?: ReadonlyMap<string, ReadonlySet<ViewerId>>;
  /** The titles one viewer loves and the others would see, by `lovedByOne`. For the shared rows' own places for them. */
  lovedByOne?: ReturnType<typeof lovedByOne>;
  /** The titles in cooldown on the date, by `rotationState`. */
  cooling: ReadonlySet<string>;
  /** The mean rating of each type, for the types that have rated titles. */
  poolMeans: Partial<Record<Title['type'], number>>;
};

// The answers that leave a title to be recommended
const STAYS = new Set<Context['opinions'][number]['opinion']>(['interested', 'skip']);

// Such a title may be seen: by a row that serves several, or (no viewer) by any row at all
const sharedAnyway = ({ viewerIds, lovedByOne }: Context, titleId: string) =>
  viewerIds.length !== 1 && !!lovedByOne?.has(titleId);

type Rule = (candidate: Candidate, context: Context, date: Date) => boolean;

/** Each holds when it removes the candidate, in the order of SPEC §6.1. Curator picks skip `quality_floor` and `min_votes`. */
const rules = {
  library: ({ imdbId }, context) => {
    const { library, viewerIds, wanted } = context;
    const kind = library.get(imdbId);
    if (!kind || kind === 'watchlist' || kind === 'looked' || sharedAnyway(context, imdbId)) return false;
    // Lifted in the row of who asked for it, never in a shared one. No viewer: whether any row could hold it
    const asked = wanted?.get(imdbId);
    return !asked || viewerIds.length > 1 || !viewerIds.every((id) => asked.has(id));
  },
  dismissed: ({ imdbId }, context) => {
    const { viewerIds, dismissals, seenElsewhere, opinions } = context;
    return (
      dismissals.some(
        ({ titleId, viewerId }) =>
          titleId === imdbId && (viewerId === null ? viewerIds.length > 1 : viewerIds.includes(viewerId)),
      ) ||
      (!sharedAnyway(context, imdbId) &&
        (seenElsewhere.some((mark) => mark.titleId === imdbId) ||
          opinions.some(
            ({ titleId, viewerId, opinion }) => titleId === imdbId && !STAYS.has(opinion) && viewerIds.includes(viewerId),
          )))
    );
  },
  never: ({ imdbId }, { viewerIds, never }) => viewerIds.some((viewerId) => never.get(viewerId)?.has(imdbId)),
  not_watchable: (candidate, _, date) => {
    const since = watchableDate(candidate);
    return since === null || since > date.toISOString().slice(0, 10);
  },
  quality_floor: ({ imdbId, type, rating }, { curatorPicks, poolMeans }) =>
    !curatorPicks.has(imdbId) &&
    rating !== undefined &&
    // A rated title puts its type among the means
    weightedRating(rating.averageRating, rating.voteCount, poolMeans[type]!, type) < params.quality_floor,
  min_votes: ({ imdbId, rating }, { curatorPicks }) =>
    !curatorPicks.has(imdbId) && (rating?.voteCount ?? 0) < params.min_votes,
  cooldown: ({ imdbId }, { cooling }) => cooling.has(imdbId),
} satisfies Record<string, Rule>;

export type RuleName = keyof typeof rules;

export const ruleNames = Object.keys(rules) as RuleName[];

/** Whether the candidate may be recommended on the date, and if not, the first rule that removes it. */
export function eligible(candidate: Candidate, context: Context, date: Date) {
  const rule = ruleNames.find((name) => rules[name](candidate, context, date));
  return { eligible: rule === undefined, rule };
}
