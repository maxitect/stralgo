import { eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import type { configSchema } from '../config.js';
import { loadSettings } from '../db/settings.js';
import { dayIn, localDate } from '../day.js';
import { picksSince, turnedDownAnswers } from '../db/curator.js';
import { readDismissals } from '../db/dismissals.js';
import { dossierSubjects, readDossiers } from '../db/dossiers.js';
import type { HouseholdDb } from '../db/index.js';
import { latestSucceededRun } from '../db/latest-run.js';
import { loadProfileInputs } from '../db/profile-inputs.js';
import { readStatedTastes } from '../db/tastes.js';
import { recommendationItems, type personTastes, type tasteDossiers, titles } from '../db/schema/index.js';
import { tasteAbout } from '../engine/concepts.js';
import { engagement, hasPlayed, isMarked } from '../engine/engagement.js';
import { params } from '../engine/params.js';
import { buildProfile, type ProfileInputs } from '../engine/profile.js';
import { readShareable, type Shareable } from './curator-share.js';
import { nobodyWatched } from '../engine/seen.js';

type Title = Pick<typeof titles.$inferSelect, 'imdbId' | 'name' | 'type' | 'releaseDate'>;
/** A title and the date it was picked or dismissed, the latter for the viewers together alone or not. */
type Dated = { titleId: Title['imdbId']; date: Date; forUs?: boolean };

export type BriefInput = {
  config: Pick<z.infer<typeof configSchema>, 'region' | 'language' | 'timezone'>;
  profiles: ProfileInputs;
  /** Every title any list below names. */
  titles: readonly Title[];
  /** The current dossier of each subject. The shared one has no viewer. */
  dossiers: readonly (Pick<typeof tasteDossiers.$inferSelect, 'viewerId' | 'body'> &
    Partial<Pick<typeof tasteDossiers.$inferSelect, 'householdNotes'>>)[];
  /** The items of the latest successful recommendation run. */
  run: readonly Pick<typeof recommendationItems.$inferSelect, 'rowId' | 'rank' | 'titleId'>[];
  picks: readonly Dated[];
  dismissals: readonly Dated[];
  /** What the viewers said about people and concepts (SPEC §8.3), the latest first. */
  tastes: readonly (Pick<typeof personTastes.$inferSelect, 'viewerId' | 'answer'> & {
    name: string;
    about: ReturnType<typeof tasteAbout> | 'people';
  })[];
  /** The titles of which one may be chosen to show to another, by `readShareable`. */
  share?: readonly Shareable[];
};

// What the curator hears, the binding answer first
const HEARD = ['never', 'favourite', 'love', 'less'] as const;
const ABOUT = ['genres and themes', 'universes, studios and channels', 'people'] as const;

const DAY_MS = 86_400_000;

// The kinds that come from a viewer's own answer (SPEC §5.1) do not read as words
const kindLabels: Partial<Record<string, string>> = { favourite: 'all-time favourite', opinion: 'their own answer' };

// Whole days, so that the hour of a play does not move it across a window. Both dates carry their day in UTC
const daysAgo = (date: Date, today: Date) => Math.floor(today.getTime() / DAY_MS) - Math.floor(date.getTime() / DAY_MS);
const within = (date: Date, today: Date, days: number) => daysAgo(date, today) >= 0 && daysAgo(date, today) <= days;
const isoDay = (date: Date) => date.toISOString().slice(0, 10);

// Names and dossiers come from outside: neither may start a line or a section of the brief
const oneLine = (text: string) => text.replace(/\s+/g, ' ').trim();
const withoutHeadings = (text: string) => text.replace(/^(\s*)#/gm, '$1\\#');

const section = (heading: string, lines: readonly string[]) => [`## ${heading}`, '', ...(lines.length ? lines : ['None.'])].join('\n');

/**
 * The brief with the number of titles or dossiers in each section (SPEC §7.2 step 1). `today` is the calendar day in
 * the configured timezone, at midnight UTC.
 */
export function composeBrief(input: BriefInput, today: Date) {
  const { config, profiles, run } = input;
  const { viewers } = profiles;
  const shared = viewers.length > 1;
  const local = (instant: Date) => localDate(config.timezone, instant);
  const known = new Map(input.titles.map((title) => [title.imdbId, title]));
  const line = (titleId: string) => {
    const title = known.get(titleId);
    // The message reaches the log and `job_runs`, so it names no title
    if (!title) throw new Error('The brief names a title it has no details for');
    return `- ${oneLine(title.name)} (${title.releaseDate?.slice(0, 4) ?? 'year unknown'}, ${title.type}, ${titleId})`;
  };
  const words = (kind: string) => kindLabels[kind] ?? kind.replaceAll('_', ' ');

  const header = [
    '# Curator brief',
    '',
    `Date: ${isoDay(today)}`,
    `Region: ${config.region}`,
    `Language: ${config.language}`,
    `Audiences: ${[...viewers.map(({ slug }) => slug), ...(shared ? ['us'] : [])].join(', ')}`,
  ].join('\n');

  // A viewer must have a dossier, the household need not
  const dossiers = dossierSubjects([...viewers]).flatMap(({ viewerId, slug }) => {
    const current = input.dossiers.find((one) => one.viewerId === viewerId);
    const body = current?.body.trim();
    if (!body && viewerId !== null) throw new Error(`No taste dossier for ${slug}`);
    // What only people write stands first (SPEC §7.4)
    const notes = current?.householdNotes?.trim();
    const text = notes ? `The household's own notes, which come before all else and stay out of a revised dossier:\n${notes}\n\n${body}` : body;
    return body ? [{ subject: viewerId === null ? 'us' : slug, body: withoutHeadings(text!) }] : [];
  });

  const audienceOf = ({ audience }: ProfileInputs['titles'][number]) => {
    if (!shared) return viewers[0]!.slug;
    if (!audience) return 'unlabelled';
    const slugs = viewers.filter(({ id }) => audience.viewerIds.includes(id)).map(({ slug }) => slug);
    return `${slugs.join(' and ')}${audience.source === 'guess' ? ' (a guess)' : ''}`;
  };
  const watches = profiles.titles
    .flatMap((title) => {
      const { item } = title;
      if (!item || nobodyWatched(title)) return [];
      const { kind } = engagement(item, title.snapshots, title.episodes, today);
      // A removed item never played reads as in progress, and is neither a watch nor a drop
      // A mark is no recent watch
      if (kind === 'watchlist' || kind === 'looked' || isMarked(item, title.snapshots) || (item.removed && !hasPlayed(item) && !item.watched)) return [];
      const played = item.lastWatched ?? item.mtime;
      if (!within(local(played), today, params.curator_brief_days)) return [];
      return [{ titleId: title.titleId, played, text: `${line(title.titleId)}: ${words(kind)}, ${audienceOf(title)}` }];
    })
    .sort((a, b) => b.played.getTime() - a.played.getTime() || a.titleId.localeCompare(b.titleId));

  const exemplars = viewers.map((viewer) => ({
    slug: viewer.slug,
    lines: buildProfile(viewer, profiles, today)
      .exemplars.slice(0, params.curator_brief_exemplars)
      .map(({ titleId, kind }) => `${line(titleId)}: ${words(kind)}`),
  }));

  const rows = [...Map.groupBy(run, ({ rowId }) => rowId)]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([rowId, items]) => ({ rowId, items: [...items].sort((a, b) => a.rank - b.rank) }));
  const rowsSection = (depth: number) => {
    const cut = rows.some(({ items }) => items.length > depth);
    const lines = rows.flatMap(({ rowId, items }) => [
      `### ${rowId}`,
      ...items.slice(0, depth).map(({ titleId }) => line(titleId)),
    ]);
    if (cut) lines.unshift(`The first ${depth} of each row.`);
    return section('Titles already in the rows', lines);
  };

  const inWindow = ({ date }: Dated) => within(local(date), today, params.curator_brief_weeks * 7);
  // An evening on the Rate page can turn down hundreds of titles. Picks are few, and all of them stay
  // One viewer shares no row, so "not for us" says nothing
  const said = input.dismissals.filter((dismissal) => inWindow(dismissal) && (shared || !dismissal.forUs));
  // One line for a title: a viewer's answer says more than "not for us", so it is set last and keeps its own date
  const byTitle = new Map(
    [...said].sort((a, b) => Number(!a.forUs) - Number(!b.forUs)).map((dismissal) => [dismissal.titleId, dismissal]),
  );
  const dismissals = [...byTitle.values()].sort((a, b) => b.date.getTime() - a.date.getTime() || a.titleId.localeCompare(b.titleId));
  const listed = dismissals.slice(0, params.curator_brief_dismissed);
  const unlisted = dismissals.length - listed.length;
  const recent = [
    ...input.picks.filter(inWindow).map((pick) => ({ ...pick, verb: 'picked' })),
    ...listed.map((dismissal) => ({ ...dismissal, verb: dismissal.forUs ? 'dismissed for us' : 'dismissed' })),
  ]
    .map((one) => ({ ...one, date: local(one.date) }))
    .sort((a, b) => b.date.getTime() - a.date.getTime() || a.titleId.localeCompare(b.titleId) || a.verb.localeCompare(b.verb))
    .map(({ titleId, date, verb }) => `${line(titleId)}: ${verb} ${isoDay(date)}`);

  // The latest of each list. A `never` is binding, so those lists are cut last
  const tastes = (nevers: number) =>
    viewers.flatMap(({ id, slug }) => {
      const list = (label: string, most: number, holds: (one: BriefInput['tastes'][number]) => boolean) =>
        ABOUT.flatMap((about) => {
          const said = [...new Set(input.tastes.filter((one) => one.about === about && holds(one)).map(({ name }) => oneLine(name)))];
          const more = said.length - most;
          const names = said.slice(0, most).join('; ');
          return said.length ? [`- ${label}, ${about}: ${names}${more > 0 ? ` (and ${more} more)` : ''}`] : [];
        });
      const lines = [
        ...HEARD.flatMap((answer) =>
          list(
            kindLabels[answer] ?? answer,
            answer === 'never' ? nevers : params.curator_brief_tastes,
            (one) => one.viewerId === id && one.answer === answer,
          ),
        ),
        // What sends a pick for this viewer to their own row alone (SPEC §7.2)
        ...list('never, of the others', nevers, (one) => one.viewerId !== id && one.answer === 'never'),
      ];
      return lines.length ? [[`### ${slug}`, ...lines].join('\n')] : [];
    });

  const share = (input.share ?? []).map(
    ({ titleId, by, to }) =>
      `${line(titleId)}: ${by.map(({ slug, opinion }) => `${slug}, ${words(opinion === 'loved' ? 'loved it' : opinion)}`).join('; ')}. Not seen by ${to.join(' and ')}`,
  );

  let nevers = Math.max(params.curator_brief_tastes, input.tastes.length);
  const assemble = (depth: number) =>
    `${[
      header,
      ...dossiers.map(({ subject, body }) => section(`Taste dossier: ${subject}`, [body])),
      section('Said about people, genres and themes', input.tastes.length ? [tastes(nevers).join('\n\n')] : []),
      section(`Watched and dropped in the last ${params.curator_brief_days} days`, watches.map(({ text }) => text)),
      ...exemplars.map(({ slug, lines }) => section(`Top ${params.curator_brief_exemplars} exemplars: ${slug}`, lines)),
      share.length ? section('Worth showing the other', share) : 'No title is listed to show another this week.',
      rowsSection(depth),
      section(`Picked or dismissed in the last ${params.curator_brief_weeks} weeks`, [
        ...(unlisted
          ? [`The ${listed.length} latest dismissals. ${unlisted} more are not listed, and a pick of one may be refused.`]
          : []),
        ...recent,
      ]),
    ].join('\n\n')}\n`;

  // Every row keeps its first title, however long the rest is
  let depth = Math.max(1, ...rows.map(({ items }) => items.length));
  while (depth > 1 && assemble(depth).length > params.curator_brief_max_chars) depth -= 1;
  while (nevers > params.curator_brief_tastes && assemble(depth).length > params.curator_brief_max_chars) nevers -= 1;

  return {
    markdown: assemble(depth),
    counts: {
      dossiers: dossiers.length,
      watches: watches.length,
      exemplars: exemplars.reduce((total, { lines }) => total + lines.length, 0),
      rows: rows.reduce((total, { items }) => total + Math.min(depth, items.length), 0),
      recent: recent.length,
      tastes: input.tastes.length,
      shareable: share.length,
    },
  };
}

/** Everything the curator's agent needs to know about the household, as Markdown. */
export const buildBrief = (input: BriefInput, today: Date) => composeBrief(input, today).markdown;

export function parseBriefArgs(args: string[]): string | undefined {
  const [, date] = z
    .union([z.tuple([]), z.tuple([z.literal('--date'), z.iso.date()])], { error: 'Usage: curator-brief [--date YYYY-MM-DD]' })
    .parse(args);
  return date;
}

async function loadBriefInput(db: HouseholdDb, date: string | undefined): Promise<BriefInput> {
  const profiles = await loadProfileInputs(db);
  const latest = await latestSucceededRun(db);
  const run = latest
    ? await db.select().from(recommendationItems).where(eq(recommendationItems.runId, latest.id))
    : [];
  // Newest first within a subject
  const versions = Map.groupBy(await readDossiers(db), ({ viewerId }) => viewerId);
  const config = await loadSettings(db);
  // A day more than the window, since its first day starts before midnight UTC east of Greenwich. The builder cuts
  const since = new Date(date ?? dayIn(config.timezone, new Date()));
  since.setUTCDate(since.getUTCDate() - params.curator_brief_weeks * 7 - 1);
  const picks = (await picksSince(db, since)).flatMap(({ titleId, pickedAt }): Dated[] =>
    titleId ? [{ titleId, date: pickedAt }] : [],
  );
  // One entry for a title's answers, at the latest, and one for "not for us": the builder chooses between them
  const answered = new Map(
    (await turnedDownAnswers(db)).map(({ titleId, answeredAt }) => [titleId, { titleId, date: answeredAt }]),
  );
  const dismissals: Dated[] = [
    ...answered.values(),
    ...(await readDismissals(db)).map(({ titleId, dismissedAt }) => ({ titleId, date: dismissedAt, forUs: true })),
  ];

  const stated = await readStatedTastes(db);
  const tastes: BriefInput['tastes'][number][] = [
    ...stated.concepts.map(({ viewerId, concept, answer, name }) => ({ viewerId, answer, name, about: tasteAbout(concept) })),
    ...stated.people.map(({ viewerId, answer, name }) => ({ viewerId, answer, name, about: 'people' as const })),
  ];

  const share = await readShareable(db, new Date(date ?? Date.now()));
  const titleIds = [...new Set([...profiles.titles, ...run, ...picks, ...dismissals, ...share].map(({ titleId }) => titleId))];
  return {
    config,
    profiles,
    titles: await db
      .select({ imdbId: titles.imdbId, name: titles.name, type: titles.type, releaseDate: titles.releaseDate })
      .from(titles)
      .where(inArray(titles.imdbId, titleIds)),
    dossiers: [...versions.values()].map((all) => all[0]!),
    run,
    picks,
    dismissals,
    tastes,
    share,
  };
}

/** The brief from the database, its counts logged to standard error. The caller decides where the text goes. */
export async function loadBrief(db: HouseholdDb, date?: string) {
  const input = await loadBriefInput(db, date);
  const { markdown, counts } = composeBrief(input, new Date(date ?? dayIn(input.config.timezone, new Date())));
  const listed = Object.entries(counts).map(([name, count]) => `${count} ${name}`);
  console.error(`curator-brief: ${listed.join(', ')}; ${markdown.length} characters, limit ${params.curator_brief_max_chars}`);
  return { markdown, rowsRead: Object.values(counts).reduce((total, count) => total + count, 0) };
}

/** Prints the brief, and nothing else, on standard output (SPEC §10.5). */
export async function curatorBrief(db: HouseholdDb, date?: string) {
  const { markdown, rowsRead } = await loadBrief(db, date);
  process.stdout.write(markdown);
  return { rowsRead };
}
