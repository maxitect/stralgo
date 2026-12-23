import { parseArgs } from 'node:util';
import { loadConfig } from '../config.js';
import { closeDb } from '../db/index.js';
import { ensureViewers } from '../db/viewers.js';
import { errorMessage } from '../error-message.js';
import { loadBacktestData } from './load.js';
import { backtest } from './run.js';

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: { anonymise: { type: 'boolean', default: false }, detail: { type: 'boolean', default: false } },
  });
  await ensureViewers(loadConfig());
  const report = backtest(await loadBacktestData(), {
    anonymise: values.anonymise,
    detailDir: values.detail ? '.private/backtest' : undefined,
    date: new Date(),
  });
  console.log(report);
}

main()
  .catch((error: unknown) => {
    console.error(errorMessage(error));
    process.exitCode = 1;
  })
  .finally(closeDb);
