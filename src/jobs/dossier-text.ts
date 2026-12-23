import { dossierSubjects, type readTitleFacts } from '../db/dossiers.js';
import { params } from '../engine/params.js';
import { buildProfile, type ProfileInputs } from '../engine/profile.js';

type Facts = Awaited<ReturnType<typeof readTitleFacts>>;
type Title = ProfileInputs['titles'][number];
type Profile = ReturnType<typeof buildProfile>;

const list = (names: string[]) => names.join(', ');

const named = (titleIds: string[], facts: Facts) =>
  list(
    titleIds.flatMap((titleId) => {
      const fact = facts.get(titleId);
      return fact ? [fact.year ? `${fact.name} (${fact.year})` : fact.name] : [];
    }),
  );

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

function group(titleIds: string[], facts: Facts) {
  const shared = (values: (fact: NonNullable<ReturnType<Facts['get']>>) => string[]) =>
    recurring(titleIds, (titleId) => {
      const fact = facts.get(titleId);
      return fact ? values(fact) : [];
    });
  const features: [string, string[]][] = [
    ['Genres', shared((fact) => fact.genres)],
    ['Keywords', shared((fact) => fact.keywords)],
    ['People', shared((fact) => fact.people)],
    ['Countries', shared((fact) => fact.countries).map((code) => countryNames.of(code) ?? code)],
  ];
  return [
    `- Around ${named(titleIds.slice(0, params.dossier_draft_group_titles), facts)}.`,
    ...features.flatMap(([label, values]) => (values.length ? [`${label}: ${list(values)}.`] : [])),
  ].join(' ');
}

/** The paragraphs of one dossier, the least telling last, cut to the length cap. */
function write(intro: string, empty: string, profile: Profile, alone: (titleId: string) => boolean, facts: Facts) {
  // A title saved and never played is an intention, not a liking
  const liked = profile.exemplars.filter(({ kind }) => kind !== 'watchlist').map(({ titleId }) => titleId);
  const against = (early: boolean) =>
    profile.antiExemplars.filter(({ kind }) => (kind === 'dropped_early') === early).map(({ titleId }) => titleId);
  const paragraph = (label: string, titleIds: string[]) =>
    titleIds.length ? [`${label}: ${named(titleIds.slice(0, params.dossier_draft_titles), facts)}.`] : [];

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

  const paragraphs = [
    ...paragraph('Liked, and watched without the others', liked.filter(alone)),
    ...paragraph('Liked most', liked),
    ...paragraph('Started and dropped early', against(true)),
    ...paragraph('Did not take to', against(false)),
  ];
  if (groups.length) {
    paragraphs.push(
      groups.length > 1
        ? 'Loose groups of the liked titles by similarity. They overlap, so read them together as one taste.'
        : 'What a group of the liked titles has in common.',
      ...groups.map((titleIds) => group(titleIds, facts)),
    );
  }
  if (!paragraphs.length) return empty;

  const text = () => [intro, ...paragraphs].join('\n\n');
  while (text().length > params.dossier_max_chars) paragraphs.pop();
  return text();
}

/** The first dossier of each subject, from the profiles on a date (SPEC §7.4). */
export function draftDossiers(inputs: ProfileInputs, facts: Facts, today: Date) {
  const { viewers } = inputs;
  const everyone = ({ audience }: Title) =>
    !!audience && audience.source !== 'guess' && viewers.every(({ id }) => audience.viewerIds.includes(id));
  // The shared profile is any viewer's, over the titles that are confirmed to be everyone's
  const shared = () => ({
    ...inputs,
    titles: inputs.titles.filter(everyone).map((title) => ({
      ...title,
      seen: viewers.every(({ id }) => title.seen.some((mark) => mark.viewerId === id)) ? title.seen : [],
    })),
  });
  const audiences = new Map(inputs.titles.map(({ titleId, audience }) => [titleId, audience]));

  return dossierSubjects([...viewers]).map(({ viewerId, name }) => {
    if (viewerId === null) {
      const body = write(
        `What ${name} like together, from what they have all watched.`,
        `Nothing in the history yet says what ${name} like together.`,
        buildProfile(viewers[0]!, shared(), today),
        () => false,
        facts,
      );
      return { viewerId, body };
    }
    const alone = (titleId: string) => {
      const audience = audiences.get(titleId);
      return (
        viewers.length > 1 &&
        audience?.source !== 'guess' &&
        audience?.viewerIds.length === 1 &&
        audience.viewerIds[0] === viewerId
      );
    };
    const body = write(
      `What ${name} likes, from the watch history so far.`,
      `Nothing in the history yet says what ${name} likes.`,
      buildProfile({ id: viewerId }, inputs, today),
      alone,
      facts,
    );
    return { viewerId, body };
  });
}
