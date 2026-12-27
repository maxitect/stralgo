import { dossierSubjects, type readTitleFacts } from '../db/dossiers.js';
import type { readStatedTastes } from '../db/tastes.js';
import { tasteAbout } from '../engine/concepts.js';
import { params } from '../engine/params.js';
import { answer, buildProfile, type ProfileInputs } from '../engine/profile.js';

type Facts = Awaited<ReturnType<typeof readTitleFacts>>;
type StatedTastes = Awaited<ReturnType<typeof readStatedTastes>>;
type Tastes = {
  people: Pick<StatedTastes['people'][number], 'viewerId' | 'name' | 'answer'>[];
  concepts: Pick<StatedTastes['concepts'][number], 'viewerId' | 'name' | 'answer' | 'concept'>[];
};
type Title = ProfileInputs['titles'][number];
type Profile = ReturnType<typeof buildProfile>;
type ViewerId = ProfileInputs['viewers'][number]['id'];
type Opinion = NonNullable<ReturnType<typeof answer>>['opinion'];
type Stated = Tastes['people'][number]['answer'];

const list = (names: string[]) => new Intl.ListFormat('en-GB').format(names);
const count = (number: number, one: string) => `${number} ${one}${number === 1 ? '' : 's'}`;

const named = (titleIds: string[], facts: Facts) =>
  titleIds
    .flatMap((titleId) => {
      const fact = facts.get(titleId);
      return fact ? [fact.year ? `${fact.name} (${fact.year})` : fact.name] : [];
    })
    .join(', ');

/** The values that several of the titles share, the most shared first, then the heaviest. */
function recurring(titleIds: string[], values: (titleId: string) => string[]) {
  const counts = new Map<string, number>();
  // The ids come heaviest first, and the sort is stable
  for (const value of titleIds.flatMap(values)) counts.set(value, (counts.get(value) ?? 0) + 1);
  return [...counts]
    .filter(([, count]) => count >= params.dossier_draft_recurring_min)
    .sort(([, a], [, b]) => b - a)
    .slice(0, params.dossier_draft_recurring_count)
    .map(([value]) => value);
}

const countryNames = new Intl.DisplayNames(['en'], { type: 'region' });

/** A sentence about one group of liked titles. TMDB's keywords are left out: they are no prose. */
function group(titleIds: string[], facts: Facts) {
  const shared = (values: (fact: NonNullable<ReturnType<Facts['get']>>) => string[]) =>
    recurring(titleIds, (titleId) => {
      const fact = facts.get(titleId);
      return fact ? values(fact) : [];
    });
  const features: [one: string, many: string, values: string[]][] = [
    ['the genre', 'the genres', shared((fact) => fact.genres)],
    ['the person', 'the people', shared((fact) => fact.people)],
    ['the country', 'the countries', shared((fact) => fact.countries).map((code) => countryNames.of(code) ?? code)],
  ];
  const found = features.flatMap(([one, many, values]) =>
    values.length ? [`${values.length > 1 ? many : one} ${values.join(', ')}`] : [],
  );
  const titles = `Around ${named(titleIds.slice(0, params.dossier_draft_group_titles), facts)}`;
  return found.length ? `${titles}, which share ${found.join('; ')}.` : `${titles}.`;
}

const paragraph = (label: string, names: string) => (names ? [`${label}: ${names}.`] : []);

const titleLine = (label: string, titleIds: string[], facts: Facts) =>
  paragraph(label, named(titleIds.slice(0, params.dossier_draft_titles), facts));

/** The titles with an answer among `opinions`, from the viewers that `agree` asks for, the latest answer first. */
function answered(titles: readonly Title[], viewerIds: ViewerId[], agree: 'every' | 'some', opinions: Opinion[]) {
  return titles
    .flatMap((title) => {
      const matching = viewerIds.map((id) => answer(title, id)).filter((one) => one && opinions.includes(one.opinion));
      if (agree === 'every' ? matching.length < viewerIds.length : !matching.length) return [];
      return [{ titleId: title.titleId, at: Math.max(...matching.map((one) => one!.updatedAt.getTime())) }];
    })
    .sort((a, b) => b.at - a.at || a.titleId.localeCompare(b.titleId))
    .map(({ titleId }) => titleId);
}

/** The people and concepts with an answer among `wanted` from the viewers that `agree` asks for, the latest first. */
function stated(tastes: Tastes, viewerIds: ViewerId[], agree: 'every' | 'some', wanted: Stated[]) {
  const all = [
    // A genre or theme reads as a common noun. A universe, studio or channel keeps its capitals
    ...tastes.concepts.map((taste) =>
      tasteAbout(taste.concept) === 'genres and themes' ? { ...taste, name: taste.name.toLowerCase() } : taste,
    ),
    ...tastes.people,
  ].filter((taste) => wanted.includes(taste.answer) && viewerIds.includes(taste.viewerId) && taste.name);
  return [...Map.groupBy(all, ({ name }) => name)]
    .filter(([, found]) => agree === 'some' || found.length >= viewerIds.length)
    .map(([name]) => name)
    .slice(0, params.dossier_draft_titles)
    .join(', ');
}

/** What the draft rests on, so that a reader knows how much to trust it. */
function basis(profile: Profile, titles: readonly Title[], tastes: Tastes, viewerIds: ViewerId[]) {
  const signals = new Set([...profile.exemplars, ...profile.antiExemplars].map(({ titleId }) => titleId));
  const watched = titles.filter((title) => signals.has(title.titleId) && (title.item || title.seen.length)).length;
  const ratings = titles.reduce((sum, title) => sum + viewerIds.filter((id) => answer(title, id)).length, 0);
  const about = [...tastes.people, ...tastes.concepts].filter((taste) => viewerIds.includes(taste.viewerId)).length;
  const sentence = `It rests on ${list([
    `${count(watched, 'title')} watched`,
    count(ratings, 'rating'),
    `${count(about, 'answer')} about people and kinds of title`,
  ])}.`;
  return ratings < params.setup_ratings_enough * viewerIds.length ? `${sentence} That is little, so read it as a first guess.` : sentence;
}

/** The paragraphs of one dossier, the least telling last, cut to the length cap. */
function write(intro: string, empty: string, paragraphs: string[]) {
  if (!paragraphs.length) return empty;
  const kept = [...paragraphs];
  const text = () => [intro, ...kept].join('\n\n');
  while (text().length > params.dossier_max_chars) kept.pop();
  return text();
}

/** What the watch history and the profile say: the lists and the taste groups. */
function history(profile: Profile, spoken: Set<string>, alone: (titleId: string) => boolean, facts: Facts) {
  // A title saved and never played is an intention, not a liking
  const liked = profile.exemplars
    .filter(({ kind, titleId }) => kind !== 'watchlist' && !spoken.has(titleId))
    .map(({ titleId }) => titleId);
  const against = (early: boolean) =>
    profile.antiExemplars
      .filter(({ kind, titleId }) => (kind === 'dropped_early') === early && !spoken.has(titleId))
      .map(({ titleId }) => titleId);

  const weights = new Map(profile.exemplars.map(({ titleId, weight }) => [titleId, weight]));
  const likedIds = new Set(liked);
  const total = (titleIds: string[]) => titleIds.reduce((sum, titleId) => sum + weights.get(titleId)!, 0);
  const groups = profile.clusters
    .map((cluster) =>
      cluster.titleIds
        .filter((titleId) => likedIds.has(titleId))
        .sort((a, b) => weights.get(b)! - weights.get(a)! || a.localeCompare(b)),
    )
    // A group too small to share anything says nothing that the lists above do not
    .filter((titleIds) => titleIds.length >= params.dossier_draft_recurring_min)
    .sort((a, b) => total(b) - total(a));

  return {
    lists: [
      ...titleLine('Liked, and watched without the others', liked.filter(alone), facts),
      ...titleLine('Liked most', liked, facts),
      ...titleLine('Started and dropped early', against(true), facts),
      ...titleLine('Did not take to', against(false), facts),
    ],
    groups: groups.length
      ? [
          groups.length > 1
            ? 'The liked titles fall into loose groups by similarity. They overlap, so read them together as one taste.'
            : 'What a group of the liked titles has in common.',
          ...groups.map((titleIds) => group(titleIds, facts)),
        ]
      : [],
  };
}

/** The first dossier of each subject, from the profiles and the answers on a date (SPEC §7.4). */
export function draftDossiers(inputs: ProfileInputs, facts: Facts, today: Date, tastes: Tastes = { people: [], concepts: [] }) {
  const { viewers, titles } = inputs;
  const ids = viewers.map(({ id }) => id);
  const everyone = ({ audience }: Title) =>
    !!audience && audience.source !== 'guess' && ids.every((id) => audience.viewerIds.includes(id));
  // The shared profile is the history that is confirmed to be everyone's: one viewer's answers are not the household's
  const together = titles.filter(everyone).map((title) => ({
    ...title,
    opinions: [],
    seen: ids.every((id) => title.seen.some((mark) => mark.viewerId === id)) ? title.seen : [],
  }));
  const audiences = new Map(titles.map(({ titleId, audience }) => [titleId, audience]));

  return dossierSubjects([...viewers]).map(({ viewerId, name }) => {
    const of = viewerId === null ? ids : [viewerId];
    const shared = viewerId === null;
    const profile = shared
      ? buildProfile(viewers[0]!, { ...inputs, titles: together }, today)
      : buildProfile({ id: viewerId }, inputs, today);
    const alone = (titleId: string) => {
      const audience = audiences.get(titleId);
      return (
        !shared &&
        viewers.length > 1 &&
        audience?.source !== 'guess' &&
        audience?.viewerIds.length === 1 &&
        audience.viewerIds[0] === viewerId
      );
    };
    const favourites = answered(titles, of, 'every', ['favourite']);
    const lovedTitles = shared ? answered(titles, of, 'every', ['favourite', 'loved', 'liked']) : favourites;
    const loved = shared ? [] : answered(titles, of, 'every', ['loved']);
    const disliked = answered(titles, of, 'some', ['disliked']);
    const unwanted = answered(titles, of, 'some', ['not_interested']);
    const wanted = answered(titles, of, shared ? 'every' : 'some', ['interested']);
    // Named by their own answer, so not again among what the history suggests
    const spoken = new Set([...disliked, ...unwanted, ...wanted]);
    const { lists, groups } = history(profile, spoken, alone, facts);

    const paragraphs = [
      ...paragraph(shared ? 'Never, for at least one of them' : 'Never', stated(tastes, of, 'some', ['never'])),
      ...paragraph(shared ? 'Rarely, for at least one of them' : 'Only rarely', stated(tastes, of, 'some', ['less'])),
      // Together, a favourite of one and a love of the other are both a love
      ...(shared ? [] : paragraph('Favourites of all time', stated(tastes, of, 'every', ['favourite']))),
      ...paragraph(shared ? 'All of them love' : 'Loves', stated(tastes, of, 'every', shared ? ['favourite', 'love'] : ['love'])),
      ...titleLine(shared ? 'Each of them said they liked' : 'All-time favourites', lovedTitles, facts),
      ...titleLine('Said they loved', loved, facts),
      ...titleLine(shared ? 'At least one of them did not like' : 'Said they did not like', disliked, facts),
      ...titleLine('Does not want to watch', unwanted, facts),
      ...lists,
      ...groups,
    ];
    const from = shared
      ? `What ${name} like together, from their answers and what they have all watched.`
      : `What ${name} likes, from their answers and the watch history.`;
    const body = write(
      `${from} ${basis(profile, shared ? together : titles, tastes, of)}`,
      shared ? `Nothing in the history yet says what ${name} like together.` : `Nothing in the history yet says what ${name} likes.`,
      paragraphs,
    );
    return { viewerId, body };
  });
}
