import { Hono } from 'hono';
import type { z } from 'zod';
import type { AccessEnv } from '../auth/access.js';
import type { configSchema } from '../config.js';
import { requestJob, waitingRequests } from '../db/job-requests.js';
import type { chainHead } from '../db/schema/index.js';
import { savedSettings, saveSettings, traktApplication } from '../db/settings.js';
import { startSending } from '../db/stremio-likes.js';
import { askReplacement, confirmReplacement, endReplacement } from '../db/stremio-replacement.js';
import { connectedAccounts } from '../db/trakt.js';
import { isListedTimeZone, timeZones } from '../db/time-zone.js';
import { params } from '../engine/params.js';
import { recheckEstimate } from '../jobs/enrich.js';
import { chainHeads, chainOf } from '../schedule.js';
import { replaceStepSchema, type settingsPageSchema, type settingsRefusedSchema, settingsSaveSchema } from './schema/settings.js';
import { dateFormat } from './status-jobs.js';
import { stremioState } from './stremio-sending.js';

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

const timesOf = (config: Config) =>
  chainHeads().map((head) => {
    const { at, weekday } = chainOf(head, config.schedule);
    return { job: head as Head, name: CHAINS[head as Head], weekly: !!weekday, at };
  });

const recheckWaiting = async () => (await waitingRequests('enrich')).some(({ argument }) => argument === RECHECK);

/** The household's settings (SPEC §8.3, §10.8), under `/api/settings`. */
export function settingsApi(config: Config) {
  return new Hono<AccessEnv>()
    .get('/', async (c) => {
      const { viewers, rows, region, releaseRegions, language, timezone, categories } = config;
      const sending = await stremioState(config, new Date());
      return c.json({
        viewers: viewers.map(({ slug, name }) => ({ slug, name })),
        rows,
        region,
        releaseRegions,
        language,
        timezone,
        zones: await timeZones(),
        times: timesOf(config),
        limits: { maxPerRunUsd: categories.maxPerRunUsd, maxPerMonthUsd: categories.maxPerMonthUsd },
        stremio: { ...sending, startsAt: sending.startsAt && dateFormat(config).format(sending.startsAt) },
        trakt: { clientId: (await traktApplication())?.clientId ?? '', connected: await connectedAccounts() },
        saved: await savedSettings(),
        recheck: { ...(await recheckEstimate()), waiting: await recheckWaiting() },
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
        ({ slug }) => !config.viewers.some((viewer) => viewer.slug === slug),
      );
      if (unknown >= 0) return refuse({ [`viewers.${unknown}.slug`]: 'is no viewer of this household' });
      const times = Object.fromEntries(timesOf(config).map(({ job, at }) => [job, at]));
      await saveSettings(change, config, times);
      // A switch acts without waiting for a run: after long enough to tap it back
      if (change.group === 'stremio') {
        await requestJob('mark-watched', '--later', new Date(Date.now() + params.stremio_answer_wait_seconds * 1000));
      }
      return c.body(null, 204);
    })
    // _Start now_, on the announcement and on the page: the day is not waited for (SPEC §4.4)
    .post('/stremio/start', async (c) => {
      await startSending();
      await requestJob('mark-watched', '--later');
      return c.body(null, 204);
    })
    // _stralgo's answers replace what is in Stremio_: counted first, then asked once (SPEC §4.4)
    .post('/stremio/replace', async (c) => {
      const parsed = replaceStepSchema.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) return c.json({ error: 'No such step' }, 400);
      const now = new Date();
      if (parsed.data.step === 'count') {
        await askReplacement(now);
        await requestJob('mark-watched', '--count');
      } else if (parsed.data.step === 'confirm') {
        const since = new Date(now.getTime() - params.stremio_count_valid_minutes * 60_000);
        if (!(await confirmReplacement(now, new Date(parsed.data.countedAt), since))) {
          return c.json({ error: 'These numbers are out of date: count them again.' }, 409);
        }
        await requestJob('mark-watched', '--later');
      } else {
        await endReplacement();
      }
      return c.body(null, 204);
    })
    .post('/recheck', async (c) => {
      await requestJob('enrich', RECHECK);
      return c.body(null, 204);
    });
}
