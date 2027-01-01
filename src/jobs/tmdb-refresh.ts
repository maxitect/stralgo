import { params } from '../engine/params.js';

const DAY_MS = 86_400_000;

/** The most a day's work must hold for every one to be done by its day, and none before `soonest` days are counted. */
const pace = (daysLeft: readonly number[], soonest: number) =>
  Math.floor(daysLeft.reduce((most, days, index) => Math.max(most, (index + 1) / Math.max(days, soonest)), 0));

/**
 * What a daily run reads again of what TMDB told, the oldest first (SPEC §4.1). As many as bring each round every
 * `period` days at an even pace, so that what was read on one day is not due on one day again. A backlog is spread over
 * `tmdb_catch_up_days`, unless the limit is closer than that.
 */
export function dueForRefresh<T extends { readAt: Date }>(read: readonly T[], period: number, now: Date): T[] {
  const oldestFirst = read.toSorted((a, b) => a.readAt.getTime() - b.readAt.getTime());
  const left = (days: number) => oldestFirst.map(({ readAt }) => days - (now.getTime() - readAt.getTime()) / DAY_MS);
  const due = left(period);
  const overdue = due.filter((days) => days <= 0).length;
  return oldestFirst.slice(
    0,
    Math.max(
      pace(due, params.tmdb_catch_up_days),
      Math.ceil(overdue / params.tmdb_catch_up_days),
      Math.min(overdue, params.tmdb_refresh_at_once),
      pace(left(params.tmdb_max_age_days - params.tmdb_catch_up_days), 1),
    ),
  );
}
