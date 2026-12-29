import { eligible } from '../engine/eligibility.js';
import { params } from '../engine/params.js';
import { answer, buildProfile, type ProfileInputs, titleEngagement } from '../engine/profile.js';
import { assembleRows, type Row, splitRowId } from '../engine/rows.js';
import { viewerConcepts } from '../engine/tastes.js';
import { household } from '../jobs/rebuild.js';
import { cell, estimate, withSettings } from './compare.js';
import { type FullData, sampleTastes, type Variant, type Viewer } from './full.js';
import { foldOf } from './opinion-order.js';
import { rankerInput } from './run.js';
import { type Phase, scoredFolds } from './splits.js';

// SPEC §9.2: the places of a row that are counted, and the days the rows are assembled for
const COUNTED = 20;
const DAYS = 7;
const DAY_MS = 86_400_000;

const TYPES = ['movie', 'series'] as const;

/** Which answers are held out and counted, where not all of them are. */
type Counted = (titleId: string, viewerId: number) => boolean;

/** The history without the titles of a quarter that carry a counted answer, which leave whole for every viewer. */
export const withoutQuarter = (inputs: ProfileInputs, fold: number, counted: Counted = () => true): ProfileInputs => ({
  ...inputs,
  titles: inputs.titles.filter(
    (title) => foldOf(title.titleId) !== fold || !title.opinions?.some((one) => counted(title.titleId, one.viewerId)),
  ),
});

function context(data: FullData, visible: ProfileInputs, date: Date) {
  return {
    library: new Map(
      visible.titles.flatMap(({ item, ...title }) =>
        item ? [[title.titleId, titleEngagement({ ...title, item }, date).kind] as const] : [],
      ),
    ),
    dismissals: data.dismissals,
    never: data.never,
    seenElsewhere: visible.titles.filter((title) => title.seen.length),
    opinions: visible.titles.flatMap(({ titleId, opinions }) => (opinions ?? []).map((one) => ({ ...one, titleId }))),
    poolMeans: data.means,
    picks: [],
    recentPicks: [],
  };
}

const candidatesOf = (data: FullData) =>
  data.titles.filter((title) => data.vectors.has(title.imdbId)).map((title) => ({ ...title, rating: data.ratings.get(title.imdbId) }));

const eligibleFrom = (candidates: ReturnType<typeof candidatesOf>, given: ReturnType<typeof context>, date: Date) => (viewerIds: number[]) =>
  candidates
    .filter((c) => eligible(c, { ...given, viewerIds, curatorPicks: new Set(), cooling: new Set() }, date).eligible)
    .map((c) => c.imdbId);

const contextOf = (data: FullData, visible: ProfileInputs, variant: Variant, date: Date) => ({
  ...context(data, visible, date),
  ...(variant.never === false && { never: new Map() }),
});

/** What the rows are assembled from, as one variant sees the visible history. Its settings are the caller's to apply. */
export function rowsInput(data: FullData, visible: ProfileInputs, variant: Variant, date: Date): Parameters<typeof assembleRows>[0] {
  const candidates = candidatesOf(data);
  const given = contextOf(data, visible, variant, date);
  const eligibleIds = eligibleFrom(candidates, given, date);
  const inputs = visible.viewers.reduce((history, viewer) => variant.profile?.(history, viewer, date) ?? history, visible);
  const tastes = inputs.viewers.map((viewer) => {
    const stated = variant.draw
      ? sampleTastes(data, rankerInput(data, viewer, inputs, date).profile, variant.draw, `${viewer.id}`)
      : data.tastes?.get(viewer.id);
    return { viewerId: viewer.id, ...(stated && variant.tastes ? variant.tastes(stated, new Set(), data) : stated) };
  });
  const viewers = household(
    {
      inputs,
      types: new Map(data.titles.map((title) => [title.imdbId, title.type])),
      vectors: data.vectors,
      credits: data.credits,
      favourites: tastes.flatMap(({ viewerId, loved = [] }) => loved.map(({ personId, answer }) => ({ viewerId, personId, answer }))),
      tastes: {
        less: tastes.flatMap(({ viewerId, less = [] }) => less.map((one) => ({ viewerId, personId: one.personId }))),
        concepts: tastes.flatMap(({ viewerId, concepts = [] }) => concepts.map((one) => ({ viewerId, ...one }))),
        byConcept: data.byConcept,
      },
      eligibleIds: (viewerId) => eligibleIds([viewerId]),
      learnedOf: variant.learned,
    },
    date,
  ).map((viewer, index) => {
    if (!variant.taste) return viewer;
    const profile = buildProfile(viewer, inputs, date);
    const builderInput = { visible: inputs, profile, vectors: data.vectors, today: date, viewer: inputs.viewers[index]! };
    return { ...viewer, taste: variant.taste(builderInput, eligibleIds([viewer.id])) };
  });
  return { ...given, viewers, candidates, titles: inputs.titles, vectors: data.vectors, impressions: [] };
}

/** The rows of each day, as one variant fills them from the visible history. */
export function variantRows(data: FullData, visible: ProfileInputs, variant: Variant, date: Date, days = DAYS): Row[][] {
  return withSettings(variant.settings ?? {}, () => {
    const dates = Array.from({ length: days }, (_, i) => new Date(date.getTime() + i * DAY_MS));
    if (variant.baseline) {
      const given = contextOf(data, visible, variant, date);
      const eligibleIds = eligibleFrom(candidatesOf(data), given, date);
      return dates.map(() => baselineRows(data, visible, variant.baseline!, given, eligibleIds, date));
    }
    const input = rowsInput(data, visible, variant, date);
    return dates.map((day) => assembleRows(input, day));
  });
}

/** The split rows filled by a baseline from the same eligible titles, in the same order, with the watchlist cap. */
function baselineRows(
  data: FullData,
  visible: ProfileInputs,
  baseline: NonNullable<Variant['baseline']>,
  given: ReturnType<typeof context>,
  eligibleIds: (viewerIds: number[]) => string[],
  date: Date,
): Row[] {
  const input = rankerInput(data, visible.viewers[0]!, visible, date);
  const types = new Map(data.titles.map((title) => [title.imdbId, title.type]));
  const ids = visible.viewers.map((viewer) => viewer.id);
  const audiences = [
    ...(ids.length > 1 ? [{ id: 'for-us', viewerIds: ids }] : []),
    ...visible.viewers.map((viewer) => ({ id: `for-${viewer.slug}`, viewerIds: [viewer.id] })),
  ];
  const placed = new Set<string>();
  return audiences.flatMap(({ id, viewerIds }) => {
    const pool = new Set(eligibleIds(viewerIds).toSorted());
    const ranked = baseline({ ...input, pool }).filter((titleId) => pool.has(titleId));
    return TYPES.map((type) => {
      let watchlist = 0;
      const items = ranked
        .filter((titleId) => types.get(titleId) === type && !placed.has(titleId))
        .filter((titleId) => given.library.get(titleId) !== 'watchlist' || ++watchlist <= params.watchlist_cap)
        .slice(0, params.row_size);
      for (const titleId of items) placed.add(titleId);
      return {
        rowId: splitRowId(id, type),
        items: items.map((titleId) => ({ titleId }) as Row['items'][number]),
      };
    });
  });
}

const GROUPS = ['for us', 'own', 'because'] as const;
type Group = (typeof GROUPS)[number];
const KINDS = ['liked', 'wanted', 'fine', 'disliked', 'would not watch'] as const;

const KIND = {
  favourite: 'liked',
  loved: 'liked',
  liked: 'liked',
  fine: 'fine',
  interested: 'wanted',
  disliked: 'disliked',
  not_interested: 'would not watch',
} as const satisfies Record<NonNullable<ReturnType<typeof answer>>['opinion'], (typeof KINDS)[number]>;

/**
 * For each variant and group of rows, how often each held out title stands in a first 20, with the places counted
 * and those taken by a watchlist title, a title of a loved person, one the viewer wants less of or one they refused.
 */
export function rowCounts(
  data: FullData,
  variants: readonly Variant[],
  viewer: Viewer,
  phase: Phase,
  date: Date,
  // The rows of a variant and quarter are the same whoever they are counted for
  made = new Map<string, Row[][]>(),
  // Counts the split rows of one type alone, in place of both
  type?: (typeof TYPES)[number],
  counted: Counted = () => true,
) {
  const held: { titleId: string; kind: (typeof KINDS)[number] }[] = [];
  const counts = variants.map(() =>
    Object.fromEntries(GROUPS.map((group) => [group, { at: new Map<number, number>(), places: 0, watchlist: 0, loved: 0, less: 0, refused: 0 }])),
  ) as Record<Group, { at: Map<number, number>; places: number; watchlist: number; loved: number; less: number; refused: number }>[];
  const stated = data.tastes?.get(viewer.id);
  const lessPeople = new Set(stated?.less.map((one) => one.personId));
  const unwanted = new Set([
    ...data.credits.filter((c) => lessPeople.has(c.personId)).map((c) => c.titleId),
    ...[...viewerConcepts(stated?.concepts ?? [], data.byConcept)].flatMap(([titleId, { less }]) => (less.length ? [titleId] : [])),
  ]);
  for (const fold of scoredFolds(phase)) {
    const visible = withoutQuarter(data.inputs, fold, counted);
    const offset = held.length;
    const index = new Map<string, number>();
    for (const title of data.inputs.titles) {
      const own = answer(title, viewer.id);
      if (!own || foldOf(title.titleId) !== fold || !counted(title.titleId, viewer.id)) continue;
      index.set(title.titleId, offset + index.size);
      held.push({ titleId: title.titleId, kind: KIND[own.opinion] });
    }
    const library = context(data, visible, date).library;
    variants.forEach((variant, v) => {
      const lovedPeople = new Set(
        (variant.draw
          ? sampleTastes(data, rankerInput(data, viewer, visible, date).profile, variant.draw, `${viewer.id}`).loved
          : (data.tastes?.get(viewer.id)?.loved ?? [])
        ).map((one) => one.personId),
      );
      const theirs = new Set(data.credits.filter((c) => lovedPeople.has(c.personId)).map((c) => c.titleId));
      const key = `${v}:${fold}`;
      if (!made.has(key)) made.set(key, variantRows(data, visible, variant, date));
      for (const rows of made.get(key)!) {
        for (const { rowId, items } of rows) {
          const group: Group | undefined =
            rowId === 'because' ? 'because' : rowId.startsWith('for-us-') ? 'for us' : rowId.startsWith(`for-${viewer.slug}-`) ? 'own' : undefined;
          if (!group || (type && !rowId.endsWith(`-${type}`))) continue;
          const tally = counts[v]![group];
          for (const { titleId } of items.slice(0, COUNTED)) {
            tally.places++;
            if (library.get(titleId) === 'watchlist') tally.watchlist++;
            if (theirs.has(titleId)) tally.loved++;
            if (unwanted.has(titleId)) tally.less++;
            if (data.never.get(viewer.id)?.has(titleId)) tally.refused++;
            const at = index.get(titleId);
            if (at !== undefined) tally.at.set(at, (tally.at.get(at) ?? 0) + 1);
          }
        }
      }
    });
  }
  return { held, counts };
}

type Counts = ReturnType<typeof rowCounts>;

/** The change in the held out titles that were liked or wanted, and in those refused, per 20 places of a group. */
export function keptFigures(held: Counts['held'], base: Counts['counts'][number][Group], side: Counts['counts'][number][Group]) {
  const figure = (name: string, wanted: (typeof KINDS)[number][]) =>
    estimate(name, held.length, (drawn) => {
      const [a, b] = [base, side].map(({ at, places }) => {
        let sum = 0;
        for (const [index, n] of at) if (wanted.includes(held[index]!.kind)) sum += drawn[index]! * n;
        return (sum * COUNTED) / places;
      });
      return [a!, b!];
    });
  return [figure('liked or wanted per 20', ['liked', 'wanted']), figure('refused per 20', ['disliked', 'would not watch'])] as const;
}

/** The rows of each variant against the first: held out titles per 20 places, by the viewer's answer. */
export function rowTable(
  data: FullData,
  title: string,
  variants: readonly Variant[],
  phase: Phase,
  date: Date,
  { made = new Map<string, Row[][]>(), type }: { made?: Map<string, Row[][]>; type?: (typeof TYPES)[number] } = {},
): string {
  const blocks = data.inputs.viewers.flatMap((viewer, i) => {
    const { held, counts } = rowCounts(data, variants, viewer, phase, date, made, type);
    return GROUPS.flatMap((group) => {
      const base = counts[0]![group];
      if (!base.places) return [];
      return variants.map((variant, v) => {
        const side = counts[v]![group];
        if (!side.places) return `viewer-${i + 1}, ${group}: ${variant.name}: no row`;
        const total = (kind: (typeof KINDS)[number]) =>
          [...side.at].reduce((sum, [at, n]) => sum + (held[at]!.kind === kind ? n : 0), 0);
        const per = (n: number) => ((n * COUNTED) / side.places).toFixed(2);
        const figures = keptFigures(held, base, side);
        return [
          `viewer-${i + 1}, ${group}: ${variant.name}: per 20 places ${KINDS.map((kind) => `${kind} ${per(total(kind))}`).join(', ')}; ` +
            `watchlist ${per(side.watchlist)}, loved person ${per(side.loved)}, less ${per(side.less)}, never ${per(side.refused)}; held out titles shown ${side.at.size} of ${held.length}`,
          ...(v
            ? figures.map((one) => `    ${one.name.padEnd(26)}difference ${cell(one.difference, 2, true)}`)
            : []),
        ].join('\n');
      });
    });
  });
  return [`### ${title}`, ...blocks].join('\n');
}
