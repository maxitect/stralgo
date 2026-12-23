import { eq, inArray } from 'drizzle-orm';
import { z } from 'zod';
import { loadConfig } from '../config.js';
import { dossierSubjects, readDossiers } from '../db/dossiers.js';
import { getDb } from '../db/index.js';
import { latestSucceededRun } from '../db/latest-run.js';
import { loadProfileInputs } from '../db/profile-inputs.js';
import { recommendationItems, type tasteDossiers, titles } from '../db/schema/index.js';
import { engagement, hasPlayed } from '../engine/engagement.js';
import { params } from '../engine/params.js';
import { buildProfile, type ProfileInputs } from '../engine/profile.js';

type Title = Pick<typeof titles.$inferSelect, 'imdbId' | 'name' | 'type' | 'releaseDate'>;
/** A title and the date it was picked or dismissed. */
type Dated = { titleId: Title['imdbId']; date: Date };

export type BriefInput = {
  config: Pick<ReturnType<typeof loadConfig>, 'region' | 'language'>;
  profiles: ProfileInputs;
  /** Every title any list below names. */
  titles: readonly Title[];
  /** The current dossier of each subject. The shared one has no viewer. */
  dossiers: readonly Pick<typeof tasteDossiers.$inferSelect, 'viewerId' | 'body'>[];
  /** The items of the latest successful recommendation run. */
  run: readonly Pick<typeof recommendationItems.$inferSelect, 'rowId' | 'rank' | 'titleId'>[];
  picks: readonly Dated[];
  dismissals: readonly Dated[];
};

const DAY_MS = 86_400_000;

// The kinds that come from a viewer's own answer (SPEC §5.1) do not read as words
const kindLabels: Partial<Record<string, string>> = { favourite: 'all-time favourite', opinion: 'their own answer' };

// Whole UTC days, so that the hour of a play does not move it across a window
const daysAgo = (date: Date, today: Date) => Math.floor(today.getTime() / DAY_MS) - Math.floor(date.getTime() / DAY_MS);
const within = (date: Date, today: Date, days: number) => daysAgo(date, today) >= 0 && daysAgo(date, today) <= days;
const isoDay = (date: Date) => date.toISOString().slice(0, 10);

const section = (heading: string, lines: readonly string[]) => [`## ${heading}`, '', ...(lines.length ? lines : ['None.'])].join('\n');

/** The brief with the number of titles or dossiers in each section (SPEC §7.2 step 1). */
export function composeBrief(input: BriefInput, today: Date) {
  const { config, profiles, run } = input;
  const { viewers } = profiles;
  const shared = viewers.length > 1;
  const known = new Map(input.titles.map((title) => [title.imdbId, title]));
  const line = (titleId: string) => {
    const title = known.get(titleId);
    if (!title) throw new Error(`The brief has no details for title ${titleId}`);
    return `- ${title.name} (${title.releaseDate?.slice(0, 4) ?? 'year unknown'}, ${title.type}, ${titleId})`;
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
    const body = input.dossiers.find((one) => one.viewerId === viewerId)?.body.trim();
    if (!body && viewerId !== null) throw new Error(`No taste dossier for ${slug}`);
    return body ? [{ subject: viewerId === null ? 'us' : slug, body }] : [];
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
      if (!item) return [];
      const { kind } = engagement(item, title.snapshots, title.episodes, today);
      // A removed item never played reads as in progress, and is neither a watch nor a drop
      if (kind === 'watchlist' || (item.removed && !hasPlayed(item) && !item.watched)) return [];
      const played = item.lastWatched ?? item.mtime;
      if (!within(played, today, params.curator_brief_days)) return [];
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
    const lines = rows.flatMap(({ rowId, items }) =>
      depth ? [`### ${rowId}`, ...items.slice(0, depth).map(({ titleId }) => line(titleId))] : [],
    );
    if (cut) lines.unshift(depth ? `The first ${depth} of each row.` : 'Left out to keep the brief short.');
    return section('Titles already in the rows', lines);
  };

  const recent = [
    ...input.picks.map((pick) => ({ ...pick, verb: 'picked' })),
    ...input.dismissals.map((dismissal) => ({ ...dismissal, verb: 'dismissed' })),
  ]
    .filter(({ date }) => within(date, today, params.curator_brief_weeks * 7))
    .sort((a, b) => b.date.getTime() - a.date.getTime() || a.titleId.localeCompare(b.titleId) || a.verb.localeCompare(b.verb))
    .map(({ titleId, date, verb }) => `${line(titleId)}: ${verb} ${isoDay(date)}`);

  const assemble = (depth: number) =>
    `${[
      header,
      ...dossiers.map(({ subject, body }) => section(`Taste dossier: ${subject}`, [body])),
      section(`Watched and dropped in the last ${params.curator_brief_days} days`, watches.map(({ text }) => text)),
      ...exemplars.map(({ slug, lines }) => section(`Top ${params.curator_brief_exemplars} exemplars: ${slug}`, lines)),
      rowsSection(depth),
      section(`Picked or dismissed in the last ${params.curator_brief_weeks} weeks`, recent),
    ].join('\n\n')}\n`;

  let depth = Math.max(0, ...rows.map(({ items }) => items.length));
  while (depth > 0 && assemble(depth).length > params.curator_brief_max_chars) depth -= 1;

  return {
    markdown: assemble(depth),
    counts: {
      dossiers: dossiers.length,
      watches: watches.length,
      exemplars: exemplars.reduce((total, { lines }) => total + lines.length, 0),
      rows: rows.reduce((total, { items }) => total + Math.min(depth, items.length), 0),
      recent: recent.length,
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

async function loadBriefInput(): Promise<BriefInput> {
  const db = getDb();
  const profiles = await loadProfileInputs();
  const latest = await latestSucceededRun();
  const run = latest
    ? await db.select().from(recommendationItems).where(eq(recommendationItems.runId, latest.id))
    : [];
  // Newest first within a subject
  const versions = Map.groupBy(await readDossiers(), ({ viewerId }) => viewerId);
  // T034 supplies the picks and T037 the dismissals
  const picks: Dated[] = [];
  const dismissals: Dated[] = [];

  const titleIds = [...new Set([...profiles.titles, ...run, ...picks, ...dismissals].map(({ titleId }) => titleId))];
  return {
    config: loadConfig(),
    profiles,
    titles: await db
      .select({ imdbId: titles.imdbId, name: titles.name, type: titles.type, releaseDate: titles.releaseDate })
      .from(titles)
      .where(inArray(titles.imdbId, titleIds)),
    dossiers: [...versions.values()].map((all) => all[0]!),
    run,
    picks,
    dismissals,
  };
}

/** Prints the brief, and nothing else, on standard output. The counts are logged to standard error (SPEC §10.5). */
export async function curatorBrief(date = isoDay(new Date())) {
  const { markdown, counts } = composeBrief(await loadBriefInput(), new Date(`${date}T23:59:59.999Z`));
  process.stdout.write(markdown);
  console.error(`curator-brief: ${Object.entries(counts).map(([name, count]) => `${count} ${name}`).join(', ')}`);
  return { rowsRead: Object.values(counts).reduce((total, count) => total + count, 0) };
}
