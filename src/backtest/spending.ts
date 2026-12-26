import { appendFileSync, existsSync, readFileSync } from 'node:fs';
import { z } from 'zod';

const entrySchema = z.object({ run: z.string(), kind: z.enum(['reserved', 'settled']), usd: z.number().nonnegative() });

/**
 * What paid runs have cost, kept in a file so that a restart does not forget it. A run reserves the most it can cost
 * before it is sent, and that counts until its real cost is known.
 */
export function spendingLedger(path: string, limitUsd: number) {
  const byRun = () => {
    const lines = existsSync(path) ? readFileSync(path, 'utf8').split('\n').filter(Boolean) : [];
    const entries = lines.map((line) => entrySchema.parse(JSON.parse(line)));
    return new Map(
      // The settled entry of a run comes after its reservation
      entries.map(({ run, kind, usd }) => [run, { kind, usd }]),
    );
  };
  const total = () => [...byRun().values()].reduce((sum, { usd }) => sum + usd, 0);
  const append = (entry: z.infer<typeof entrySchema>) =>
    appendFileSync(path, `${JSON.stringify({ ...entrySchema.parse(entry), at: new Date().toISOString() })}\n`);

  return {
    total,
    byRun,
    reserve(run: string, usd: number) {
      if (byRun().has(run)) throw new Error(`The run ${run} is in the ledger already`);
      if (!(total() + usd <= limitUsd)) {
        throw new Error(
          `Stopped: ${run} could cost $${usd.toFixed(2)}, and $${total().toFixed(2)} of $${limitUsd} is spent or reserved`,
        );
      }
      append({ run, kind: 'reserved', usd });
    },
    settle(run: string, usd: number) {
      if (byRun().get(run)?.kind !== 'reserved') throw new Error(`The run ${run} has no open reservation`);
      append({ run, kind: 'settled', usd });
    },
  };
}
