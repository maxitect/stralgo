import { parseArgs } from 'node:util';
import { loadConfig } from '../config.js';
import { closeDb, FIRST_HOUSEHOLD, householdDb, type HouseholdDb } from '../db/index.js';
import { households } from '../db/schema/index.js';
import { sharesResults } from '../db/strategies.js';
import { readStandingVerdicts } from '../db/verdicts.js';
import { ensureViewers } from '../db/viewers.js';
import { errorMessage } from '../error-message.js';
import { engineVersion, share } from '../jobs/strategy-results.js';
import { compareAll, comparisonReport, parseSettings, type Side } from './compare.js';
import { fullReport, SECTIONS } from './full-report.js';
import { loadBacktestData, loadFullData } from './load.js';
import { handedIn } from './shared.js';
import { phaseData } from './splits.js';
import { FOLDS } from './opinion-order.js';
import { backtest } from './run.js';
import { verdictReport } from './verdict-order.js';

function parseFold(value: string): number {
  const fold = Number(value);
  if (!Number.isInteger(fold) || fold < 0 || fold >= FOLDS) throw new Error(`A fold is 0 to ${FOLDS - 1}`);
  return fold;
}

async function full(db: HouseholdDb, named: string[] | undefined, sealed: boolean, date: Date): Promise<void> {
  if (Number.isNaN(date.getTime())) throw new Error('--date needs a date, as 2026-12-25');
  const sections = named ? SECTIONS.filter((section) => named.includes(section)) : SECTIONS;
  if (named && sections.length !== named.length) throw new Error(`A section is one of ${SECTIONS.join(', ')}`);
  const phase = sealed ? 'sealed' : 'open';
  console.log(fullReport(phaseData(await loadFullData(db), phase), { phase, date, sections }));
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      anonymise: { type: 'boolean', default: false },
      detail: { type: 'boolean', default: false },
      // Compares these settings with params.ts, and prints nothing else
      try: { type: 'string', multiple: true },
      fold: { type: 'string', multiple: true },
      seal: { type: 'string' },
      // The full test of SPEC §9.2, on its own splits. It names no title and no viewer
      full: { type: 'boolean', default: false },
      section: { type: 'string', multiple: true },
      // With --full, the one final run on the sealed quarter
      sealed: { type: 'boolean', default: false },
      // With --full, the day the test takes as today, so that a later run repeats it
      date: { type: 'string' },
      // Whose answers are measured: the first household's, where none is named
      household: { type: 'string', default: String(FIRST_HOUSEHOLD) },
      // Hands the figures of the comparison to the system admin (SPEC §9.8)
      share: { type: 'boolean', default: false },
    },
  });
  if (!/^\d+$/.test(values.household)) throw new Error('--household needs the number of one');
  const db = householdDb(Number(values.household));
  if (!(await db.$count(households))) throw new Error(`There is no household ${values.household}`);
  // Said before the minutes that it takes
  if (values.share && values.full) throw new Error('--full prints tables, and hands in none: leave out --share');
  if (values.share && !(await sharesResults(db))) throw new Error('There is no system admin to share with, or the household said no');
  const settings = values.try && parseSettings(values.try);
  const folds = values.fold && [...new Set(values.fold.flatMap((value) => value.split(',')).map(parseFold))];
  const seal = values.seal === undefined ? undefined : parseFold(values.seal);
  if (seal !== undefined && (folds ?? [0]).includes(seal)) throw new Error('A sealed fold cannot be held out too');
  const sides: [Side, Side] = settings
    ? [
        { name: 'params', answers: true },
        { name: 'tried', answers: true, settings },
      ]
    : [
        { name: 'without answers', answers: false },
        { name: 'with answers', answers: true },
      ];

  // Another household's are not in the file
  if (db.household === FIRST_HOUSEHOLD) await ensureViewers(db, loadConfig());
  if (values.full) return full(db, values.section, values.sealed, values.date ? new Date(values.date) : new Date());
  const data = await loadBacktestData(db);
  const date = new Date();
  if (!settings) {
    console.log(
      backtest(data, { anonymise: values.anonymise, detailDir: values.detail ? '.private/backtest' : undefined, date }),
    );
    console.log();
    console.log(verdictReport(data, await readStandingVerdicts(db), { anonymise: values.anonymise, date }));
    console.log();
  }
  const comparison = { sides, folds, seal };
  const options = { anonymise: values.anonymise, date };
  const compared = compareAll(data, comparison, options);
  console.log(comparisonReport(data, comparison, options, compared));
  if (!values.share) return;
  const version = settings ? Object.entries(settings).map(([name, value]) => `${name}=${value}`).sort().join(',') : engineVersion();
  const stored = await share(db, { strategy: 'backtest', source: 'backtest', version }, handedIn(data, compared), [], date);
  console.log(stored ? '\nHanded in' : '\nNot handed in: there is a result from the last days');
}

main()
  .catch((error: unknown) => {
    console.error(errorMessage(error));
    process.exitCode = 1;
  })
  .finally(closeDb);
