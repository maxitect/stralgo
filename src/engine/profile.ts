import type { externalWatches, titleAudiences, titleOpinions, viewers } from '../db/schema/index.js';
import { clusterTaste } from './clusters.js';
import { engagement, engagementAgeDays, recencyWeight, unwatched, wasPlayed } from './engagement.js';
import { params } from './params.js';
import { nobodyWatched } from './seen.js';

type ViewerId = (typeof viewers.$inferSelect)['id'];

/** One title the household has a signal on: in the library, marked as seen elsewhere, or answered. */
type ProfileTitle = {
  titleId: (typeof externalWatches.$inferSelect)['titleId'];
  /** Absent for a title that was never in the library. */
  item?: Parameters<typeof engagement>[0];
  snapshots: Parameters<typeof engagement>[1];
  episodes: Parameters<typeof engagement>[2];
  /** Absent for an unlabelled title. */
  audience?: { viewerIds: readonly ViewerId[]; source: (typeof titleAudiences.$inferSelect)['source'] | null };
  seen: readonly Pick<typeof externalWatches.$inferSelect, 'viewerId' | 'createdAt'>[];
  /** Each viewer's own answer on the title. */
  opinions?: readonly Pick<typeof titleOpinions.$inferSelect, 'viewerId' | 'opinion' | 'updatedAt'>[];
  /** Absent for a title not yet embedded. */
  vector?: readonly number[];
};

export type ProfileInputs = {
  /** The active viewers, in configuration order. */
  viewers: readonly Pick<typeof viewers.$inferSelect, 'id' | 'slug' | 'name'>[];
  titles: readonly ProfileTitle[];
};

const DAY_MS = 86_400_000;

const daysSince = (date: Date, today: Date) => Math.max(0, (today.getTime() - date.getTime()) / DAY_MS);

/** The viewer's answer on the title. A skip says nothing. */
export function answer({ opinions }: ProfileTitle, viewerId: ViewerId) {
  const found = opinions?.find((one) => one.viewerId === viewerId);
  return found && found.opinion !== 'skip' ? { opinion: found.opinion, updatedAt: found.updatedAt } : undefined;
}

// SPEC §5.3. A mark is the viewer's own answer, so it needs no label
export function audienceShare(title: ProfileTitle, viewerId: ViewerId, viewerCount: number) {
  const { audience, seen } = title;
  if (viewerCount === 1 || answer(title, viewerId) || seen.some((mark) => mark.viewerId === viewerId)) return 1;
  if (!audience || audience.source === 'guess') return params.unconfirmed_audience_weight;
  return audience.viewerIds.includes(viewerId) ? 1 : 0;
}

// SPEC §5.1: interest in an unseen title gives way to what a later play shows
export function outplayed(title: ProfileTitle, viewerId: ViewerId, viewerCount: number, today: Date) {
  const { item, episodes, audience } = title;
  const own = answer(title, viewerId);
  if (!item || (own?.opinion !== 'interested' && own?.opinion !== 'not_interested')) return false;
  // The play has to be theirs
  const watched = audience?.source !== 'guess' && audience?.viewerIds.includes(viewerId);
  if (viewerCount > 1 && !watched) return false;
  return wasPlayed(item, episodes, today) && (item.lastWatched ?? item.mtime) > own.updatedAt;
}

/** What a library title says, by its item: nobody's play says no more than a look (SPEC §5.1). */
export const titleEngagement = (title: ProfileTitle & { item: NonNullable<ProfileTitle['item']> }, date: Date) =>
  nobodyWatched(title) ? unwatched(title.item) : engagement(title.item, title.snapshots, title.episodes, date);

// SPEC §5.1 and §5.2
function signal(title: ProfileTitle, viewerId: ViewerId, viewerCount: number, today: Date) {
  const { item, snapshots, seen } = title;
  // Their own word replaces the library value and the mark, higher or lower
  const own = outplayed(title, viewerId, viewerCount, today) ? undefined : answer(title, viewerId);
  if (own) {
    return {
      value: params[`opinion_${own.opinion}`],
      kind: own.opinion === 'favourite' ? ('favourite' as const) : ('opinion' as const),
      ageDays: daysSince(own.updatedAt, today),
    };
  }
  // Not even that it was added: a title nobody watched says nothing about taste
  const library = item && !nobodyWatched(title) ? titleEngagement({ ...title, item }, today) : undefined;
  const mark = seen.find((watch) => watch.viewerId === viewerId);
  if (mark && (!library || library.value < params.seen_elsewhere_engagement)) {
    return {
      value: params.seen_elsewhere_engagement,
      kind: 'seen_elsewhere' as const,
      ageDays: daysSince(mark.createdAt, today),
    };
  }
  return item && library && { ...library, ageDays: engagementAgeDays(item, library.kind, today, snapshots) };
}

/** What one viewer likes, dislikes and how the likes group, on a date (SPEC §5.3). */
export function buildProfile(viewer: Pick<typeof viewers.$inferSelect, 'id'>, inputs: ProfileInputs, today: Date) {
  const entries = inputs.titles.flatMap((title) => {
    const share = audienceShare(title, viewer.id, inputs.viewers.length);
    if (!share) return [];
    const found = signal(title, viewer.id, inputs.viewers.length, today);
    if (!found || found.value === 0) return [];
    const { value, kind, ageDays } = found;
    const weight =
      kind === 'favourite'
        ? value * params.opinion_favourite_weight * share
        : Math.abs(value) * recencyWeight(value, ageDays) * share;
    return [{ titleId: title.titleId, kind, weight, positive: value > 0, vector: title.vector }];
  });
  entries.sort((a, b) => b.weight - a.weight || a.titleId.localeCompare(b.titleId));
  const set = (positive: boolean) =>
    entries.filter((entry) => entry.positive === positive).map(({ titleId, kind, weight }) => ({ titleId, kind, weight }));

  return {
    exemplars: set(true),
    antiExemplars: set(false),
    clusters: clusterTaste(
      entries.flatMap(({ positive, titleId, vector }) => (positive && vector ? [{ titleId, vector }] : [])),
    ),
  };
}
