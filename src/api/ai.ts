import { Hono } from 'hono';
import type { z } from 'zod';
import type { AccessEnv } from '../auth/access.js';
import type { configSchema } from '../config.js';
import { type AiFeature, curatorSpent, hostReports, refreshTokens, saveChoice, settingOf } from '../db/ai-settings.js';
import { catalogueRunStarted, spent } from '../db/categories.js';
import { dossierSubjects } from '../db/dossiers.js';
import { activeViewers } from '../db/labels.js';
import { aiFeature } from '../db/schema/index.js';
import { params } from '../engine/params.js';
import { envSchema } from '../env.js';
import { dropRequests } from '../jobs/dossier-refresh.js';
import { hasSystemAdmin, runsInstance } from '../db/accounts.js';
import { roundDue } from '../jobs/host-work.js';
import { chainOf, nextRun, nextStart } from '../schedule.js';
import { usualJevUsd } from '../sources/jev.js';
import { mostRefreshUsd, mostUsd, refreshUsd } from '../sources/anthropic.js';
import type { errorSchema } from './schema/accounts.js';
import { aiChoiceSchema, type aiFeatureSchema, type aiPageSchema } from './schema/ai.js';
import { categoryRuns } from './status.js';
import { dateFormat, describeRun, latestOf, latestRuns, NO_ROOM, usd } from './status-jobs.js';
import { householdMoney } from '../db/costs.js';
import { chainsSince } from '../db/stremio-connection.js';
import { FIRST_HOUSEHOLD, type HouseholdDb } from '../db/index.js';

type Config = z.infer<typeof configSchema>;
type Feature = z.infer<typeof aiFeatureSchema>;
type Provider = Feature['providers'][number];
type Runs = Awaited<ReturnType<typeof latestRuns>>['runs'];

const PLAN = 'On the server, on the plan it is signed in with. Nothing is billed to the key.';
const HOST_SILENT = `The script on the server has not asked for this work in the last ${params.host_report_days} days. See “Claude Code on the server” in deploy/README.md.`;

const keys = envSchema.pick({ ANTHROPIC_API_KEY: true, TMDB_API_KEY: true, GEMINI_API_KEY: true, TYPESAFE_API_KEY: true });

function notSet(...names: (keyof z.infer<typeof keys>)[]): string | null {
  const env = keys.parse(process.env);
  const missing = names.filter((name) => !env[name]);
  return missing.length ? `${missing.join(' and ')} ${missing.length > 1 ? 'are' : 'is'} not set in deploy/.env.` : null;
}

type Part = Pick<Feature, 'name' | 'about' | 'limits' | 'spent' | 'notes'> & {
  head: string;
  last: Runs[number] | undefined;
  api: Omit<Provider, 'id' | 'name' | 'about'> & { about?: string };
  host: Pick<Provider, 'missing' | 'limits'> & { about?: string };
  jev?: Omit<Provider, 'id' | 'name'>;
};

/** What an invited household may spend, in its own words, and a note once the month has no room for a run. */
async function underLimit(db: HouseholdDb, timezone: string, most: number, now: Date): Promise<{ billed?: string; notes: string[] }> {
  const { limit, spent } = await householdMoney(db, timezone, now);
  if (limit === null) return { notes: [] };
  return {
    billed: `Paid by whoever runs this server. The weekly picks and the dossiers may cost ${usd(limit)} a month together, and ${usd(spent)} of it is taken.`,
    notes: spent + most > limit ? [NO_ROOM] : [],
  };
}

async function curatorPart(db: HouseholdDb, { timezone }: Config, runs: Runs, now: Date): Promise<Part> {
  const { usd: paid, unknown } = await curatorSpent(db, timezone, now);
  const whole = latestOf(runs, 'curator');
  const ingest = latestOf(runs, 'curator-ingest');
  // The API's run holds its ingest
  const inside = whole && ingest && whole.startedAt <= ingest.startedAt && (!whole.finishedAt || ingest.startedAt <= whole.finishedAt);
  const last = inside || !ingest || (whole && whole.startedAt > ingest.startedAt) ? whole : ingest;
  const mostForRun = mostUsd('x'.repeat(params.curator_brief_max_chars));
  const { billed, notes } = await underLimit(db, timezone, mostForRun, now);
  return {
    name: 'Weekly picks',
    about: 'An agent reads the dossiers and what you watched, searches the web and picks this week’s titles.',
    limits: `One run a week, of at most ${params.curator_max_searches} searches and ${params.curator_timeout_minutes} minutes.`,
    head: 'curator',
    last,
    spent: `${usd(paid)} this month${unknown ? `, and ${unknown} ${unknown > 1 ? 'calls' : 'call'} cut off with the cost unknown` : ''}.`,
    api: {
      missing: notSet('ANTHROPIC_API_KEY', 'TMDB_API_KEY', 'GEMINI_API_KEY'),
      limits: billed ?? 'Billed to the key. It has no limit in dollars here: set one for the key in the Claude Console.',
      cost: `A run usually costs about $1.50, and may come to about ${usd(mostForRun)} at most. It runs once a week.`,
    },
    host: { missing: notSet('TMDB_API_KEY', 'GEMINI_API_KEY'), limits: PLAN },
    notes: [...notes, 'Switching this on or off adds or takes away the row of picks. Stremio shows that once you upgrade the addon there.'],
  };
}

async function refreshPart(db: HouseholdDb, { timezone }: Config, runs: Runs, now: Date): Promise<Part> {
  const dossiers = dossierSubjects(await activeViewers(db)).length;
  const { billed, notes } = await underLimit(db, timezone, mostRefreshUsd(), now);
  return {
    name: 'Dossier refresh',
    about: 'A model rewrites a dossier from all the answers, on Sunday and when asked on the Dossier page.',
    limits: `Each dossier at most once a day, and on Sunday only with ${params.dossier_refresh_min_changes} changed answers or more.`,
    head: 'dossier-refresh',
    last: latestOf(runs, 'dossier-refresh'),
    spent: `About ${usd(refreshUsd(await refreshTokens(db, timezone, now)))} this month.`,
    api: {
      missing: notSet('ANTHROPIC_API_KEY'),
      limits: billed ?? 'Billed to the key.',
      cost: `At most about ${usd(mostRefreshUsd())} for each dossier, so ${usd(mostRefreshUsd() * dossiers)} for a run over all ${dossiers}.`,
    },
    host: { missing: null, limits: PLAN },
    notes: [...notes, 'While this is on, the weekly picks no longer change the dossiers.'],
  };
}

async function categoriesPart(_db: HouseholdDb | undefined, config: Config, runs: Runs, now: Date): Promise<Part> {
  const { maxPerRunUsd, maxPerMonthUsd } = config.categories;
  const { month } = await spent(0, config.timezone, now);
  const started = await catalogueRunStarted();
  const dollars = `At most ${usd(maxPerRunUsd)} a run and ${usd(maxPerMonthUsd)} a month.`;
  const left = Math.max(0, Math.min(maxPerRunUsd, maxPerMonthUsd - month));
  const billed = {
    limits: `Billed to the key. ${dollars}`,
    cost: `The next run may cost ${usd(left)} at most, and no month more than ${usd(maxPerMonthUsd)}.`,
  };
  return {
    name: 'Categories',
    about: 'A model says which genres, themes and universes each new title belongs to, beyond the genres IMDb gives it. Without it, rules decide.',
    limits: `At most ${params.category_new_per_run} new titles a day.`,
    head: 'categories',
    last: latestOf(runs, 'categories'),
    spent: `${usd(month)} this month.`,
    api: {
      about: 'A Claude model. It gives a reason for each category. About $2.60 for 1,000 titles in the first run, and $5.20 for new ones.',
      missing: notSet('ANTHROPIC_API_KEY'),
      ...billed,
    },
    host: {
      about: 'The same model as the Claude API, with a reason for each category.',
      missing: started ? null : 'The first run over the catalogue has to be started with the Claude API or Jev. Claude Code sorts new titles only.',
      limits: `New titles only. ${PLAN}`,
    },
    jev: {
      about: `TypeSafe’s classification model. It is faster, and gives a probability for each category and no reason. About ${usd(usualJevUsd * 1000)} for 1,000 titles at the standard price.`,
      missing: notSet('TYPESAFE_API_KEY'),
      ...billed,
    },
    notes: [
      'Claude and Jev sort some titles differently. A change from one to the other holds for new titles: what is sorted stays as it is, and so does what you put right.',
      ...(started ? [] : ['Nothing is sent until the first run over the catalogue is started on the server: “Sorting titles into categories” in deploy/README.md.']),
      ...(await categoryRuns(dateFormat(config))).map(({ about }) => about),
    ],
  };
}

const PARTS: Record<AiFeature, (db: HouseholdDb, config: Config, runs: Runs, now: Date) => Promise<Part>> = {
  curator: curatorPart,
  dossier_refresh: refreshPart,
  categories: categoriesPart,
};

const FOR_SERVER = 'That is set for the whole server.';
const KEY_OF_SERVER = 'A key it needs is not set on this server.';

/** A feature as the pages show it. `hosted`: the server's script works for the first household and the instance (SPEC §8.3). */
function shown(id: AiFeature, config: Config, { last, api, host, jev, ...part }: Omit<Part, 'head'>, reports: Set<AiFeature>, hosted: boolean, due: string | null): Feature {
  const { enabled, runtime } = config[settingOf[id]];
  return {
    id,
    ...part,
    on: enabled,
    provider: runtime,
    providers: [
      { id: 'api', name: 'Claude API', about: null, ...api },
      ...(hosted
        ? [{ id: 'host' as const, name: 'Claude Code', about: null, ...host, missing: host.missing ?? (reports.has(id) ? null : HOST_SILENT), cost: null }]
        : []),
      ...(jev ? [{ id: 'jev' as const, name: 'Jev', ...jev }] : []),
    ],
    last: last ? describeRun(last, dateFormat(config)) : null,
    due: enabled ? due : null,
  };
}

/** Sorting titles into categories, for the system admin: `last` is what its role may see of the latest run. */
export async function categoriesFeature(config: Config, last: Feature['last'], now = new Date()): Promise<Feature> {
  const { head, ...part } = await categoriesPart(undefined, config, [], now);
  const due = nextRun(chainOf(head, config.schedule), config.timezone, now);
  return { ...shown('categories', config, part, await hostReports(now), true, dateFormat(config).format(due)), last };
}

/** Why a choice is refused, if it is. Switching off always works. */
export function refusedChoice(now: Feature, { on, provider, agreed }: Pick<z.infer<typeof aiChoiceSchema>, 'on' | 'provider' | 'agreed'>): string | undefined {
  const chosen = now.providers.find(({ id }) => id === provider);
  if (!chosen) return FOR_SERVER;
  if ((on || provider !== now.provider) && chosen.missing) return chosen.missing;
  if (on && chosen.cost && !agreed) return 'This can cost money. Agree to it first.';
}

async function features(db: HouseholdDb, config: Config, now = new Date()): Promise<Feature[]> {
  const { runs } = await latestRuns(db, now);
  const reports = await hostReports(now);
  const date = dateFormat(config);
  const ofServer = await runsInstance(db);
  const running = (await chainsSince(db)) !== undefined;
  return Promise.all(
    aiFeature.enumValues.filter((id) => ofServer || id !== 'categories').map(async (id) => {
      const { enabled, runtime } = config[settingOf[id]];
      const { head, ...part } = await PARTS[id](db, config, runs, now);
      const due = !enabled || !running
        ? null
        : runtime === 'host' && (await roundDue(db, id, config, now))
          ? 'As soon as the script on the server asks.'
          : date.format(await nextStart(db, head, config.schedule, config.timezone, now));
      const feature = shown(id, config, part, reports, db.household === FIRST_HOUSEHOLD, due);
      // Which keys the server has is for whoever runs it to know
      const unnamed = (provider: Provider) => (provider.id !== 'host' && provider.missing ? { ...provider, missing: KEY_OF_SERVER } : provider);
      return ofServer ? feature : { ...feature, providers: feature.providers.map(unnamed) };
    }),
  );
}

/** The AI features and who runs them (SPEC §8.3), under `/api/ai`. A choice is stored and starts nothing. */
export function aiApi() {
  return new Hono<AccessEnv>()
    .get('/', async (c) =>
      c.json({ features: await features(c.var.db, c.var.config), forServer: await hasSystemAdmin() } satisfies z.infer<typeof aiPageSchema>),
    )
    .post('/', async (c) => {
      const parsed = aiChoiceSchema.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) return c.body(null, 400);
      const { feature, on, provider, agreed } = parsed.data;
      const refuse = (error: string) => c.json({ error } satisfies z.infer<typeof errorSchema>, 409);
      const now = (await features(c.var.db, c.var.config)).find(({ id }) => id === feature);
      if (!now) return refuse(FOR_SERVER);
      if (now.on === on && now.provider === provider) return c.body(null, 204);
      const refused = refusedChoice(now, { on, provider, agreed });
      if (refused) return refuse(refused);
      await saveChoice(c.var.db, { feature, enabled: on, provider });
      if (feature === 'dossier_refresh') await dropRequests(c.var.db);
      return c.body(null, 204);
    });
}
