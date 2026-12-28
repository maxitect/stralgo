import { dossierSubjects } from '../db/dossiers.js';
import type { readTitleCards } from '../db/opinions.js';
import type { tasteAbout } from '../engine/concepts.js';
import type { conceptTastes, personTastes, tasteDossiers, titleOpinions } from '../db/schema/index.js';
import { engagement, hasPlayed, isMarked } from '../engine/engagement.js';
import { params } from '../engine/params.js';
import { answer, outplayed, type ProfileInputs } from '../engine/profile.js';
import { nobodyWatched } from '../engine/seen.js';

type Version = typeof tasteDossiers.$inferSelect;
type Title = ProfileInputs['titles'][number];
type Opinion = (typeof titleOpinions.$inferSelect)['opinion'];
type Taste = (typeof personTastes.$inferSelect | typeof conceptTastes.$inferSelect)['answer'];

export type DossierData = {
  profiles: ProfileInputs;
  cards: Awaited<ReturnType<typeof readTitleCards>>;
  /** Every answer of the active viewers about a person, a genre or a theme. */
  tastes: readonly { viewerId: number; answer: Taste; name: string; about: 'people' | ReturnType<typeof tasteAbout> }[];
  /** The titles dismissed as "not for us". */
  dismissedForUs: ReadonlySet<string>;
  /** Every version of every dossier, the newest of each first. */
  versions: readonly Version[];
};

/** What the evidence says of a title: only the first two, and for a household only if they agree, support a point. */
export const sides = ['liked', 'against', 'wanted', 'differ', 'unsure'] as const;
export type Side = (typeof sides)[number];

/** The list of the reply where a title may stand as evidence. The job checks it, so the input says it. */
const sideMarks: Record<Side, string> = {
  liked: 'works',
  against: 'fails',
  differ: 'exceptions',
  wanted: 'guesses',
  unsure: 'guesses',
};

const ANSWERS: [Opinion, string][] = [
  ['favourite', 'all-time favourite'],
  ['loved', 'loved it'],
  ['liked', 'liked it'],
  ['fine', 'it was fine'],
  ['disliked', "didn't like it"],
  ['interested', 'want to watch'],
  ['not_interested', "don't want to"],
  ['skip', "don't know it"],
];
const answerWords = new Map(ANSWERS);
const answerSides: Record<Opinion, Side> = {
  favourite: 'liked',
  loved: 'liked',
  liked: 'liked',
  fine: 'unsure',
  disliked: 'against',
  interested: 'wanted',
  not_interested: 'against',
  skip: 'unsure',
};

const TASTES: Taste[] = ['favourite', 'love', 'fine', 'less', 'never', 'skip'];
const tasteWords: Record<Taste, string> = {
  favourite: 'all-time favourite',
  love: 'love',
  fine: 'fine',
  less: 'less',
  never: 'never',
  skip: "don't know",
};

const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim();
const withoutHeadings = (text: string) => text.replace(/^(\s*)#/gm, '$1\\#');
const isoDay = (date: Date) => date.toISOString().slice(0, 10);

const LIKED_KINDS = new Set(['watched', 'rewatched', 'completed', 'committed']);
const DROPPED_KINDS = new Set(['dropped_early', 'abandoned', 'sampled']);

/** The library item's kind of watch, none for a title only saved. */
function watchKind(title: Title, today: Date) {
  const { item, snapshots, episodes } = title;
  if (!item || nobodyWatched(title)) return undefined;
  const { kind } = engagement(item, snapshots, episodes, today);
  // A removed item never played reads as in progress, and is neither a watch nor a drop
  return kind === 'watchlist' || kind === 'looked' || (item.removed && !hasPlayed(item) && !item.watched) ? undefined : kind;
}

const kindSide = (kind: string | undefined, seenElsewhere: boolean): Side =>
  kind && LIKED_KINDS.has(kind) ? 'liked' : kind && DROPPED_KINDS.has(kind) ? 'against' : seenElsewhere ? 'liked' : 'unsure';

/**
 * Everything the refresh of one dossier is told (SPEC §7.4), and what each title it names by reference stands for.
 * `today` is the calendar day in the configured timezone, at midnight UTC. `viewerId` is null for the household.
 */
export function composeDossierInput(data: DossierData, viewerId: number | null, today: Date) {
  const { profiles, cards } = data;
  const { viewers } = profiles;
  const members = viewerId === null ? viewers : viewers.filter(({ id }) => id === viewerId);
  const subject = dossierSubjects([...viewers]).find((one) => one.viewerId === viewerId);
  if (!subject) throw new Error('No such dossier');
  const shared = viewerId === null;
  const slugs = (ids: readonly number[]) => viewers.filter(({ id }) => ids.includes(id)).map(({ slug }) => slug);
  const newest = (a: { at: number; titleId: string }, b: { at: number; titleId: string }) =>
    b.at - a.at || a.titleId.localeCompare(b.titleId);

  const answered = profiles.titles
    .flatMap((title) => {
      const given = members.flatMap(({ id }) => {
        const found = title.opinions?.find((one) => one.viewerId === id);
        return found ? [{ id, ...found }] : [];
      });
      const dismissed = shared && data.dismissedForUs.has(title.titleId);
      if (!given.length && !dismissed) return [];
      const heading = shared
        ? [
            ...given.map(({ id, opinion }) => `${slugs([id])[0]}: ${answerWords.get(opinion)}`),
            ...(dismissed ? ['dismissed as not for them together'] : []),
          ].join('; ')
        : answerWords.get(given[0]!.opinion)!;
      const at = Math.max(0, ...given.map((one) => one.updatedAt.getTime()));
      return [{ titleId: title.titleId, heading, skipped: !dismissed && given.every((one) => one.opinion === 'skip'), at }];
    })
    .sort(newest);

  // Watches nobody has confirmed stand in a viewer's input as guesses, and in the household's not at all
  const confirmed = ({ audience }: Title) => (audience && audience.source !== 'guess' ? audience.viewerIds : undefined);
  const together = (title: Title) =>
    members.every(({ id }) => confirmed(title)?.includes(id) || title.seen.some((mark) => mark.viewerId === id));
  const theirs = (title: Title) => viewers.length === 1 || !!confirmed(title)?.includes(viewerId!);

  const watched = profiles.titles
    .flatMap((title) => {
      const kind = watchKind(title, today);
      const seen = members.every(({ id }) => title.seen.some((mark) => mark.viewerId === id));
      if (!kind && !seen) return [];
      if (shared ? !together(title) : !seen && !theirs(title) && confirmed(title)) return [];
      const mine = shared || seen || theirs(title);
      const audience = confirmed(title)
        ? slugs(confirmed(title)!).join(' and ')
        : title.audience
          ? `${slugs(title.audience.viewerIds).join(' and ')} (a guess)`
          : 'who watched is not confirmed';
      const how = kind ? kind.replaceAll('_', ' ') : 'seen outside Stremio';
      const played = title.item?.lastWatched ?? title.item?.mtime;
      return [
        {
          titleId: title.titleId,
          text: viewers.length === 1 ? how : `${how}, ${kind || !seen ? audience : slugs(members.map(({ id }) => id)).join(' and ')}`,
          side: mine ? kindSide(kind, seen) : ('unsure' as const),
          // A mark sorts as old: its day is not the day of a watch
          at: title.item && isMarked(title.item, title.snapshots) ? 0 : (played?.getTime() ?? 0),
        },
      ];
    })
    .sort(newest);
  const watchedSides = new Map(watched.map(({ titleId, side }) => [titleId, side]));
  const byId = new Map(profiles.titles.map((title) => [title.titleId, title]));

  /** A viewer's own word beats what their watch shows, unless a later play outdates it. */
  function sideFor(titleId: string): Side {
    const title = byId.get(titleId)!;
    const fromWatch = watchedSides.get(titleId) ?? 'unsure';
    const own = members.flatMap(({ id }) => {
      const said = answer(title, id);
      return said && !outplayed(title, id, viewers.length, today) ? [answerSides[said.opinion]] : [];
    });
    if (!shared) return own[0] ?? (fromWatch === 'unsure' && title.seen.some((mark) => mark.viewerId === viewerId) ? 'liked' : fromWatch);
    const liked = own.filter((side) => side === 'liked').length;
    const against = own.filter((side) => side === 'against').length + Number(data.dismissedForUs.has(titleId));
    if (liked && against) return 'differ';
    // One viewer's word is not the household's: it takes two, or a watch together that nobody speaks against
    if (against >= 2 || data.dismissedForUs.has(titleId) || (!liked && fromWatch === 'against')) return 'against';
    if (liked >= 2 || (!against && fromWatch === 'liked')) return 'liked';
    return own.length && own.every((side) => side === 'wanted') ? 'wanted' : 'unsure';
  }

  const tastes = members.flatMap(({ id, slug }) =>
    TASTES.flatMap((said) =>
      (['people', 'genres and themes', 'universes, studios and channels'] as const).flatMap((about) => {
        const names = data.tastes
          .filter((one) => one.viewerId === id && one.answer === said && one.about === about)
          .map(({ name }) => oneLine(name));
        const who = shared ? `${slug}, ` : '';
        return names.length ? [`- ${who}${tasteWords[said]}, ${about}: ${names.join('; ')}`] : [];
      }),
    ),
  );

  const history = data.versions.filter((version) => version.viewerId === viewerId);
  const [current] = history;
  // A person's word is a manual version that changed the text, not only the notes
  const remarks = history
    .filter((version, index) => version.source === 'manual' && version.body !== history[index + 1]?.body)
    .slice(0, params.dossier_refresh_remarks)
    .reverse();

  function assemble(caps: { skips: number; answers: number; watched: number }) {
    const listed = new Map<string, { ref: string; label: string; name: string; side: Side }>();
    const line = (titleId: string) => {
      const card = cards.get(titleId);
      // The message reaches the log and `job_runs`, so it names no title
      if (!card) throw new Error('The input names a title it has no details for');
      const name = oneLine(card.name);
      let entry = listed.get(titleId);
      if (!entry) {
        const label = card.year ? `${name} (${card.year})` : name;
        entry = { ref: `t${listed.size + 1}`, label, name, side: sideFor(titleId) };
        listed.set(titleId, entry);
      }
      const genres = card.genres.length ? `; ${card.genres.join(', ')}` : '';
      return `${entry.ref} ${sideMarks[entry.side]} | ${name} (${card.year ?? 'year unknown'}, ${card.type}${genres})`;
    };
    const capped = <Item,>(items: Item[], cap: number, render: (item: Item) => string) => [
      ...items.slice(0, cap).map(render),
      ...(items.length > cap ? [`(${items.length - cap} more, not listed)`] : []),
    ];
    const section = (heading: string, lines: readonly string[]) =>
      [`## ${heading}`, '', ...(lines.length ? lines : ['None.'])].join('\n');

    const order = ANSWERS.map(([, words]) => words);
    const rank = (heading: string) => (order.includes(heading) ? order.indexOf(heading) : order.length);
    const groups = [...Map.groupBy(answered, ({ heading }) => heading)].sort(
      ([a], [b]) => rank(a) - rank(b) || a.localeCompare(b),
    );

    const markdown = `${[
      ['# Dossier input', '', `Subject: ${shared ? `the shared taste of ${viewers.map(({ slug }) => slug).join(' and ')}` : subject!.slug}`, `Date: ${isoDay(today)}`].join('\n'),
      section("The household's notes", current?.householdNotes ? [withoutHeadings(current.householdNotes)] : []),
      section(
        'What a person wrote',
        remarks.map((version) =>
          [`### Version ${version.version}, ${isoDay(version.createdAt)}${version.note ? `: ${oneLine(version.note)}` : ''}`, withoutHeadings(version.body)].join('\n'),
        ),
      ),
      section('The current dossier', current ? [withoutHeadings(current.body)] : []),
      section(
        shared ? 'Answers on titles, grouped by what each said' : 'Answers on titles',
        groups.flatMap(([heading, items]) => [
          `### ${heading}`,
          ...capped(items, items.every((one) => one.skipped) ? caps.skips : caps.answers, (one) => line(one.titleId)),
        ]),
      ),
      section('Said about people, genres and themes', tastes),
      section(
        shared ? 'Watched together' : 'Watched, finished and dropped',
        capped(watched, caps.watched, (one) => `${line(one.titleId)}: ${one.text}`),
      ),
    ].join('\n\n')}\n`;
    return { markdown, titles: new Map([...listed.values()].map(({ ref, ...title }) => [ref, title])) };
  }

  // Over the limit, the titles they do not know go first, then the older watches, then the older answers
  const caps = { skips: answered.length, answers: answered.length, watched: watched.length };
  let input = assemble(caps);
  for (const key of ['skips', 'watched', 'answers'] as const) {
    while (input.markdown.length > params.dossier_refresh_max_input_chars && caps[key] > 0) {
      caps[key] = Math.floor(caps[key] * 0.8);
      input = assemble(caps);
    }
  }
  if (input.markdown.length > params.dossier_refresh_max_input_chars) throw new Error('The input is over its limit');
  return { ...input, answers: answered.length };
}
