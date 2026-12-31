import { eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { categoriesRuntimes, type configSchema, loadConfig, runtimes } from '../config.js';
import { sameDayOrMoved } from '../day.js';
import { params } from '../engine/params.js';
import { traktKeys } from '../env.js';
import * as field from '../settings-fields.js';
import { getDb } from './index.js';
import { isListedTimeZone } from './time-zone.js';
import {
  aiChoices,
  aiFeature,
  aiProvider,
  chainHead,
  householdSettings,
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

type Db = Pick<ReturnType<typeof getDb>, 'select' | 'execute'>;

// The list of zones changes only with the version of PostgreSQL, and is slow to read
const listed = new Map<string, boolean>();
async function isListed(zone: string, db: Db): Promise<boolean> {
  if (!listed.has(zone)) listed.set(zone, await isListedTimeZone(zone, db));
  return listed.get(zone)!;
}

/** What the admin saved in the app, in one query, since the catalog reads it at each request. */
async function readStored(db: Db = getDb()) {
  const [found] = await db
    .select({
      household: sql<unknown>`(select to_json(h) from ${householdSettings} h)`,
      regions: sql<unknown>`(select coalesce(json_agg(r.region order by r.position), '[]') from ${releaseRegions} r)`,
      times: sql<unknown>`(select coalesce(json_agg(t), '[]') from ${jobTimes} t)`,
      names: sql<unknown>`(select coalesce(json_agg(v), '[]') from ${viewers} v where v.name_chosen)`,
      choices: sql<unknown>`(select coalesce(json_agg(c), '[]') from ${aiChoices} c)`,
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
 * The settings that hold now: `config.json`'s, with what the admin saved in the app in their place (SPEC §10.8). For a
 * request or a running process, which have read the file already.
 */
export async function currentSettings<Given extends Partial<Config>>(config: Given, db?: Db): Promise<Given> {
  return { ...config, ...overlay(config, await readStored(db)) };
}

/** The settings that hold now, for a job. Read them when the job starts: a later change is for the next run. */
export const loadSettings = () => currentSettings(loadConfig());

type Switch = { on: boolean; by: 'app' | 'file' | 'default' };
const switchOf = (app: boolean | null | undefined, file: boolean | undefined, byDefault: boolean): Switch =>
  app != null ? { on: app, by: 'app' } : file !== undefined ? { on: file, by: 'file' } : { on: byDefault, by: 'default' };

/**
 * What stralgo may write to the account, and who said so (SPEC §4.4). Marks are on unless somebody says no. Likes are
 * off unless somebody says yes, as it is not known who else sees them.
 */
export async function stremioSwitches({ stremioMarks, stremioLikes }: Pick<Config, 'stremioMarks' | 'stremioLikes'>) {
  const { household } = await readStored();
  return {
    marks: switchOf(household?.stremio_marks, stremioMarks.enabled, true),
    likes: switchOf(household?.stremio_likes, stremioLikes.enabled, false),
  };
}

/** The household's application at Trakt: the client id saved in the app, else the environment's (SPEC §10.8). */
export async function traktApplication(db?: Db) {
  const { household } = await readStored(db);
  return traktKeys(process.env, household?.trakt_client_id);
}

/** When the time zone and the times of the chains were last changed in the app. */
export async function clockChanges() {
  const { household, times } = await readStored();
  return {
    timezone: household?.timezone_chosen_at ?? undefined,
    times: new Map<string, Date>(times.map(({ job, chosen_at }) => [job, chosen_at])),
  };
}

/** Whether what was done at `then` was done on the day of `now`, for what may be done once a day (SPEC §10.4). */
export async function dayTaken(timeZone: string) {
  const { timezone } = await clockChanges();
  return (then: Date, now: Date) => sameDayOrMoved(timeZone, then, now, timezone, params.moved_daily_gap_hours);
}

/** The settings saved here, by the names the page gives them: for these `config.json` no longer counts. */
export async function savedSettings(): Promise<string[]> {
  const { household, regions, times, names } = await readStored();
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
export const saveSettings = (change: Change, config: Config, times: Record<string, string>, now = new Date()): Promise<void> =>
  getDb().transaction(async (tx) => {
    await tx.execute(sql`select pg_advisory_xact_lock(hashtext('stralgo.settings'))`);
    const held = await currentSettings(config, tx);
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
    const switches = change.stremio && (await stremioSwitches(config));
    const trakt = change.traktClientId === undefined ? undefined : ((await traktApplication(tx))?.clientId ?? '');
    const columns = {
      ...values,
      traktClientId: differs(change.traktClientId, trakt) === undefined ? undefined : change.traktClientId || null,
      ...(values.timezone && { timezoneChosenAt: now }),
      stremioMarks: differs(change.stremio?.marks, switches?.marks.on),
      stremioLikes: differs(change.stremio?.likes, switches?.likes.on),
    };
    if (Object.values(columns).some((value) => value !== undefined)) {
      await tx.insert(householdSettings).values(columns).onConflictDoUpdate({ target: householdSettings.id, set: columns });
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
        .onConflictDoUpdate({ target: jobTimes.job, set: { at, chosenAt: now } });
    }
    for (const { slug, name } of change.viewers ?? []) {
      if (name === held.viewers.find((viewer) => viewer.slug === slug)?.name) continue;
      await tx.update(viewers).set({ name, nameChosen: true }).where(eq(viewers.slug, slug));
    }
  });

type LearnerChoice = typeof learnerChoices.$inferSelect;

/** The learners the admin has a choice stored for. One without is not asked about (SPEC §9.7). */
export const readLearnerChoices = async (): Promise<Map<LearnerChoice['learner'], LearnerChoice>> =>
  new Map((await getDb().select().from(learnerChoices)).map((choice) => [choice.learner, choice]));

export async function saveLearnerChoice(learner: LearnerChoice['learner'], asking: boolean, chosenAt = new Date()): Promise<void> {
  await getDb()
    .insert(learnerChoices)
    .values({ learner, asking, chosenAt })
    .onConflictDoUpdate({ target: learnerChoices.learner, set: { asking, chosenAt } });
}
