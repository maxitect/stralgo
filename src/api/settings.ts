import { Hono } from 'hono';
import type { z } from 'zod';
import type { AccessEnv } from '../auth/access.js';
import type { configSchema } from '../config.js';
import { requestJob, waitingRequests } from '../db/job-requests.js';
import { type chainHead, instanceChains } from '../db/schema/index.js';
import { savedSettings, saveSettings, traktApplication } from '../db/settings.js';
import { startSending } from '../db/stremio-likes.js';
import { askReplacement, confirmReplacement, endReplacement } from '../db/stremio-replacement.js';
import { connectedAccounts } from '../db/trakt.js';
import { isListedTimeZone, timeZones } from '../db/time-zone.js';
import { params } from '../engine/params.js';
import { recheckEstimate } from '../jobs/enrich.js';
import { chainHeads, chainOf } from '../schedule.js';
import type { errorSchema } from './schema/accounts.js';
import { replaceStepSchema, type settingsPageSchema, type settingsRefusedSchema, settingsSaveSchema } from './schema/settings.js';
import { dateFormat } from './status-jobs.js';
import { stremioState } from './stremio-sending.js';
import { severalHouseholds } from '../db/households.js';
import { FIRST_HOUSEHOLD, type HouseholdDb } from '../db/index.js';

type Config = z.infer<typeof configSchema>;
type Head = (typeof chainHead.enumValues)[number];

const RECHECK = '--recheck-home-release';

const CHAINS: Record<Head, string> = {
  sync: 'Read the watch history, then look up and prepare titles',
  ratings: 'Fetch ratings',
  'imdb-genres': 'Fetch genres',
  'wiki-genres': 'Fetch narrower genres',
  categories: 'Sort new titles into categories',
  rebuild: 'Make the rows',
  expand: 'Look for new releases',
  curator: 'Pick this week’s titles',
  backup: 'Back up',
  'dossier-refresh': 'Rewrite the dossiers',
  push: 'Notify the phones',
  'prune-lookups': 'Tidy old searches',
  backfill: 'Fill in older titles',
  experiments: 'Ask about the experiments',
};

const ofServer = (head: string) => instanceChains.some((one) => one === head);

/** The times the household sets: those of the instance's chains are the first one's to set (SPEC §8.3). */
const timesOf = ({ schedule }: Config, household: number) =>
  chainHeads()
    .filter((head) => household === FIRST_HOUSEHOLD || !ofServer(head))
    .map((head) => {
      const { at, weekday } = chainOf(head, schedule);
      return { job: head as Head, name: CHAINS[head as Head], weekly: !!weekday, at };
    });

const FOR_SERVER = 'is set for the whole server';
const PLACE_FIXED = 'cannot be changed on this server for now: a film’s release at home is known for one set of countries';

/**
 * Why a change is refused, by field. What holds for the whole instance is the first household's to change, and no
 * household's region is while there are several (SPEC §8.3, until T150).
 */
async function notTheirs(change: z.infer<typeof settingsSaveSchema>, config: Config, household: number): Promise<Record<string, string>> {
  const errors: Record<string, string> = {};
  if (household !== FIRST_HOUSEHOLD) {
    if ('language' in change && change.language !== undefined && change.language !== config.language) errors.language = FOR_SERVER;
    for (const key of 'limits' in change ? Object.keys(change.limits) : []) errors[`limits.${key}`] = FOR_SERVER;
    for (const head of 'times' in change ? Object.keys(change.times) : []) if (ofServer(head)) errors[`times.${head}`] = FOR_SERVER;
  }
  if (change.group === 'place') {
    const region = change.region !== undefined && change.region !== config.region;
    const releases = change.releaseRegions !== undefined && change.releaseRegions.join() !== config.releaseRegions.join();
    if ((region || releases) && (await severalHouseholds())) {
      if (region) errors.region = PLACE_FIXED;
      if (releases) errors.releaseRegions = PLACE_FIXED;
    }
  }
  return errors;
}

const recheckWaiting = async (db: HouseholdDb) => (await waitingRequests(db, 'enrich')).some(({ argument }) => argument === RECHECK);

/** The household's settings (SPEC §8.3, §10.8), under `/api/settings`. */
export function settingsApi() {
  return new Hono<AccessEnv>()
    .get('/', async (c) => {
      const { viewers, rows, region, releaseRegions, language, timezone, categories } = c.var.config;
      const sending = await stremioState(c.var.db, c.var.config, new Date());
      return c.json({
        viewers: viewers.map(({ slug, name }) => ({ slug, name })),
        rows,
        region,
        releaseRegions,
        language,
        timezone,
        zones: await timeZones(),
        times: timesOf(c.var.config, c.var.db.household),
        limits: c.var.db.household === FIRST_HOUSEHOLD ? { maxPerRunUsd: categories.maxPerRunUsd, maxPerMonthUsd: categories.maxPerMonthUsd } : null,
        stremio: { ...sending, startsAt: sending.startsAt && dateFormat(c.var.config).format(sending.startsAt) },
        trakt: { clientId: (await traktApplication(c.var.db))?.clientId ?? '', connected: await connectedAccounts(c.var.db) },
        saved: await savedSettings(c.var.db),
        recheck: c.var.db.household === FIRST_HOUSEHOLD ? { ...(await recheckEstimate()), waiting: await recheckWaiting(c.var.db) } : null,
      } satisfies z.infer<typeof settingsPageSchema>);
    })
    .post('/', async (c) => {
      const refuse = (errors: Record<string, string>) =>
        c.json({ error: 'Not saved. See the marked fields.', errors } satisfies z.infer<typeof settingsRefusedSchema>, 400);
      const parsed = settingsSaveSchema.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) {
        // A union says no more than "Invalid input": the client id's own check says what is wrong
        const issues = parsed.error.issues.flatMap((issue) =>
          issue.code === 'invalid_union' && issue.errors.length
            ? issue.errors.at(-1)!.map((inner) => ({ ...inner, path: issue.path }))
            : [issue],
        );
        return refuse(Object.fromEntries(issues.map(({ path, message }) => [path.join('.'), message])));
      }
      const change = parsed.data;
      if ('timezone' in change && !(await isListedTimeZone(change.timezone))) {
        return refuse({ timezone: 'is a name the database does not know: choose one from the list' });
      }
      const unknown = ('viewers' in change ? change.viewers : []).findIndex(
        ({ slug }) => !c.var.config.viewers.some((viewer) => viewer.slug === slug),
      );
      if (unknown >= 0) return refuse({ [`viewers.${unknown}.slug`]: 'is no viewer of this household' });
      const refused = await notTheirs(change, c.var.config, c.var.db.household);
      if (Object.keys(refused).length) return refuse(refused);
      const times = Object.fromEntries(timesOf(c.var.config, c.var.db.household).map(({ job, at }) => [job, at]));
      await saveSettings(c.var.db, change, c.var.config, times);
      // A switch acts without waiting for a run: after long enough to tap it back
      if (change.group === 'stremio') {
        await requestJob(c.var.db, 'mark-watched', '--later', new Date(Date.now() + params.stremio_answer_wait_seconds * 1000));
      }
      return c.body(null, 204);
    })
    // _Start now_, on the announcement and on the page: the day is not waited for (SPEC §4.4)
    .post('/stremio/start', async (c) => {
      await startSending(c.var.db);
      await requestJob(c.var.db, 'mark-watched', '--later');
      return c.body(null, 204);
    })
    // _stralgo's answers replace what is in Stremio_: counted first, then asked once (SPEC §4.4)
    .post('/stremio/replace', async (c) => {
      const parsed = replaceStepSchema.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) return c.json({ error: 'No such step' }, 400);
      const now = new Date();
      if (parsed.data.step === 'count') {
        await askReplacement(c.var.db, now);
        await requestJob(c.var.db, 'mark-watched', '--count');
      } else if (parsed.data.step === 'confirm') {
        const since = new Date(now.getTime() - params.stremio_count_valid_minutes * 60_000);
        if (!(await confirmReplacement(c.var.db, now, new Date(parsed.data.countedAt), since))) {
          return c.json({ error: 'These numbers are out of date: count them again.' }, 409);
        }
        await requestJob(c.var.db, 'mark-watched', '--later');
      } else {
        await endReplacement(c.var.db);
      }
      return c.body(null, 204);
    })
    .post('/recheck', async (c) => {
      // It asks about every recent film of the catalogue again
      if (c.var.db.household !== FIRST_HOUSEHOLD) {
        return c.json({ error: 'That is for whoever runs this server to ask for.' } satisfies z.infer<typeof errorSchema>, 403);
      }
      await requestJob(c.var.db, 'enrich', RECHECK);
      return c.body(null, 204);
    });
}
