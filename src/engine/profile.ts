import type { externalWatches, titleAudiences, viewers } from '../db/schema/index.js';
import { clusterTaste } from './clusters.js';
import { engagement, engagementAgeDays, recencyWeight } from './engagement.js';
import { params } from './params.js';

type ViewerId = (typeof viewers.$inferSelect)['id'];

/** One title the household has a signal on: in the library, or marked as seen elsewhere. */
type ProfileTitle = {
  titleId: (typeof externalWatches.$inferSelect)['titleId'];
  /** Absent for a title that was never in the library. */
  item?: Parameters<typeof engagement>[0];
  snapshots: Parameters<typeof engagement>[1];
  episodes: Parameters<typeof engagement>[2];
  /** Absent for an unlabelled title. */
  audience?: { viewerIds: readonly ViewerId[]; source: (typeof titleAudiences.$inferSelect)['source'] | null };
  seen: readonly Pick<typeof externalWatches.$inferSelect, 'viewerId' | 'createdAt'>[];
  /** Absent for a title not yet embedded. */
  vector?: readonly number[];
};

export type ProfileInputs = {
  /** The active viewers, in configuration order. */
  viewers: readonly Pick<typeof viewers.$inferSelect, 'id' | 'slug' | 'name'>[];
  titles: readonly ProfileTitle[];
};

const DAY_MS = 86_400_000;

// SPEC §5.3. A mark is the viewer's own answer, so it needs no label
function audienceShare({ audience, seen }: ProfileTitle, viewerId: ViewerId, viewerCount: number) {
  if (viewerCount === 1 || seen.some((mark) => mark.viewerId === viewerId)) return 1;
  if (!audience || audience.source === 'guess') return params.unconfirmed_audience_weight;
  return audience.viewerIds.includes(viewerId) ? 1 : 0;
}

// SPEC §5.1 and §5.2
function signal({ item, snapshots, episodes, seen }: ProfileTitle, viewerId: ViewerId, today: Date) {
  const library = item && engagement(item, snapshots, episodes, today);
  const mark = seen.find((watch) => watch.viewerId === viewerId);
  if (mark && (!library || library.value < params.seen_elsewhere_engagement)) {
    return {
      value: params.seen_elsewhere_engagement,
      kind: 'seen_elsewhere' as const,
      ageDays: Math.max(0, (today.getTime() - mark.createdAt.getTime()) / DAY_MS),
    };
  }
  return item && library && { ...library, ageDays: engagementAgeDays(item, library.kind, today) };
}

/** What one viewer likes, dislikes and how the likes group, on a date (SPEC §5.3). */
export function buildProfile(viewer: Pick<typeof viewers.$inferSelect, 'id'>, inputs: ProfileInputs, today: Date) {
  const entries = inputs.titles.flatMap((title) => {
    const share = audienceShare(title, viewer.id, inputs.viewers.length);
    if (!share) return [];
    const found = signal(title, viewer.id, today);
    if (!found || found.value === 0) return [];
    const { value, kind, ageDays } = found;
    const weight = Math.abs(value) * recencyWeight(value, ageDays) * share;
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
