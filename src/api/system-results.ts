import type { z } from 'zod';
import { type Learner, readService } from '../db/learners.js';
import { learnerName, type strategyName } from '../db/schema/index.js';
import { readHouseholds, readOffers, readResults } from '../db/system.js';
import { tabpfnVerdict } from '../jobs/learner-machine.js';
import { FAILED } from './experiments.js';
import type { systemResultsSchema } from './schema/system.js';

type Page = z.infer<typeof systemResultsSchema>;
type Strategy = Page['strategies'][number];
type Result = Strategy['versions'][number]['households'][number]['results'][number];
type Stored = Awaited<ReturnType<typeof readResults>>[number];
type Figure = Stored['people'][number]['figures'][number];

const NAMES: Record<(typeof strategyName.enumValues)[number], Pick<Strategy, 'name' | 'about'>> = {
  linear: { name: 'The linear model', about: 'A small model that learns from a person’s answers which titles they like and which they do not.' },
  tabpfn: { name: 'TabPFN', about: 'A pretrained model that learns from a person’s answers. It needs far more of the server than the linear one.' },
  standard: { name: 'Standard scale', about: 'The engine with another scale of taste: how far a title is from the usual.' },
  chance: { name: 'Chance of a like', about: 'The engine with another scale of taste: how likely a title is to be liked.' },
  backtest: { name: 'Backtest', about: 'Run by hand on the server, and handed in with its figures.' },
};

/** In words, whether it is a share of one, and whether less of it is better. */
const MEASURES: Record<Figure['measure'], { name: string; share?: true; lower?: true }> = {
  order: { name: 'Liked above disliked', share: true },
  order_like_votes: { name: 'Liked above disliked, among titles about as popular', share: true },
  order_alone: { name: 'On its own, against taste on its own', share: true },
  recall_5: { name: 'Next 5 watches found in the first 100', share: true },
  recall_15: { name: 'Next 15 watches found in the first 100', share: true },
  log_rank_5: { name: 'Place of the next 5 watches (log 2, lower is better)', lower: true },
  log_rank_15: { name: 'Place of the next 15 watches (log 2, lower is better)', lower: true },
  rows_liked: { name: 'Liked titles in 20 places' },
  rows_refused: { name: 'Refused titles in 20 places (lower is better)', lower: true },
  lower_share: { name: 'Scored lower than the other in the shared rows', share: true, lower: true },
  yes_share: { name: 'Would watch it', share: true },
};
const IN_ORDER = Object.keys(MEASURES) as Figure['measure'][];

const TYPES = { movie: 'films', series: 'series' };
const GROUPS = { for_us: 'shared rows', own: 'own rows' };

function figureOf({ measure, rowGroup, titleType, engine, strategy, low, high }: Figure): Result['people'][number]['figures'][number] {
  const { name, share = false, lower } = MEASURES[measure];
  const of = [rowGroup && GROUPS[rowGroup], titleType && TYPES[titleType]].filter(Boolean).join(', ');
  const [up, down] = lower ? (['worse', 'better'] as const) : (['better', 'worse'] as const);
  const verdict = low === null || high === null ? null : low > 0 ? up : high < 0 ? down : ('no clear difference' as const);
  return { measure, name: of ? `${name}: ${of}` : name, engine, strategy, share, lower: !!lower, low, high, verdict };
}

/** What the household's own page says of a test, with nobody named. */
function saidOf({ source, points }: Stored): string | null {
  if (!points.length) return null;
  const failed = points.filter(({ passed }) => !passed);
  if (failed.length) return `It did not pass: ${failed.map(({ point }) => FAILED[point]).join('; ')}.`;
  return source === 'confirmation' ? 'It passed the confirmation on new answers.' : 'It passed what a test can settle.';
}

const resultOf = (stored: Stored, day: (date: string) => string): Result => ({
  id: stored.id,
  source: stored.source,
  day: day(stored.storedOn),
  said: saidOf(stored),
  tooFew: stored.tooFew,
  people: stored.people.map(({ person, answers, watches, figures }) => ({
    person,
    answers,
    watches,
    figures: figures.toSorted((a, b) => IN_ORDER.indexOf(a.measure) - IN_ORDER.indexOf(b.measure)).map(figureOf),
  })),
});

/** Why a learner cannot run on this server, for the learner that a service runs. */
async function machineOf(learner: Learner): Promise<Pick<NonNullable<Strategy['learner']>, 'unavailable' | 'machine' | 'checkable'>> {
  if (learner !== 'tabpfn') return { unavailable: null, machine: null, checkable: false };
  const verdict = await tabpfnVerdict();
  const runs = verdict.state === 'can run';
  return { unavailable: runs ? null : verdict.said, machine: runs ? verdict.said : null, checkable: !!(await readService(learner)) };
}

/** How each strategy did, household by household and never added up (SPEC §9.8). `day` writes a day in the instance's language. */
export async function resultsPage(day: (date: string) => string): Promise<Page> {
  const stored = await readResults();
  const households = await readHouseholds();
  const offers = await readOffers();
  const strategies: Strategy[] = [];
  for (const id of Object.keys(NAMES) as (keyof typeof NAMES)[]) {
    const own = stored.filter((one) => one.strategy === id);
    const learner = learnerName.enumValues.find((name) => name === id);
    if (!learner && !own.length) continue;
    strategies.push({
      id,
      ...NAMES[id],
      learner: learner ? { offered: offers.get(learner) ?? true, ...(await machineOf(learner)) } : null,
      versions: [...Map.groupBy(own, (one) => one.version)].map(([version, ofVersion]) => ({
        version,
        households: households.flatMap(({ id: household, name }) => {
          const theirs = ofVersion.filter((one) => one.householdId === household);
          // The latest is the first
          const latest = theirs.filter((one, at) => theirs.findIndex((other) => other.source === one.source) === at);
          return latest.length ? [{ name, results: latest.map((one) => resultOf(one, day)) }] : [];
        }),
      })),
    });
  }
  const peopleIn = (household: number) => Math.max(0, ...stored.filter((one) => one.householdId === household).map((one) => one.people.length + one.tooFew));
  return {
    strategies,
    sharing: households.filter(({ sharesResults }) => sharesResults).length,
    people: households.reduce((sum, { id }) => sum + peopleIn(id), 0),
  };
}
