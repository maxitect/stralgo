import { z } from 'zod';
import { loadConfig } from '../config.js';
import { dayIn } from '../day.js';
import { readScoredPicks, readTraces } from '../db/curator-traces.js';
import type { curatorPicks, titles } from '../db/schema/index.js';
import { params } from '../engine/params.js';
import { watchableDate } from '../engine/score.js';

const DAY_MS = 86_400_000;

type Pick_ = Pick<typeof curatorPicks.$inferSelect, 'outcome' | 'type'> &
  Pick<typeof titles.$inferSelect, 'releaseDate' | 'homeReleaseDate'> & {
    /** The catalogue held the title before the run, so the engine could have found it. */
    known: boolean;
  };

/** What a run is scored on. A run that ended before its picks were checked has none. */
export type Scored = { picks: readonly Pick_[]; searches: number; day: string; failed: boolean };

/** Whether the title became watchable at home in the last `curator_new_days` days before the day, that one included. */
export function isNew(title: Parameters<typeof watchableDate>[0], day: string): boolean {
  const since = watchableDate(title);
  if (since === null || since > day) return false;
  return (Date.parse(day) - Date.parse(since)) / DAY_MS <= params.curator_new_days;
}

/** SPEC §9.6, over one run or several: counts, so that runs of different lengths add up. */
export function score(runs: readonly Scored[]) {
  const picks = runs.flatMap((run) => run.picks.map((pick) => ({ ...pick, fresh: isNew(pick, run.day) })));
  const valid = picks.filter(({ outcome }) => outcome === 'valid');
  const rejected: Partial<Record<Pick_['outcome'], number>> = {};
  for (const { outcome } of picks) if (outcome !== 'valid') rejected[outcome] = (rejected[outcome] ?? 0) + 1;
  return {
    runs: runs.length,
    failed: runs.filter(({ failed }) => failed).length,
    picks: picks.length,
    valid: valid.length,
    /** Of the valid picks. */
    fresh: valid.filter(({ fresh }) => fresh).length,
    /** Of the valid picks. */
    known: valid.filter(({ known }) => known).length,
    rejected,
    searches: runs.reduce((total, { searches }) => total + searches, 0),
  };
}

export type Score = ReturnType<typeof score>;

const share = (part: number, whole: number) => (whole ? `${part} of ${whole} (${Math.round((100 * part) / whole)}%)` : 'no data');

/** Counts alone, so that it can be printed and reported. */
export const scoreLines = (one: Score): string[] => [
  `runs: ${one.runs}, ${one.failed} failed`,
  `valid picks: ${share(one.valid, one.picks)}`,
  `rejected: ${Object.entries(one.rejected).map(([outcome, count]) => `${count} ${outcome}`).join(', ') || 'none'}`,
  `new at home within ${params.curator_new_days} days, of the valid: ${share(one.fresh, one.valid)}`,
  `already in the catalogue, of the valid: ${share(one.known, one.valid)}`,
  `searches: ${one.searches}`,
];

/** The stored traces with their scores, the latest first. */
export async function scoredTraces(which: Parameters<typeof readTraces>[0], timezone: string) {
  const traces = await readTraces(which);
  const runIds = traces.flatMap(({ runId }) => runId ?? []);
  const picks = runIds.length ? await readScoredPicks(runIds) : [];
  return traces.map((trace) => ({
    ...trace,
    score: score([
      {
        picks: picks.filter(({ runId }) => runId === trace.runId),
        searches: trace.searches,
        day: dayIn(timezone, trace.calls[0]?.startedAt ?? new Date(0)),
        failed: trace.status === 'failed',
      },
    ]),
  }));
}

export const costOf = (calls: readonly { costUsd: number | null }[]): number | null =>
  calls.reduce<number | null>((total, { costUsd }) => (total === null || costUsd === null ? null : total + costUsd), 0);

/** Prints the score of a trace, or of the latest. */
export async function curatorScores(args: string[]): Promise<void> {
  const [id] = z.union([z.tuple([]), z.tuple([z.coerce.number().int().positive()])], { error: 'Usage: curator-score [trace id]' }).parse(args);
  const [trace] = await scoredTraces(id === undefined ? { limit: 1 } : { id }, loadConfig().timezone);
  if (!trace) throw new Error('There is no such trace');
  const cost = costOf(trace.calls);
  console.log(
    [
      `trace ${trace.id}: ${trace.runtime}, prompt ${trace.promptVersion}, ${trace.status}, ${trace.calls.length} round${trace.calls.length === 1 ? '' : 's'}`,
      ...scoreLines(trace.score),
      `cost: ${cost === null ? 'unknown' : `$${cost.toFixed(3)}`}`,
    ].join('\n'),
  );
}
