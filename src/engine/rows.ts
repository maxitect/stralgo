import type { curatorPicks, impressions, titles, viewers } from '../db/schema/index.js';
import { anchorAudience, anchorNeighbours, pickAnchor } from './because.js';
import { conceptNames } from './concepts.js';
import { aboveMedian, isNew } from './curator.js';
import { applyCaps, diversify, placeDraw } from './diversity.js';
import { type Candidate, type Context, eligible } from './eligibility.js';
import { params } from './params.js';
import type { peopleComponent, ViewerPeople } from './people.js';
import type { buildProfile, ProfileInputs } from './profile.js';
import { decay, explore, rotationState, shownDays } from './rotation.js';
import { isShelfRow, type Shelf } from './shelves.js';
import { type Breakdown, type Exemplar, score, scoreUs, type ViewerTaste } from './score.js';
import { heldBack, pickSurprise } from './surprise.js';
import type { ViewerConcepts } from './tastes.js';

type Type = (typeof titles.$inferSelect)['type'];
type Viewer = typeof viewers.$inferSelect;

// Films first (SPEC §2.3)
const TYPES = ['movie', 'series'] as const satisfies readonly Type[];

/** A split row's id for one title type (SPEC §2.3). */
export const splitRowId = (id: string, type: Type) => `${id}-${type}`;

export type RowViewer = Pick<Viewer, 'id' | 'slug'> & {
  taste: ViewerTaste;
  /**
   * By title type, from `typeClusters`: each split row is capped by those of its own. `mixed` is the profile's own,
   * for a row that holds both types.
   */
  clusters: Record<Type | 'mixed', readonly Pick<ReturnType<typeof buildProfile>['clusters'][number], 'centroid'>[]>;
  people: ViewerPeople;
  concepts?: ViewerConcepts;
  /** Left out while `w_learned` is 0. */
  learned?: ReadonlyMap<string, number>;
};

/** A valid stored pick, which always has its title. A null viewer is the viewers together. */
export type CuratorPick = { titleId: Candidate['imdbId'] } & Pick<
  typeof curatorPicks.$inferSelect,
  'viewerId' | 'reason'
> &
  Partial<Pick<typeof curatorPicks.$inferSelect, 'forOther'>>;

type Picks = {
  /** The valid picks of the latest successful curator run, dated as `recentPicks`. Empty with the curator disabled. */
  picks: readonly (CuratorPick & { pickedAt: Date })[];
  /** The valid picks of successful runs, oldest first. Those older than `curator_window_weeks` count for nothing. */
  recentPicks: readonly (CuratorPick & { pickedAt: Date })[];
  /** The titles of `picks` chosen to show another that still may be, by `worthShowing`. */
  showing?: Context['lovedByOne'];
};

const DAY_MS = 86_400_000;
const dayNumber = (instant: Date) => Math.floor(instant.getTime() / DAY_MS);

/**
 * What the picks mean on the date: those that score the curator component, those exempt from the rating and vote
 * floors (the current run's too, however old, so that its row survives failed runs) and each one's latest sentence.
 */
export function curatorSets({ picks, recentPicks }: Picks, date: Date) {
  const fresh = recentPicks.filter(
    ({ pickedAt }) => dayNumber(date) - dayNumber(pickedAt) < params.curator_window_weeks * 7,
  );
  return {
    fresh: new Set(fresh.map((pick) => pick.titleId)),
    exempt: new Set([...fresh, ...picks].map((pick) => pick.titleId)),
    sentences: new Map([...fresh, ...picks].map((pick) => [pick.titleId, pick.reason])),
  };
}

export type RowsInput = Omit<Context, 'viewerIds' | 'cooling' | 'curatorPicks'> & Picks & {
  /** The active viewers, in configuration order. */
  viewers: readonly RowViewer[];
  candidates: readonly Candidate[];
  /** The titles the profiles are built from: the anchor of Because You Watched is one. */
  titles: ProfileInputs['titles'];
  /** The embedding of each candidate that has one. */
  vectors: ReadonlyMap<string, ArrayLike<number>>;
  /** Every impression so far, of any row. */
  impressions: readonly (Pick<typeof impressions.$inferSelect, 'titleId' | 'shownOn'> &
    Partial<Pick<typeof impressions.$inferSelect, 'rowId'>>)[];
  /** The favourites to make a row of, after the main rows, which they do not move. */
  shelves?: readonly Shelf[];
  /** What stands in the household's own row, which no other row shows (SPEC §6.8). */
  picked?: ReadonlySet<string>;
};

export type RowItem = {
  titleId: Candidate['imdbId'];
  total: number;
  breakdown: Breakdown;
  /** May be empty. In a shared row its order, not `share`, is the contract: the viewers' exemplars taken in turn. */
  exemplars: readonly Exemplar[];
  /** Set where the reason names a person: without them the title would not be in the row (SPEC §6.9). */
  person?: ReturnType<typeof peopleComponent>['person'];
  /** Set where the reason names a loved concept: without it the title would not be in the row (SPEC §6.9). */
  concept?: NonNullable<ReturnType<ViewerConcepts['get']>>['loved'];
  /** Set on a surprise: the liked title it is close to (SPEC §6.6). */
  surprise?: string;
  /** Set on a shared title that somebody has seen: who loves it, and who would see it (SPEC §6.1). */
  loved?: NonNullable<Context['lovedByOne']> extends ReadonlyMap<string, infer Who> ? Who : never;
};

export type Row = {
  rowId: string;
  items: RowItem[];
  /** The picks the median rule kept out of the picks row (SPEC §7.3). */
  offTaste?: RowItem['titleId'][];
};

/**
 * An item still to be placed. `without` is the total it would have if no `people` part counted for anyone, if no
 * `concept` part did, and with no `less` answer and never shown (SPEC §6.6).
 */
export type Scored = RowItem & { without: { people: number; concept: number; less: number } };

/** Each viewer's exemplars in turn, without repeats, so that every viewer is represented (SPEC §6.9). */
function inTurn(lists: readonly (readonly Exemplar[])[]): Exemplar[] {
  const found = new Map<string, Exemplar>();
  for (let index = 0; index < Math.max(0, ...lists.map((list) => list.length)); index++) {
    for (const list of lists) {
      const exemplar = list[index];
      if (exemplar && !found.has(exemplar.titleId)) found.set(exemplar.titleId, exemplar);
    }
  }
  return [...found.values()];
}

/** The shared item: the lowest viewer's score and the bonus on the mean, component by component (SPEC §6.5). */
function shared(items: readonly Scored[]): Scored {
  const lowest = items.reduce((min, item) => (item.total < min.total ? item : min));
  const breakdown = { ...lowest.breakdown };
  for (const key of Object.keys(breakdown) as (keyof Breakdown)[]) {
    breakdown[key] += (params.shared_bonus * items.reduce((sum, item) => sum + item.breakdown[key], 0)) / items.length;
  }
  return {
    titleId: lowest.titleId,
    total: scoreUs(items.map((item) => item.total)),
    // Taken from each viewer's total, for without a part another viewer may be the lowest
    without: {
      people: scoreUs(items.map((item) => item.without.people)),
      concept: scoreUs(items.map((item) => item.without.concept)),
      less: scoreUs(items.map((item) => item.without.less)),
    },
    breakdown,
    exemplars: inTurn(items.map((item) => item.exemplars)),
    // The viewer whose people part is largest, the first of them in configuration order
    person: items.reduce((best, item) => (item.breakdown.people > best.breakdown.people ? item : best)).person,
    concept: items.reduce((best, item) => (item.breakdown.concept > best.breakdown.concept ? item : best)).concept,
  };
}

/**
 * The titles cooling on the date, and what each shown title loses (SPEC §6.6). A pick of the current curator run
 * counts only the days from the day of that run on.
 */
function rotation({ impressions, picks }: Pick<RowsInput, 'impressions' | 'picks'>, date: Date) {
  const pickedOn = new Map(picks.map(({ titleId, pickedAt }) => [titleId, pickedAt.toISOString().slice(0, 10)]));
  const cooling = new Set<string>();
  const decays = new Map<string, number>();
  // An opened title is in the library, so eligibility all but removes it and its open day needs no care here
  for (const [titleId, ofTitle] of Map.groupBy(impressions, (impression) => impression.titleId)) {
    const from = pickedOn.get(titleId) ?? '';
    const { d, coolingUntil } = rotationState(
      shownDays(ofTitle).filter((day) => day >= from),
      date,
    );
    if (coolingUntil !== undefined) cooling.add(titleId);
    decays.set(titleId, decay(d));
  }
  return { cooling, decays };
}

/** The titles not yet placed, in rank order, watchlist titles no more than their cap (SPEC §6.6). */
function open<T extends Pick<RowItem, 'titleId'>>(
  ranked: readonly T[],
  placed: ReadonlySet<string>,
  library: Context['library'],
): T[] {
  let watchlist = 0;
  return ranked.filter((item) => {
    if (placed.has(item.titleId)) return false;
    return library.get(item.titleId) !== 'watchlist' || ++watchlist <= params.watchlist_cap;
  });
}

/**
 * Keeps `person` or `concept` only where the reason names it (SPEC §6.9): a title among the first of its row by score
 * that would fall behind `cutoff`, the total of the best title the row had no room for, without that part. Both are
 * read before the re-rank, and a title it or an exploration draw brings from further down owes its place to neither.
 * A curator pick's and a watchlist title's reasons come first, and a person before a concept.
 */
function withReason(
  { person, concept, without, ...item }: Scored,
  line: { inLine: ReadonlySet<string>; cutoff: number | undefined },
  input: Pick<Context, 'curatorPicks' | 'library'>,
): RowItem {
  const { cutoff } = line;
  if (
    cutoff === undefined ||
    !line.inLine.has(item.titleId) ||
    input.curatorPicks.has(item.titleId) ||
    input.library.get(item.titleId) === 'watchlist'
  ) {
    return item;
  }
  if (person && without.people < cutoff) return { ...item, person };
  return concept && item.breakdown.concept > 0 && without.concept < cutoff ? { ...item, concept } : item;
}

/**
 * The anchor's unplaced neighbours (SPEC §6.8, step 5). Their taste match is against the anchor alone, so the
 * similarity is the taste entry and the whole score.
 */
function because(input: RowsInput & Pick<Context, 'cooling' | 'curatorPicks'>, placed: ReadonlySet<string>, date: Date): Row {
  const rowId = 'because';
  // A title with no vector has no neighbours, so it is no anchor
  const anchor = pickAnchor(
    input.titles.filter((title) => title.vector),
    input.viewers,
    date,
  );
  // Every answer counts here: one given since the date has not yet taken its title out of the rotation
  const viewerIds = anchor ? anchorAudience(anchor, input.viewers, date) : [];
  if (!anchor || !viewerIds.length) return { rowId, items: [] };
  // A shared row, so no viewer's wish lifts a watched title into it (SPEC §6.1)
  const context = { ...input, viewerIds, wanted: undefined };
  // SPEC §6.1: in a household of two or more the row is one of the shared, however few the anchor serves
  const forUs = new Set(
    input.viewers.length > 1 ? input.dismissals.flatMap(({ titleId, viewerId }) => (viewerId === null ? [titleId] : [])) : [],
  );
  const types = new Map<string, Type>();
  const pool = input.candidates.flatMap((candidate) => {
    const vector = input.vectors.get(candidate.imdbId);
    // The row is a shared one, so a `never` of any viewer holds for it, whomever the anchor serves
    const refused = forUs.has(candidate.imdbId) || input.viewers.some(({ id }) => input.never.get(id)?.has(candidate.imdbId));
    if (!vector || refused || !eligible(candidate, context, date).eligible) return [];
    types.set(candidate.imdbId, candidate.type);
    return [{ titleId: candidate.imdbId, vector }];
  });
  const ranked = anchorNeighbours({ titleId: anchor.titleId, vector: anchor.vector! }, pool).map(
    ({ titleId, similarity }) => ({
      titleId,
      total: similarity,
      breakdown: { taste: similarity, quality: 0, freshness: 0, intent: 0, curator: 0, people: 0, concept: 0, learned: 0, decay: 0 },
      exemplars: [{ titleId: anchor.titleId, share: similarity }],
    }),
  );
  // SPEC §6.7: similarity order, with the type floor alone, which the caps give without clusters
  const items = applyCaps(
    open(ranked, placed, input.library).map((item) => ({ item, titleId: item.titleId, type: types.get(item.titleId)! })),
    [],
  )
    .slice(0, params.row_size)
    .map(({ item }) => item);
  return { rowId, items };
}

/** The score without what being shown has taken from it, as the median rule compares it (SPEC §7.3). */
const undecayed = ({ total, breakdown }: Pick<RowItem, 'total' | 'breakdown'>) => total - breakdown.decay;

// SPEC §6.9
const PERSON_REASONS = { cast: 'With', director: 'Directed by', creator: 'Created by' } as const;

/**
 * The item's one reason (SPEC §6.9). An exemplar that `names` does not hold is left out. `sentences` holds the
 * curator's sentence for each pick.
 */
export function reason(
  rowId: string,
  { titleId, breakdown, exemplars, person, concept, surprise, loved }: RowItem,
  names: ReadonlyMap<string, string>,
  personNames: ReadonlyMap<number, string> = new Map(),
  sentences: ReadonlyMap<string, string> = new Map(),
  subjectNames: ReadonlyMap<string, string> = conceptNames,
  viewerNames: ReadonlyMap<number, string> = new Map(),
): string {
  // Before every other reason: it says why a title somebody has seen is here
  if (loved) {
    const named = (ids: readonly number[], one: string, several: string) =>
      `${new Intl.ListFormat('en-GB').format(ids.map((id) => viewerNames.get(id)!))} ${ids.length > 1 ? several : one}`;
    return `${named(loved.by, 'loves', 'love')} this, and ${named(loved.wanted, 'wants', 'want')} to see it.`;
  }
  const sentence = sentences.get(titleId);
  if (sentence) return sentence;
  const liked = exemplars.flatMap(({ titleId }) => names.get(titleId) ?? []).slice(0, params.reason_exemplars);
  // The row is about one title, so its reason names it even for a watchlist title
  if (rowId === 'because' && liked.length) return `Because you watched ${liked[0]}`;
  if (breakdown.intent > 0) return 'On your watchlist';
  const close = surprise && names.get(surprise);
  if (close) return `Not your usual, but close to ${close}`;
  const named = person && personNames.get(person.personId);
  if (named) return `${PERSON_REASONS[person.role]} ${named}`;
  if (concept) return `Because you love ${subjectNames.get(concept)}`;
  if (!liked.length) return 'Highly rated on IMDb';
  const last = liked.pop()!;
  return `Because you liked ${liked.length ? `${liked.join(', ')} and ${last}` : last}`;
}

/**
 * The rows of the date in home-board order, a title in one of them at most (SPEC §2.3 and §6.8). `date` is the
 * configured timezone's calendar day at UTC midnight, as the days of the impressions are (SPEC §6.6).
 */
export function assembleRows(given: RowsInput, date: Date): Row[] {
  // SPEC §6.6: what a favourite's row showed rests nothing, so that turning one on never moves a main row
  const input = { ...given, impressions: given.impressions.filter(({ rowId }) => !rowId || !isShelfRow(rowId)) };
  const { viewers: household, candidates } = input;
  const { cooling, decays } = rotation(input, date);
  const curator = curatorSets(input, date);
  // Only the places kept for them in For Us take a title somebody has seen
  const { lovedByOne: loves, ...rest } = input;
  const context = { ...rest, cooling, curatorPicks: curator.exempt };
  const scored = new Map(
    household.map((viewer) => [
      viewer.id,
      new Map(
        candidates.map((candidate) => {
          const titleId = candidate.imdbId;
          const { total, breakdown } = score(viewer, candidate, input, date, {
            curator: curator.fresh.has(titleId) ? 1 : 0,
            decay: decays.get(titleId),
          });
          const exemplars = viewer.taste.get(titleId)?.exemplars ?? [];
          const person = viewer.people.get(titleId)?.person;
          const concept = viewer.concepts?.get(titleId)?.loved;
          const without = {
            people: total - breakdown.people,
            concept: total - breakdown.concept,
            less: total - Math.min(0, breakdown.people) - Math.min(0, breakdown.concept) - breakdown.decay,
          };
          return [titleId, { titleId, total, without, breakdown, exemplars, person, concept }] as const;
        }),
      ),
    ]),
  );
  const of = (viewer: RowViewer, titleId: string) => scored.get(viewer.id)!.get(titleId)!;
  const ratings = new Map(candidates.map(({ imdbId, type, rating }) => [imdbId, { type, rating }]));

  // SPEC §4.5: with one viewer nothing is shared
  const together =
    household.length > 1
      ? { id: 'for-us', serves: household, item: (titleId: string) => shared(household.map((v) => of(v, titleId))) }
      : undefined;
  const apart = household.map((viewer) => ({
    id: `for-${viewer.slug}`,
    serves: [viewer],
    item: (titleId: string) => of(viewer, titleId),
  }));
  type Audience = (typeof apart)[number] | NonNullable<typeof together>;
  const may = (candidate: Candidate, { serves }: Pick<Audience, 'serves'>, own = context) =>
    eligible(candidate, { ...own, viewerIds: serves.map((viewer) => viewer.id) }, date).eligible;

  // What the household put on the TV itself takes no place here (SPEC §6.8)
  const placed = new Set(input.picked);
  // Those For Us takes a place for. They are not `placed`, so that the other rows are drawn as without them
  const claimed = new Set<string>();
  // SPEC §6.8 step 3: those not shown lately first, then by the score of who would see them
  const turns = (audience: Audience, type: Type) => {
    const today = date.toISOString().slice(0, 10);
    const lifted = { ...context, lovedByOne: loves };
    return candidates
      .flatMap((candidate) => {
        const loved = loves?.get(candidate.imdbId);
        const titleId = candidate.imdbId;
        if (!loved || candidate.type !== type || placed.has(titleId) || !may(candidate, audience, lifted)) return [];
        const shown = shownDays(input.impressions.filter((impression) => impression.titleId === titleId));
        const theirs = Math.min(...audience.serves.filter(({ id }) => loved.wanted.includes(id)).map((v) => of(v, titleId).total));
        return [{ item: { ...audience.item(titleId), loved }, last: shown.findLast((day) => day < today) ?? '', theirs }];
      })
      .sort((a, b) => a.last.localeCompare(b.last) || b.theirs - a.theirs || a.item.titleId.localeCompare(b.item.titleId));
  };
  const split = (audience: Audience) => {
    const { id, serves, item } = audience;
    const rankings = TYPES.map((type) => {
      const rowId = splitRowId(id, type);
      const ranked = candidates
        .filter((candidate) => candidate.type === type && may(candidate, audience) && !isAnothers(candidate.imdbId, serves))
        .map((candidate) => item(candidate.imdbId))
        .sort((a, b) => b.total - a.total || a.titleId.localeCompare(b.titleId));
      // What exploration ranks: no watchlist title past the cap is in it, so none is drawn past it
      const ranking = open(ranked, placed, input.library);
      // The line a title needs to reach: after decay and cooldown, before the re-rank
      const line = {
        inLine: new Set(ranking.slice(0, params.row_size).map((found) => found.titleId)),
        cutoff: ranking[params.row_size]?.total,
      };
      return { type, rowId, ranking, line };
    });
    // SPEC §6.6: one for the audience, over both its rows
    const surprise = pickSurprise({ ...context, id, serves }, rankings, ratings, date);
    return rankings.map(({ type, rowId, ranking, line }) => {
      const clusters = serves.flatMap((viewer) => viewer.clusters[type]);
      // SPEC §6.7: a title the re-rank leaves out is not placed, and stays free for the later rows
      const diverse = withOwnPicks(diversify(ranking, input.vectors, clusters, () => type, params.row_size), ranking, type, audience);
      // Exploration ignores the score, so it draws nothing a `less` holds back
      const drawable = ranking.filter(({ titleId }) => !heldBack(serves, titleId));
      let items = explore(diverse, drawable, date, rowId, (row, draw, position, drawn) =>
        placeDraw(row, draw, position, input.vectors, clusters, () => type, drawn),
      );
      if (surprise?.rowId === rowId) {
        const found = { ...surprise.item, surprise: surprise.close };
        // Into the top, as an explored title goes (SPEC §6.7), so that it is seen and logged
        const top = params.cap_top_n - 1;
        items = placeDraw(items, found, top, input.vectors, clusters, () => type).slice(0, params.row_size);
      }
      // One pushed off the end of For Us stays placed, so that no other row changes by it
      for (const { titleId } of items) placed.add(titleId);
      if (serves.length > 1) {
        const theirs = turns(audience, type);
        for (const [index, rank] of params.loved_by_one_ranks.entries()) {
          const found = theirs[index];
          // A row too short for the rank goes without
          if (!found || items.length < rank - 1) break;
          items = items.toSpliced(rank - 1, 0, found.item);
          claimed.add(found.item.titleId);
        }
      }
      return { rowId, items: items.slice(0, params.row_size).map((found) => withReason(found, line, context)), ranking, line };
    });
  };
  // SPEC §6.8 step 2: a pick that another viewer never wants stands in the row of the one it was made for
  const isAnothers = (titleId: string, serves: Audience['serves']) =>
    moved.some((pick) => pick.item.titleId === titleId && serves.some((viewer) => viewer.id !== pick.audience));
  // In the top, as a surprise is. The draws come after, and move it down by no more than their number
  const withOwnPicks = (row: readonly Scored[], ranking: readonly Scored[], type: Type, { serves }: Audience): Scored[] => {
    const theirs = moved
      .filter(({ audience }) => serves.length === 1 && audience === serves[0]!.id)
      .flatMap((pick) => ranking.find(({ titleId }) => titleId === pick.item.titleId) ?? [])
      .slice(0, params.own_row_picks);
    const keep = new Set(theirs.map(({ titleId }) => titleId));
    return theirs.reduce(
      (placing, pick) =>
        placing.slice(0, params.cap_top_n).some(({ titleId }) => titleId === pick.titleId)
          ? placing
          : placeDraw(placing, pick, params.cap_top_n - 1, input.vectors, serves[0]!.clusters[type], () => type, keep).slice(0, params.row_size),
      [...row],
    );
  };
  // What For Us took leaves a viewer's own row, and the next that no row holds close it up at the end. Last of all, so
  // that no other row is drawn without them
  const closeUp = ({ rowId, items, ranking, line }: ReturnType<typeof split>[number]): Row => {
    const kept = items.filter(({ titleId }) => !claimed.has(titleId));
    const next = ranking
      .filter(({ titleId }) => !claimed.has(titleId) && !placed.has(titleId))
      .slice(0, items.length - kept.length);
    for (const { titleId } of next) placed.add(titleId);
    return { rowId, items: [...kept, ...next.map((found) => withReason(found, line, context))] };
  };

  // SPEC §6.8 step 2: each pick is judged and scored as a title for the audience it was made for
  const picksRow = () => {
    // A row the household shares: no viewer's wish lifts a watched title into it (SPEC §6.1)
    const unlifted = { ...context, wanted: undefined };
    // Somebody has seen it: the curator's one title to show another (SPEC §7.3)
    const seenToo = { ...unlifted, lovedByOne: input.showing };
    const byId = new Map(candidates.map((candidate) => [candidate.imdbId, candidate]));
    // The row serves everyone, whoever a pick was made for (SPEC §6.1)
    const refused = (titleId: string) => household.some(({ id }) => input.never.get(id)?.has(titleId));
    // The picks that pass for the audience each was made for, best first, and those the median rule drops
    const judge = (picks: RowsInput['picks']) => {
      const made = picks.flatMap(({ titleId, viewerId, pickedAt, forOther }) => {
        // With one viewer every pick is theirs
        const audience =
          household.length === 1
            ? apart[0]
            : viewerId === null
              ? together
              : apart.find((one) => one.serves[0]!.id === viewerId);
        const candidate = byId.get(titleId);
        if (!audience || !candidate || !may(candidate, audience, forOther ? seenToo : unlifted)) return [];
        // A pick's reason is the curator's sentence, so no person is named for it
        const { total, breakdown, exemplars } = audience.item(titleId);
        const item = { titleId, total, breakdown, exemplars };
        const key = audience.serves.length > 1 ? null : audience.serves[0]!.id;
        // New on the day of the run, so that the order holds all week, or since then (SPEC §6.8 step 2)
        const fresh = !forOther && [pickedAt, date].some((day) => isNew(candidate, day.toISOString().slice(0, 10)));
        return [{ audience: key, score: undecayed(item), item, of: audience, forOther, fresh, pickedAt }];
      });
      // SPEC §7.3: the pool of an audience is everything that may be recommended to it
      const poolScores = new Map(
        [...new Map(made.map((pick) => [pick.audience, pick.of]))].map(([audience, of]) => [
          audience,
          candidates.filter((candidate) => may(candidate, of, unlifted)).map((candidate) => undecayed(of.item(candidate.imdbId))),
        ]),
      );
      // The median would judge by the engine's score what only the curator can (SPEC §7.3)
      const kept = new Set([...aboveMedian(made, poolScores), ...made.filter((pick) => pick.forOther)]);
      return {
        ranked: made
          .filter((pick) => kept.has(pick))
          .sort((a, b) => b.item.total - a.item.total || a.item.titleId.localeCompare(b.item.titleId)),
        offTaste: made.filter((pick) => !kept.has(pick)).map((pick) => pick.item.titleId),
      };
    };
    const { ranked, offTaste } = judge(input.picks.filter(({ titleId }) => !refused(titleId)));
    const newFirst = (picks: typeof ranked) => [picks.filter(({ fresh }) => fresh), picks.filter(({ fresh }) => !fresh)];
    // Made for one viewer, and another never wants it. Its own viewer's `never` fails it as any pick
    const anothers = input.picks.filter(({ titleId, viewerId }) => viewerId !== null && refused(titleId) && !placed.has(titleId));
    const moved = newFirst(judge(anothers).ranked).flat();
    // SPEC §6.8 step 2: the picks of the weeks before take the places these leave, the latest run's first
    const current = new Set(input.picks.map(({ titleId }) => titleId));
    const earlier = moved.length
      ? judge(
          input.recentPicks.filter(
            ({ titleId, forOther }) => !forOther && curator.fresh.has(titleId) && !current.has(titleId) && !refused(titleId),
          ),
        ).ranked.sort((a, b) => b.pickedAt.getTime() - a.pickedAt.getTime())
      : [];
    const itemsOf = (picks: typeof ranked) => picks.map(({ item }) => item);
    const groups = newFirst(ranked).map(itemsOf);
    const shown = new Set(open([...groups.flat(), ...itemsOf(earlier)], placed, input.library));
    const fill = itemsOf(earlier).filter((item) => shown.has(item)).slice(0, moved.length);
    // SPEC §6.7: a mixed row, the new picks and then the older ones, and no exploration (§6.6)
    const items = [...groups, fill]
      .flatMap((group) =>
        diversify(
          group.filter((item) => shown.has(item)),
          input.vectors,
          household.flatMap((viewer) => viewer.clusters.mixed),
          (item) => byId.get(item.titleId)!.type,
          params.row_size,
        ),
      )
      .slice(0, params.row_size);
    for (const { titleId } of items) placed.add(titleId);
    return { row: { rowId: 'picks', items, offTaste } satisfies Row, moved };
  };

  // SPEC §6.8 step 7: a favourite's row. Neither cooldown nor decay, so that a small one does not come and go
  const shelf = ({ rowId, viewerIds, titleIds }: Shelf, front: ReadonlySet<string>): Row => {
    const serves = household.filter((viewer) => viewerIds.includes(viewer.id));
    const rested = { ...context, cooling: new Set<string>() };
    const own = (viewer: RowViewer, titleId: string): Scored => {
      const { total, breakdown, ...item } = of(viewer, titleId);
      return { ...item, total: total - breakdown.decay, breakdown: { ...breakdown, decay: 0 } };
    };
    const ranked = (serves.length ? candidates : [])
      .filter(({ imdbId }) => titleIds.has(imdbId) && !isAnothers(imdbId, serves))
      .filter((candidate) => may(candidate, { serves }, rested))
      .map(({ imdbId }) => (serves.length > 1 ? shared(serves.map((viewer) => own(viewer, imdbId))) : own(serves[0]!, imdbId)))
      .sort((a, b) => b.total - a.total || a.titleId.localeCompare(b.titleId));
    // What the main rows show at the front does not open this one too
    const items = [...ranked.filter((item) => !front.has(item.titleId)), ...ranked.filter((item) => front.has(item.titleId))]
      .slice(0, params.row_size)
      .map(({ titleId, total, breakdown, exemplars }) => ({ titleId, total, breakdown, exemplars }));
    return { rowId, items };
  };

  // SPEC §6.8: the picks row is filled first, and still comes out after the shared rows
  const { row: picked, moved } = picksRow();
  const forUs = together ? split(together).map(({ rowId, items }) => ({ rowId, items })) : [];
  const own = apart.flatMap(split);
  const anchored = because(context, new Set([...placed, ...claimed]), date);
  for (const { titleId } of anchored.items) placed.add(titleId);
  const main = [...forUs, picked, ...own.map(closeUp), anchored];
  // Drawn once the main rows are closed up, and not `placed`, so that they move none of them
  const front = new Set([
    ...main.flatMap(({ items }) => items.slice(0, params.impression_depth).map((item) => item.titleId)),
    // Left out as the row is served. Behind the others and not gone, or a small row would be too short for it
    ...(input.picked ?? []),
  ]);
  return [...main, ...(input.shelves ?? []).map((one) => shelf(one, front))];
}
