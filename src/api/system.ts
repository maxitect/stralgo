import { APIError } from 'better-auth/api';
import { Hono, type Context } from 'hono';
import type { ContentfulStatusCode } from 'hono/utils/http-status';
import type { z } from 'zod';
import { type AccessEnv, appendCookies, isSecure, sessionHeaders } from '../auth/access.js';
import type { AuthFor } from '../auth/auth.js';
import { hashOfCode, linkExpiry, newLinkCode } from '../auth/link-code.js';
import type { configSchema } from '../config.js';
import { dayIn } from '../day.js';
import { hasSystemAdmin, isUsernameTaken, restoreSystemLink, takeSystemLink } from '../db/accounts.js';
import { saveInvitation, takeBackInvitation } from '../db/households.js';
import { FIRST_HOUSEHOLD } from '../db/index.js';
import { LEARNER_CHECK, LEARNER_FOR_ALL } from '../db/job-requests.js';
import { type Learner, readService } from '../db/learners.js';
import { SYSTEM } from '../db/schema/index.js';
import {
  instanceConfig,
  readHouseholdJobs,
  readHouseholds,
  readInvitations,
  readMonths,
  readSharedRequests,
  readSharedRuns,
  requestShared,
  saveInstanceCategories,
  saveInstanceSettings,
  saveInstanceTimes,
  saveOffer,
  setHouseholdLimit,
} from '../db/system.js';
import { tmdbAge } from '../db/tmdb-data.js';
import { params } from '../engine/params.js';
import { envSchema } from '../env.js';
import { latestDump } from '../jobs/backup.js';
import { tabpfnVerdict } from '../jobs/learner-machine.js';
import { leave } from '../jobs/leave.js';
import { addressOf, RULES } from './accounts.js';
import { categoriesFeature, refusedChoice } from './ai.js';
import { BUSY, isItsName, WRONG_NAME } from './leave.js';
import { passwordCheck } from './password.js';
import { type errorSchema, inviteAcceptSchema, type nextSchema } from './schema/accounts.js';
import type { settingsRefusedSchema } from './schema/settings.js';
import { downloadSchema, runJobSchema } from './schema/status.js';
import {
  categoriesChoiceSchema,
  type invitationSchema,
  inviteSchema,
  learnerAskSchema,
  limitSchema,
  offerSchema,
  removeHouseholdSchema,
  type systemPageSchema,
  systemSettingsSchema,
  takeBackSchema,
} from './schema/system.js';
import { nextRun, scheduleWith } from '../schedule.js';
import { refusedFields, timesOf } from './settings.js';
import { backupDir, sendDump, size } from './status.js';
import { dateFormat, nameOfJob, requestOf, sharedJobs, usd } from './status-jobs.js';
import { resultsPage } from './system-results.js';

type Config = z.infer<typeof configSchema>;
type Page = z.infer<typeof systemPageSchema>;
type Household = Page['households'][number];

const DAY_MS = 86_400_000;

/** A day, which has no time zone, in the instance's language. */
const dayFormat = ({ language }: Pick<Config, 'language'>) => {
  const format = new Intl.DateTimeFormat(language, { dateStyle: 'medium', timeZone: 'UTC' });
  return (day: string) => format.format(new Date(day));
};

async function householdsNow(config: Config, now: Date): Promise<Household[]> {
  const day = dayFormat(config);
  const today = dayIn(config.timezone, now);
  const month = today.slice(0, 7);
  const months = await readMonths();
  const jobs = await readHouseholdJobs();
  return (await readHouseholds()).map(({ id, name, monthUsd: limit, rowsMadeOn, setUp }) => {
    const spent = months.find((one) => one.householdId === id && one.month.startsWith(month))?.usd ?? 0;
    const own = jobs.filter((one) => one.householdId === id);
    return {
      id,
      name,
      spent,
      limit,
      // At 0 nothing paid is wanted
      atLimit: !!limit && spent >= limit,
      leftOut: limit ? own.flatMap(({ jobName, outcome, endedOn }) => (outcome === 'left_out' && endedOn.startsWith(month) ? (nameOfJob(jobName) ?? []) : [])) : [],
      rows: rowsMadeOn && day(rowsMadeOn),
      setUp,
      removable: id !== FIRST_HOUSEHOLD,
      jobs: own
        .flatMap(({ jobName, outcome, endedOn }) => {
          const known = nameOfJob(jobName);
          // One that was switched off since says nothing of today
          const lately = (Date.parse(today) - Date.parse(endedOn)) / DAY_MS <= params.weekly_late_days;
          return known ? [{ name: known, outcome, day: day(endedOn), failed: outcome === 'failed' && lately }] : [];
        })
        .sort((a, b) => a.name.localeCompare(b.name)),
    };
  });
}

/** The three months before this one, back to the first that cost anything. */
async function earlierMonths({ language, timezone }: Config, now: Date): Promise<Page['earlier']> {
  const [year, month] = dayIn(timezone, now).split('-').map(Number) as [number, number];
  const costs = await readMonths();
  const months = [1, 2, 3].map((back) => {
    const start = new Date(Date.UTC(year, month - 1 - back, 1));
    const own = costs.filter((one) => one.month === start.toISOString().slice(0, 10));
    return { month: monthName(language).format(start), spent: own.map(({ householdId, usd }) => ({ id: householdId, usd })) };
  });
  return months.slice(0, months.findLastIndex(({ spent }) => spent.some(({ usd }) => usd > 0)) + 1);
}

const monthName = (language: string) => new Intl.DateTimeFormat(language, { month: 'long', timeZone: 'UTC' });

const KEYS = [
  { name: 'TMDB_API_KEY', without: 'New titles are not looked up', use: 'Titles, people and posters, from TMDB', needed: () => true },
  { name: 'GEMINI_API_KEY', without: 'New titles are not compared, and cannot be searched by description', use: 'Comparing titles, and the search by description', needed: () => true },
  {
    name: 'ANTHROPIC_API_KEY',
    without: 'New titles are not sorted into categories',
    use: 'Weekly picks, dossiers, and the categories where Claude sorts them',
    needed: ({ enabled, runtime }: Config['categories']) => enabled && runtime === 'api',
  },
  { name: 'TYPESAFE_API_KEY', without: 'New titles are not sorted into categories', use: 'The categories where Jev sorts them', needed: ({ enabled, runtime }: Config['categories']) => enabled && runtime === 'jev' },
  { name: 'VAPID_PUBLIC_KEY', without: 'No phone is notified', use: 'Notifications on a phone', needed: () => false },
  { name: 'VAPID_PRIVATE_KEY', without: 'No phone is notified', use: 'Notifications on a phone', needed: () => false },
] as const;

function keysNow({ categories }: Config): Page['keys'] {
  const env = envSchema
    .pick({ TMDB_API_KEY: true, GEMINI_API_KEY: true, ANTHROPIC_API_KEY: true, TYPESAFE_API_KEY: true, VAPID_PUBLIC_KEY: true, VAPID_PRIVATE_KEY: true })
    .parse(process.env);
  return KEYS.map(({ name, use, needed }) => ({ name, use, set: !!env[name], missing: !env[name] && needed(categories) }));
}

/** The id of a shared job's row on _Jobs_. */
const partOf = (job: string) => `job-${job.replaceAll(/\W+/g, '-')}`;

async function page(config: Config, username: string, now = new Date()): Promise<Page> {
  const date = dateFormat(config);
  const requests = await readSharedRequests();
  const runs = await readSharedRuns();
  const jobs = await sharedJobs(runs, requests, config, now);
  const households = await householdsNow(config, now);
  const keys = keysNow(config);
  const dump = await latestDump(backupDir());
  const backedUp = runs.find(({ jobName }) => jobName === 'backup')?.succeededAt ?? null;
  // None here although one was made: the scheduler writes them to a directory this process does not mount
  const visible = dump !== undefined && !(dump === null && backedUp);
  const newest = dump ? dump.mtime : backedUp;
  const tmdb = await tmdbAge(now);
  const old = !newest || now.getTime() - newest.getTime() > params.weekly_late_days * DAY_MS;

  const list = new Intl.ListFormat('en');
  const days = newest && Math.floor((now.getTime() - newest.getTime()) / DAY_MS);
  const nextBackup = jobs.find(({ id }) => id === 'backup')?.due;
  const needs: (Page['needs'][number] | false)[] = [
    ...jobs
      .filter((job) => job.failed)
      .map(({ id, name, about, last, due, asked }) => {
        const again = last?.outcome === 'running' ? 'It is running again now.' : asked ? 'It was asked for again, and waits its turn.' : due && `It is tried again on ${due}.`;
        const when = last?.outcome === 'failed' ? `It failed on ${last.when}, and what it did before stays.` : 'What it did before stays.';
        return { said: `“${name}” failed`, means: [about, when, again].filter(Boolean).join(' '), page: 'jobs' as const, part: partOf(id), link: 'Go to Jobs' };
      }),
    ...households.flatMap(({ id, name, jobs: own }) => {
      const theirs = own.filter((job) => job.failed).map((job) => `“${job.name}”`);
      return theirs.length
        ? [
            {
              said: `${name}: ${list.format(theirs)} failed`,
              means: 'It is the household’s own, so its admin finds it on “Is it working?”. You see that it failed, and the day.',
              page: 'households' as const,
              part: `household-${id}`,
              link: 'See the household',
            },
          ]
        : [];
    }),
    ...households.flatMap(({ id, name, atLimit, leftOut, limit, spent }) => {
      const at = { page: 'households' as const, part: `limit-${id}`, link: 'Change the limit' };
      if (atLimit) {
        return [{ said: `${name} is at its limit`, means: `All ${usd(limit!)} of this month is spent. Unless you raise it, no weekly picks and no dossiers are made for it until next month. Everything unpaid goes on.`, ...at }];
      }
      const means = `${usd(spent)} of ${usd(limit ?? 0)} is spent this month, and a run starts only if the most that it can cost still fits. Everything unpaid goes on.`;
      return leftOut.length ? [{ said: `${name}: the limit had no room for ${list.format(leftOut.map((job) => `“${job}”`))}`, means, ...at }] : [];
    }),
    ...KEYS.flatMap(({ name, without, use }) =>
      keys.some((key) => key.name === name && key.missing)
        ? [
            {
              said: without,
              means: `The key ${name} is missing. It is for: ${use[0]!.toLowerCase()}${use.slice(1)}. Set it in deploy/.env on the server, and start the server again.`,
              page: 'settings' as const,
              part: `key-${name}`,
              link: 'See the keys',
            },
          ]
        : [],
    ),
    old && {
      said: newest ? `The last backup is ${days} days old` : 'There is no backup yet',
      means: [
        newest ? `It is of ${date.format(newest)}. If the database is lost, so is everything since then.` : 'If the database is lost, so is everything in it.',
        nextBackup && `The next is due on ${nextBackup}.`,
      ]
        .filter(Boolean)
        .join(' '),
      page: 'backups',
      part: 'now',
      link: 'Go to Backups',
    },
    !!tmdb?.late && {
      said: 'Some of TMDB’s data is too old',
      means: `The oldest was read ${tmdb.days} days ago. TMDB’s terms allow six months, and the jobs that read it again should do so before ${params.tmdb_max_age_days} days.`,
      page: 'jobs',
      part: 'tmdb',
      link: 'Go to Jobs',
    },
  ];
  const chains = scheduleWith(config.schedule, config);
  const [next] = jobs
    .flatMap(({ id, name }) => {
      const chain = chains.find((one) => one.jobs.includes(id));
      return chain ? [{ name, at: nextRun(chain, config.timezone, now) }] : [];
    })
    .toSorted((a, b) => a.at.getTime() - b.at.getTime());

  const sorting = jobs.find(({ id }) => id === 'categories');
  return {
    username,
    needs: needs.filter((one) => one !== false),
    month: monthName(config.language).format(new Date(dayIn(config.timezone, now))),
    next: next ? { name: next.name, when: date.format(next.at) } : null,
    earlier: await earlierMonths(config, now),
    households,
    invitations: (await readInvitations()).map(({ id, name, country, monthUsd, expiresAt }) => ({ id, name, country, limit: monthUsd, until: date.format(expiresAt) })),
    usualLimit: params.household_month_usd,
    jobs,
    backups: { visible, last: dump ? { when: date.format(dump.mtime), size: size(dump.size) } : null, days, old },
    tmdb: tmdb ? { ...tmdb, oldest: date.format(tmdb.oldest), limit: params.tmdb_max_age_days } : null,
    keys,
    language: config.language,
    limits: { maxPerRunUsd: config.categories.maxPerRunUsd, maxPerMonthUsd: config.categories.maxPerMonthUsd },
    times: timesOf(config, 'server'),
    categories: await categoriesFeature(config, sorting?.last ?? null, now),
  };
}

/**
 * The system admin's data and actions (SPEC §8.3), under `/api/system`. What is read of a household comes through the views
 * of the role that has no right to its tables. Only to remove one, or to invite, does another module reach past them, and
 * it answers with no more than how that went. `file` is `config.json`.
 */
export function systemApi(authFor: AuthFor, file: Config) {
  const own: AuthFor = (secure) => authFor(secure, SYSTEM);
  const library = (c: Context) => own(isSecure(c)).auth;
  const confirmPassword = passwordCheck(own);
  const refuse = (c: Context, error: string, status: ContentfulStatusCode = 409) => c.json({ error } satisfies z.infer<typeof errorSchema>, status);
  const go = (c: Context, next: string) => c.json({ next } satisfies z.infer<typeof nextSchema>);
  const done = (c: Context) => c.body(null, 204);
  const sentTo = async (c: Context): Promise<unknown> => c.req.json().catch(() => null);

  /** Why the learner cannot be run on this server. */
  const cannotRun = async (learner: Learner) => {
    if (learner !== 'tabpfn') return undefined;
    const verdict = await tabpfnVerdict();
    return verdict.state === 'can run' ? undefined : verdict.said;
  };

  return new Hono<AccessEnv>()
    .post('/join', async (c) => {
      const gone = () => refuse(c, 'This link has been used or has expired. Run the command on the server again for a new one.', 400);
      const user = inviteAcceptSchema.safeParse(await sentTo(c));
      if (!user.success) return refuse(c, RULES, 400);
      const { username, password, code } = user.data;
      const link = await takeSystemLink(hashOfCode(code), new Date());
      if (!link) return gone();
      // Only for the holder of a live link: nobody else learns which user names exist
      if (await isUsernameTaken(username)) {
        await restoreSystemLink(link);
        return refuse(c, 'That user name is taken.', 400);
      }
      try {
        await library(c).api.createUser({
          // The library wants an address, and its type knows its own two roles. Nothing is ever sent to it
          body: { email: `${username}@stralgo.invalid`, password, name: username, role: SYSTEM as 'admin', data: { username } },
        });
      } catch (error) {
        if (await hasSystemAdmin()) return gone();
        await restoreSystemLink(link);
        if (error instanceof APIError) return gone();
        throw error;
      }
      const { headers } = await library(c).api.signInUsername({ body: { username, password }, returnHeaders: true });
      appendCookies(c, headers);
      return go(c, '/system');
    })
    .post('/sign-out', async (c) => {
      const { headers } = await library(c).api.signOut({ headers: sessionHeaders(c), returnHeaders: true });
      appendCookies(c, headers);
      return go(c, '/sign-in');
    })
    .get('/', async (c) => c.json(await page(await instanceConfig(file), c.var.system.username)))
    .get('/results', async (c) => c.json(await resultsPage(dayFormat(await instanceConfig(file)))))
    .post('/limit', async (c) => {
      const parsed = limitSchema.safeParse(await sentTo(c));
      if (!parsed.success) return refuse(c, 'A limit is a number of dollars, 0 or more.', 400);
      const { household, monthUsd } = parsed.data;
      return (await setHouseholdLimit(household, monthUsd)) ? done(c) : refuse(c, 'That household has no limit to set.', 404);
    })
    .post('/invite', async (c) => {
      const parsed = inviteSchema.safeParse(await sentTo(c));
      if (!parsed.success) {
        const [[place, why] = []] = Object.entries(refusedFields(parsed.error));
        const what = { name: 'The name', country: 'The country', monthUsd: 'The limit' }[place ?? ''];
        return refuse(c, what === 'The limit' || !what ? 'A limit is a number of dollars, 0 or more.' : `${what} ${why}.`, 400);
      }
      const code = newLinkCode();
      const made = await saveInvitation({ ...parsed.data, codeHash: hashOfCode(code), expiresAt: linkExpiry(new Date()) });
      // `--remove` on the server got there first
      if (made === 'no system admin') return c.body(null, 404);
      return c.json({ name: parsed.data.name, url: addressOf(c, `/join#${code}`) } satisfies z.infer<typeof invitationSchema>);
    })
    .post('/invite/back', async (c) => {
      const parsed = takeBackSchema.safeParse(await sentTo(c));
      if (!parsed.success) return c.body(null, 400);
      return (await takeBackInvitation(parsed.data.id)) ? done(c) : refuse(c, 'That link was used already, or has run out.');
    })
    .post('/remove', async (c) => {
      const parsed = removeHouseholdSchema.safeParse(await sentTo(c));
      if (!parsed.success) return c.body(null, 400);
      const { household, name, password } = parsed.data;
      const found = (await readHouseholds()).find(({ id }) => id === household);
      if (!found || household === FIRST_HOUSEHOLD) return refuse(c, 'That household cannot be removed.', 404);
      if (!isItsName(name, found.name)) return refuse(c, WRONG_NAME);
      const refused = await confirmPassword(c, password);
      if (refused) return refused;
      return (await leave(household)) === 'busy' ? refuse(c, BUSY) : done(c);
    })
    .post('/settings', async (c) => {
      const parsed = systemSettingsSchema.safeParse(await sentTo(c));
      const refused = (errors: Record<string, string>) =>
        c.json({ error: 'Not saved. See the marked fields.', errors } satisfies z.infer<typeof settingsRefusedSchema>, 400);
      if (!parsed.success) return refused(refusedFields(parsed.error));
      const change = parsed.data;
      if (change.group === 'language') await saveInstanceSettings({ language: change.language });
      else if (change.group === 'limits') {
        const { maxPerRunUsd, maxPerMonthUsd } = change.limits;
        const values = { ...(maxPerRunUsd && { category_run_usd: maxPerRunUsd }), ...(maxPerMonthUsd && { category_month_usd: maxPerMonthUsd }) };
        if (Object.keys(values).length) await saveInstanceSettings(values);
      } else {
        const times = timesOf(await instanceConfig(file), 'server');
        const given = Object.entries(change.times).map(([head, at]) => ({ held: times.find(({ job }) => job === head), head, at: at! }));
        const others = given.filter(({ held }) => !held);
        if (others.length) return refused(Object.fromEntries(others.map(({ head }) => [`times.${head}`, 'is set by each household'])));
        await saveInstanceTimes(given.flatMap(({ held, at }) => (held!.at === at ? [] : [{ job: held!.job, at }])));
      }
      return done(c);
    })
    .post('/categories', async (c) => {
      const parsed = categoriesChoiceSchema.safeParse(await sentTo(c));
      if (!parsed.success) return c.body(null, 400);
      const now = await categoriesFeature(await instanceConfig(file), null);
      const { on, provider } = parsed.data;
      if (now.on === on && now.provider === provider) return done(c);
      const refused = refusedChoice(now, parsed.data);
      if (refused) return refuse(c, refused);
      await saveInstanceCategories({ enabled: on, provider });
      return done(c);
    })
    .post('/run', async (c) => {
      const parsed = runJobSchema.safeParse(await sentTo(c));
      if (!parsed.success) return c.body(null, 400);
      const job = (await sharedJobs(await readSharedRuns(), await readSharedRequests(), await instanceConfig(file))).find(({ id }) => id === parsed.data.job);
      if (!job?.run) return refuse(c, 'That job cannot be run from here.', 404);
      // _Back up now_ needs no failure
      if (!job.failed && job.id !== 'backup') return refuse(c, 'That job has not failed.');
      if (job.run.blocked) return refuse(c, job.run.blocked);
      if (job.run.cost && !parsed.data.paid) return refuse(c, 'This run costs money. Agree to it first.');
      await requestShared(...requestOf(job.id)!);
      return done(c);
    })
    .post('/download', async (c) => {
      const parsed = downloadSchema.safeParse(await sentTo(c));
      if (!parsed.success) return c.body(null, 400);
      const refused = await confirmPassword(c, parsed.data.password);
      if (refused) return refused;
      return (await sendDump(c)) ?? refuse(c, 'There is no backup to download.', 404);
    })
    .post('/learners/check', async (c) => {
      if (!(await readService('tabpfn'))) return refuse(c, 'This server runs no learner service.');
      await requestShared(LEARNER_CHECK);
      return done(c);
    })
    .post('/learners/test', async (c) => {
      const parsed = learnerAskSchema.safeParse(await sentTo(c));
      if (!parsed.success) return c.body(null, 400);
      const refused = await cannotRun(parsed.data.learner);
      if (refused) return refuse(c, refused);
      await requestShared(LEARNER_FOR_ALL, `test ${parsed.data.learner}`);
      return done(c);
    })
    .post('/learners/offer', async (c) => {
      const parsed = offerSchema.safeParse(await sentTo(c));
      if (!parsed.success) return c.body(null, 400);
      const { learner, offered } = parsed.data;
      await saveOffer(learner, offered);
      // Nobody could switch off what they no longer see
      if (!offered) await requestShared(LEARNER_FOR_ALL, `stop ${learner}`);
      return done(c);
    });
}
