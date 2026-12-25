import { parseArgs } from 'node:util';
import { loadConfig } from '../config.js';
import { closeDb } from '../db/index.js';
import { ensureViewers } from '../db/viewers.js';
import { errorMessage } from '../error-message.js';
import { comparisonReport, parseSettings, type Side } from './compare.js';
import { loadBacktestData } from './load.js';
import { FOLDS } from './opinion-order.js';
import { backtest } from './run.js';
import { verdictReport } from './verdict-order.js';
import { readStandingVerdicts } from '../db/verdicts.js';

function parseFold(value: string): number {
  const fold = Number(value);
  if (!Number.isInteger(fold) || fold < 0 || fold >= FOLDS) throw new Error(`A fold is 0 to ${FOLDS - 1}`);
  return fold;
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
    },
  });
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

  await ensureViewers(loadConfig());
  const data = await loadBacktestData();
  const date = new Date();
  if (!settings) {
    console.log(
      backtest(data, { anonymise: values.anonymise, detailDir: values.detail ? '.private/backtest' : undefined, date }),
    );
    console.log();
    console.log(verdictReport(data, await readStandingVerdicts(), { anonymise: values.anonymise, date }));
    console.log();
  }
  console.log(comparisonReport(data, { sides, folds, seal }, { anonymise: values.anonymise, date }));
}

main()
  .catch((error: unknown) => {
    console.error(errorMessage(error));
    process.exitCode = 1;
  })
  .finally(closeDb);
