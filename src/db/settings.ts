import { eq, sql } from 'drizzle-orm';
import { z } from 'zod';
import { type configSchema, loadConfig } from '../config.js';
import { sameDayOrMoved } from '../day.js';
import { params } from '../engine/params.js';
import * as field from '../settings-fields.js';
import { getDb } from './index.js';
import { aiChoices, aiFeature, aiProvider, chainHead, householdSettings, jobTimes, releaseRegions, viewers } from './schema/index.js';

type Config = z.infer<typeof configSchema>;

/** A value that no longer passes its check counts for nothing, so that it never stops the server. */
const kept = <Schema extends z.ZodType>(schema: Schema) =>
  schema.nullable().catch(({ error }) => {
    console.error(`settings: a saved value is left out: ${error.issues[0]?.message}`);
    return null;
  });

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
      category_run_usd: kept(field.dollars),
      category_month_usd: kept(field.dollars),
    })
    .nullable(),
  regions: z.array(field.region),
  times: z.array(z.object({ job: z.enum(chainHead.enumValues), at: field.time, chosen_at: date })),
  names: z.array(z.object({ slug: z.string(), name: field.name })),
  choices: z.array(z.object({ feature: z.enum(aiFeature.enumValues), enabled: z.boolean(), provider: z.enum(aiProvider.enumValues) })),
});

/** What the admin saved in the app, in one query, since the catalog reads it at each request. */
async function readStored() {
  const [found] = await getDb()
    .select({
      household: sql<unknown>`(select to_json(h) from ${householdSettings} h)`,
      regions: sql<unknown>`(select coalesce(json_agg(r.region order by r.position), '[]') from ${releaseRegions} r)`,
      times: sql<unknown>`(select coalesce(json_agg(t), '[]') from ${jobTimes} t)`,
      names: sql<unknown>`(select coalesce(json_agg(v), '[]') from ${viewers} v where v.name_chosen)`,
      choices: sql<unknown>`(select coalesce(json_agg(c), '[]') from ${aiChoices} c)`,
    })
    .from(sql`(select 1) as one`);
  return storedSchema.parse(found);
}
type Stored = Awaited<ReturnType<typeof readStored>>;

/** `config` with what was saved over it, in the parts that `config` has. */
function overlay(config: Partial<Config>, { household, regions, times, names, choices }: Stored): Partial<Config> {
  const saved = household ?? undefined;
  const feature = <Setting extends Config['curator'] | Config['dossierRefresh']>(setting: Setting, id: (typeof aiFeature.enumValues)[number]) => {
    const choice = choices.find((one) => one.feature === id);
    return choice ? { ...setting, enabled: choice.enabled, runtime: choice.provider } : setting;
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
      },
    }),
    ...(config.region && { region: saved?.region ?? config.region }),
    ...(config.releaseRegions && { releaseRegions: regions.length ? regions : config.releaseRegions }),
    ...(config.language && { language: saved?.language ?? config.language }),
    ...(config.timezone && { timezone: saved?.timezone ?? config.timezone }),
    ...(schedule && { schedule: { ...schedule, ...Object.fromEntries(times.map(({ job, at }) => [job, at])) } }),
    ...(curator && { curator: feature(curator, 'curator') }),
    ...(dossierRefresh && { dossierRefresh: feature(dossierRefresh, 'dossier_refresh') }),
    ...(categories && {
      categories: {
        ...feature(categories, 'categories'),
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
export async function currentSettings<Given extends Partial<Config>>(config: Given): Promise<Given> {
  return { ...config, ...overlay(config, await readStored()) };
}

/** The settings that hold now, for a job. Read them when the job starts: a later change is for the next run. */
export const loadSettings = () => currentSettings(loadConfig());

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
    region: household?.region,
    language: household?.language,
    timezone: household?.timezone,
    'rows.shared': household?.row_shared,
    'rows.viewer': household?.row_viewer,
    'rows.single': household?.row_single,
    'rows.picks': household?.row_picks,
    'rows.because': household?.row_because,
    'limits.maxPerRunUsd': household?.category_run_usd,
    'limits.maxPerMonthUsd': household?.category_month_usd,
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
  rows?: Config['rows'];
  region?: string;
  releaseRegions?: string[];
  language?: string;
  timezone?: string;
  times?: Partial<Record<(typeof chainHead.enumValues)[number], string>>;
  limits?: Pick<Config['categories'], 'maxPerRunUsd' | 'maxPerMonthUsd'>;
};

/**
 * Saves what differs from the settings that hold, and nothing else, so that the file still counts for the rest.
 * `held` are those settings, with the time of every chain in `times`.
 */
export async function saveSettings(change: Change, held: Config, times: Record<string, string>, now = new Date()): Promise<void> {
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
    categoryRunUsd: differs(change.limits?.maxPerRunUsd, held.categories.maxPerRunUsd),
    categoryMonthUsd: differs(change.limits?.maxPerMonthUsd, held.categories.maxPerMonthUsd),
  };
  const columns = { ...values, ...(values.timezone && { timezoneChosenAt: now }) };
  const regions = change.releaseRegions && change.releaseRegions.join() !== held.releaseRegions.join() ? change.releaseRegions : undefined;
  await getDb().transaction(async (tx) => {
    if (Object.values(columns).some((value) => value !== undefined)) {
      await tx.insert(householdSettings).values(columns).onConflictDoUpdate({ target: householdSettings.id, set: columns });
    }
    if (regions) {
      await tx.delete(releaseRegions);
      await tx.insert(releaseRegions).values(regions.map((region, position) => ({ region, position })));
    }
    for (const job of chainHead.enumValues) {
      const at = differs(change.times?.[job], times[job]);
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
}
