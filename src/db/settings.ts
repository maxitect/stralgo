import { asc, eq, ne, notInArray, sql } from 'drizzle-orm';
import { z } from 'zod';
import { categoriesRuntimes, configSchema, loadConfig, runtimes } from '../config.js';
import { sameDayOrMoved } from '../day.js';
import { params } from '../engine/params.js';
import { traktKeys } from '../env.js';
import * as field from '../settings-fields.js';
import { FIRST_HOUSEHOLD, type HouseholdDb } from './index.js';
import { isListedTimeZone } from './time-zone.js';
import {
  aiChoices,
  aiFeature,
  aiProvider,
  chainHead,
  householdSettings,
  instanceAiChoices,
  instanceChains,
  instanceJobTimes,
  instanceSettings,
  jobTimes,
  learnerChoices,
  releaseRegions,
  viewers,
} from './schema/index.js';

type Config = z.infer<typeof configSchema>;

const leftOut = (why: string | undefined) => console.error(`settings: a saved value is left out: ${why}`);

/** A value that no longer passes its check counts for nothing, so that it never stops the server. */
const kept = <Schema extends z.ZodType>(schema: Schema) =>
  schema.nullable().catch(({ error }) => {
    leftOut(error.issues[0]?.message);
    return null;
  });

/** The same for the rows of a table: each stands or falls alone. */
const keptRows = <Schema extends z.ZodType>(schema: Schema) =>
  z.array(kept(schema)).transform((rows) => rows.flatMap((row) => (row === null ? [] : [row])));

const date = z.coerce.date();

const storedSchema = z.object({
  household: z
    .object({
      region: kept(field.region),
      language: kept(field.language),
      timezone: kept(field.timezone),
      timezone_chosen_at: date.nullable(),
      row_shared: kept(field.name),
      row_viewer: kept(field.name),
      row_single: kept(field.name),
      row_picks: kept(field.name),
      row_because: kept(field.name),
      row_picked: kept(field.name),
      category_run_usd: kept(field.dollars),
      category_month_usd: kept(field.dollars),
      stremio_marks: z.boolean().nullable(),
      stremio_likes: z.boolean().nullable(),
      trakt_client_id: kept(field.traktClientId),
    })
    .nullable(),
  regions: keptRows(field.region),
  times: keptRows(z.object({ job: z.enum(chainHead.enumValues), at: field.time, chosen_at: date })),
  names: keptRows(z.object({ slug: z.string(), name: field.name })),
  // Paid for, so a choice of a provider that this version does not know is off, and not what the file has
  choices: keptRows(
    z
      .object({ feature: z.enum(aiFeature.enumValues), enabled: z.boolean(), provider: kept(z.enum(aiProvider.enumValues)) })
      .transform(({ feature, enabled, provider }) => ({ feature, enabled: enabled && !!provider, provider: provider ?? 'api' })),
  ),
});

// The list of zones changes only with the version of PostgreSQL, and is slow to read
const listed = new Map<string, boolean>();
async function isListed(zone: string, db: HouseholdDb): Promise<boolean> {
  if (!listed.has(zone)) listed.set(zone, await isListedTimeZone(zone, db));
  return listed.get(zone)!;
}

/**
 * What the admin saved in the app, in one query, since the catalog reads it at each request. The language, the
 * categories and the times of the shared chains are the instance's, whatever household asks (SPEC §10.3).
 */
async function readStored(db: HouseholdDb) {
  const [found] = await db
    .select({
      household: sql<unknown>`(select to_jsonb(h) || coalesce(
        (select to_jsonb(i) from ${instanceSettings} i),
        '{"language": null, "category_run_usd": null, "category_month_usd": null}') from ${householdSettings} h)`,
      regions: sql<unknown>`(select coalesce(json_agg(r.region order by r.position), '[]') from ${releaseRegions} r)`,
      times: sql<unknown>`(select coalesce(json_agg(t), '[]') from (
        select job, at, chosen_at from ${jobTimes} where ${notInArray(jobTimes.job, [...instanceChains])}
        union all select job, at, chosen_at from ${instanceJobTimes}) t)`,
      names: sql<unknown>`(select coalesce(json_agg(v), '[]') from ${viewers} v where v.name_chosen)`,
      choices: sql<unknown>`(select coalesce(json_agg(c), '[]') from (
        select feature, enabled, provider from ${aiChoices} where ${ne(aiChoices.feature, 'categories')}
        union all select feature, enabled, provider from ${instanceAiChoices}) c)`,
    })
    .from(sql`(select 1) as one`);
  const stored = storedSchema.parse(found);
  const { household } = stored;
  if (household?.timezone && !(await isListed(household.timezone, db))) {
    leftOut('PostgreSQL does not list the time zone');
    household.timezone = null;
  }
  return stored;
}
type Stored = Awaited<ReturnType<typeof readStored>>;

/** `config` with what was saved over it, in the parts that `config` has. */
function overlay(config: Partial<Config>, { household, regions, times, names, choices }: Stored): Partial<Config> {
  const saved = household ?? undefined;
  const feature = <Runtime extends string>(
    setting: { enabled: boolean; runtime: Runtime },
    id: (typeof aiFeature.enumValues)[number],
    known: readonly Runtime[],
  ) => {
    const choice = choices.find((one) => one.feature === id);
    if (!choice) return setting;
    return { enabled: choice.enabled, runtime: known.find((one) => one === choice.provider) ?? setting.runtime };
  };
  const { viewers: people, rows, curator, dossierRefresh, categories, schedule } = config;
  return {
    ...(people && {
      viewers: people.map((viewer) => ({ ...viewer, name: names.find(({ slug }) => slug === viewer.slug)?.name ?? viewer.name })),
    }),
    ...(rows && {
      rows: {
        shared: saved?.row_shared ?? rows.shared,
        viewer: saved?.row_viewer ?? rows.viewer,
        single: saved?.row_single ?? rows.single,
        picks: saved?.row_picks ?? rows.picks,
        because: saved?.row_because ?? rows.because,
        picked: saved?.row_picked ?? rows.picked,
      },
    }),
    ...(config.region && { region: saved?.region ?? config.region }),
    ...(config.releaseRegions && { releaseRegions: regions.length ? regions : config.releaseRegions }),
    ...(config.language && { language: saved?.language ?? config.language }),
    ...(config.timezone && { timezone: saved?.timezone ?? config.timezone }),
    ...(schedule && { schedule: { ...schedule, ...Object.fromEntries(times.map(({ job, at }) => [job, at])) } }),
    ...(curator && { curator: feature(curator, 'curator', runtimes) }),
    ...(dossierRefresh && { dossierRefresh: feature(dossierRefresh, 'dossier_refresh', runtimes) }),
    ...(categories && {
      categories: {
        ...feature(categories, 'categories', categoriesRuntimes),
        maxPerRunUsd: saved?.category_run_usd ?? categories.maxPerRunUsd,
        maxPerMonthUsd: saved?.category_month_usd ?? categories.maxPerMonthUsd,
      },
    }),
  };
}

/**
 * What a household that has no file starts from: its own viewers, region and time zone, and the defaults. Of the file,
 * which is the first household's, only what is the whole instance's counts (SPEC §10.8).
 */
async function withoutFile(db: HouseholdDb, file: Partial<Config>, { household, regions }: Stored): Promise<Config> {
  const people = await db
    .select({ slug: viewers.slug, name: viewers.name })
    .from(viewers)
    .where(eq(viewers.active, true))
    .orderBy(asc(viewers.position), asc(viewers.id));
  const times = Object.entries(file.schedule ?? {}).filter(([job]) => instanceChains.some((one) => one === job));
  const settings = configSchema.parse({
    // An invited household has nobody until its admin has said who watches, and has to be read all the same
    viewers: people.length ? people : [{ slug: 'nobody', name: 'Nobody' }],
    region: household?.region ?? undefined,
    releaseRegions: regions.length ? regions : undefined,
    language: file.language,
    addon: file.addon,
    categories: file.categories,
    schedule: Object.fromEntries(times),
  });
  return { ...settings, viewers: people };
}

/**
 * The household's settings that hold now: those of `file`, `config.json`, with what was saved in the app in their place
 * (SPEC §10.8). For a request or a running process, which have read the file already.
 */
export async function currentSettings<Given extends Partial<Config>>(db: HouseholdDb, file: Given): Promise<Given> {
  const stored = await readStored(db);
  const base = db.household === FIRST_HOUSEHOLD ? file : { ...file, ...(await withoutFile(db, file, stored)) };
  return { ...base, ...overlay(base, stored) };
}

/** The settings that hold now, for a job. Read them when the job starts: a later change is for the next run. */
export const loadSettings = (db: HouseholdDb) => currentSettings(db, loadConfig());

/**
 * `file`, `config.json`, with what was saved for the whole instance in its place, in the shape the tables have. For the
 * system admin's pages, whose role reads that and nothing else of the first household's.
 */
export function withInstanceSettings(
  file: Config,
  { times, choices, ...own }: { times: unknown[]; choices: unknown[] } & Record<'language' | 'timezone' | 'category_run_usd' | 'category_month_usd', unknown>,
): Config {
  const none = Object.fromEntries(Object.keys(storedSchema.shape.household.unwrap().shape).map((column) => [column, null]));
  return { ...file, ...overlay(file, storedSchema.parse({ household: { ...none, ...own }, regions: [], times, names: [], choices })) };
}

type Switch = { on: boolean; by: 'app' | 'file' | 'default' };
const switchOf = (app: boolean | null | undefined, file: boolean | undefined, byDefault: boolean): Switch =>
  app != null ? { on: app, by: 'app' } : file !== undefined ? { on: file, by: 'file' } : { on: byDefault, by: 'default' };

/**
 * What stralgo may write to the account, and who said so (SPEC §4.4). Marks are on unless somebody says no. Likes are
 * off unless somebody says yes, as it is not known who else sees them.
 */
export async function stremioSwitches(db: HouseholdDb, { stremioMarks, stremioLikes }: Pick<Config, 'stremioMarks' | 'stremioLikes'>) {
  const { household } = await readStored(db);
  return {
    marks: switchOf(household?.stremio_marks, stremioMarks.enabled, true),
    likes: switchOf(household?.stremio_likes, stremioLikes.enabled, false),
  };
}

/** The household's application at Trakt: the client id saved in the app, else the environment's (SPEC §10.8). */
export async function traktApplication(db: HouseholdDb) {
  const { household } = await readStored(db);
  // The environment's is the first household's
  return traktKeys(db.household === FIRST_HOUSEHOLD ? process.env : {}, household?.trakt_client_id);
}

/** When the time zone and the times of the chains were last changed in the app. */
export async function clockChanges(db: HouseholdDb) {
  const { household, times } = await readStored(db);
  return {
    timezone: household?.timezone_chosen_at ?? undefined,
    times: new Map<string, Date>(times.map(({ job, chosen_at }) => [job, chosen_at])),
  };
}

/** Whether what was done at `then` was done on the day of `now`, for what may be done once a day (SPEC §10.4). */
export async function dayTaken(db: HouseholdDb, timeZone: string) {
  const { timezone } = await clockChanges(db);
  return (then: Date, now: Date) => sameDayOrMoved(timeZone, then, now, timezone, params.moved_daily_gap_hours);
}

/** The settings saved here, by the names the page gives them: for these `config.json` no longer counts. */
export async function savedSettings(db: HouseholdDb): Promise<string[]> {
  const { household, regions, times, names } = await readStored(db);
  const columns = {
    'stremio.marks': household?.stremio_marks,
    'stremio.likes': household?.stremio_likes,
    region: household?.region,
    language: household?.language,
    timezone: household?.timezone,
    'rows.shared': household?.row_shared,
    'rows.viewer': household?.row_viewer,
    'rows.single': household?.row_single,
    'rows.picks': household?.row_picks,
    'rows.because': household?.row_because,
    'rows.picked': household?.row_picked,
    'limits.maxPerRunUsd': household?.category_run_usd,
    'limits.maxPerMonthUsd': household?.category_month_usd,
    'trakt.clientId': household?.trakt_client_id,
  };
  return [
    ...Object.entries(columns).flatMap(([name, value]) => (value == null ? [] : [name])),
    ...(regions.length ? ['releaseRegions'] : []),
    ...times.map(({ job }) => `times.${job}`),
    ...names.map(({ slug }) => `viewers.${slug}`),
  ];
}

export type Change = {
  viewers?: Config['viewers'];
  rows?: Partial<Config['rows']>;
  region?: string;
  releaseRegions?: string[];
  language?: string;
  timezone?: string;
  times?: Partial<Record<(typeof chainHead.enumValues)[number], string>>;
  limits?: Partial<Pick<Config['categories'], 'maxPerRunUsd' | 'maxPerMonthUsd'>>;
  stremio?: Partial<Record<'marks' | 'likes', boolean>>;
  /** Empty takes the saved one away, so that the environment's counts again. */
  traktClientId?: string;
};

/**
 * Saves what differs from the settings that hold, and nothing else, so that the file still counts for the rest. Those
 * are read here, one save after another, so that two at once cannot mix. `times` are the times of the chains that
 * neither the file nor the app moved.
 */
export const saveSettings = (db: HouseholdDb, change: Change, config: Config, times: Record<string, string>, now = new Date()): Promise<void> =>
  db.transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext(${`stralgo.settings.${db.household}`}))`);
    const held = await currentSettings(tx, config);
    const differs = <Value>(value: Value | undefined, holds: Value) => (value === undefined || value === holds ? undefined : value);
    const values = {
      region: differs(change.region, held.region),
      language: differs(change.language, held.language),
      timezone: differs(change.timezone, held.timezone),
      rowShared: differs(change.rows?.shared, held.rows.shared),
      rowViewer: differs(change.rows?.viewer, held.rows.viewer),
      rowSingle: differs(change.rows?.single, held.rows.single),
      rowPicks: differs(change.rows?.picks, held.rows.picks),
      rowBecause: differs(change.rows?.because, held.rows.because),
      rowPicked: differs(change.rows?.picked, held.rows.picked),
      categoryRunUsd: differs(change.limits?.maxPerRunUsd, held.categories.maxPerRunUsd),
      categoryMonthUsd: differs(change.limits?.maxPerMonthUsd, held.categories.maxPerMonthUsd),
    };
    const switches = change.stremio && (await stremioSwitches(tx, config));
    const trakt = change.traktClientId === undefined ? undefined : ((await traktApplication(tx))?.clientId ?? '');
    const columns = {
      ...values,
      traktClientId: differs(change.traktClientId, trakt) === undefined ? undefined : change.traktClientId || null,
      ...(values.timezone && { timezoneChosenAt: now }),
      stremioMarks: differs(change.stremio?.marks, switches?.marks.on),
      stremioLikes: differs(change.stremio?.likes, switches?.likes.on),
    };
    if (Object.values(columns).some((value) => value !== undefined)) {
      await tx.insert(householdSettings).values(columns).onConflictDoUpdate({ target: householdSettings.householdId, set: columns });
    }
    // Release regions that are the region alone, as they are by default, go with it
    const follow = values.region && held.releaseRegions.join() === held.region ? [values.region] : undefined;
    const regions = change.releaseRegions ?? follow;
    if (regions && regions.join() !== held.releaseRegions.join()) {
      await tx.delete(releaseRegions);
      await tx.insert(releaseRegions).values(regions.map((region, position) => ({ region, position })));
    }
    for (const job of chainHead.enumValues) {
      const at = differs(change.times?.[job], held.schedule[job] ?? times[job]);
      if (at === undefined) continue;
      await tx
        .insert(jobTimes)
        .values({ job, at, chosenAt: now })
        .onConflictDoUpdate({ target: [jobTimes.householdId, jobTimes.job], set: { at, chosenAt: now } });
    }
    for (const { slug, name } of change.viewers ?? []) {
      if (name === held.viewers.find((viewer) => viewer.slug === slug)?.name) continue;
      await tx.update(viewers).set({ name, nameChosen: true }).where(eq(viewers.slug, slug));
    }
  });

type LearnerChoice = typeof learnerChoices.$inferSelect;

/** The learners the admin has a choice stored for. One without is not asked about (SPEC §9.7). */
export const readLearnerChoices = async (db: HouseholdDb): Promise<Map<LearnerChoice['learner'], LearnerChoice>> =>
  new Map((await db.select().from(learnerChoices)).map((choice) => [choice.learner, choice]));

export async function saveLearnerChoice(db: HouseholdDb, learner: LearnerChoice['learner'], asking: boolean, chosenAt = new Date()): Promise<void> {
  await db
    .insert(learnerChoices)
    .values({ learner, asking, chosenAt })
    .onConflictDoUpdate({ target: [learnerChoices.householdId, learnerChoices.learner], set: { asking, chosenAt } });
}
