import { and, asc, count, desc, eq, exists, inArray, isNull, lt, sql } from 'drizzle-orm';
import { errorMessage } from '../error-message.js';
import type { CuratorCall } from '../sources/curator-call.js';
import { homeRelease } from './home-releases.js';
import type { HouseholdDb } from './index.js';
import {
  curatorPicks,
  curatorRuns,
  curatorTraceCalls,
  curatorTraceResults,
  curatorTraces,
  curatorTraceSearches,
  titles,
  titleSources,
} from './schema/index.js';

// Postgres holds no NUL in a text
const clean = (text: string) => text.replaceAll('\0', '');

/**
 * Records what the agent of one run was sent, searched, answered and used, with how the run ended (SPEC §7.5). A trace
 * that cannot be written is logged and fails nothing: the picks are worth more.
 */
export async function saveTrace(db: HouseholdDb, calls: readonly CuratorCall[], end: { runId: number } | { failureReason: string }): Promise<void> {
  const [first] = calls;
  if (!first) return;
  const rounds = calls.map((call, index) => ({ ...call, round: index + 1 }));
  try {
    await db.transaction(async (tx) => {
      const [trace] = await tx
        .insert(curatorTraces)
        .values({
          runtime: first.runtime,
          promptVersion: clean(first.promptVersion),
          brief: clean(first.sent),
          ...('runId' in end ? end : { failureReason: clean(end.failureReason) || 'The run failed' }),
        })
        .returning({ id: curatorTraces.id });
      const traceId = trace!.id;
      await tx.insert(curatorTraceCalls).values(
        rounds.map(({ round, sent, reply, error, model, startedAt, finishedAt, inputTokens, outputTokens, costUsd }) => ({
          traceId,
          round,
          // The correction follows the brief, which the trace holds once
          sentBack: round === 1 ? null : clean(sent.startsWith(first.sent) ? sent.slice(first.sent.length) : sent),
          reply: clean(reply),
          error: error && clean(error),
          model: model && clean(model),
          startedAt,
          finishedAt,
          inputTokens,
          outputTokens,
          costUsd,
        })),
      );
      const searches = rounds.flatMap(({ round, searches }) =>
        searches.map((search, index) => ({ ...search, traceId, round, position: index + 1 })),
      );
      if (!searches.length) return;
      await tx
        .insert(curatorTraceSearches)
        .values(searches.map(({ query, error, ...at }) => ({ ...at, query: clean(query), error: error && clean(error) })));
      const results = searches.flatMap(({ results, position: search, round }) =>
        results.map(({ url, title }, index) => ({ traceId, round, search, position: index + 1, url: clean(url), title: clean(title) })),
      );
      if (results.length) await tx.insert(curatorTraceResults).values(results);
    });
  } catch (error) {
    // Drizzle's message holds the statement and none of its values
    console.error(`curator: cannot record the trace: ${errorMessage(error)}`);
  }
}

/** The latest traces first, or one of them, with how each ended and what it used. */
export async function readTraces(db: HouseholdDb, { id, limit }: { id?: number; limit?: number } = {}) {
  const query = db
    .select({
      id: curatorTraces.id,
      runtime: curatorTraces.runtime,
      promptVersion: curatorTraces.promptVersion,
      brief: curatorTraces.brief,
      runId: curatorTraces.runId,
      status: sql<'succeeded' | 'failed'>`coalesce(${curatorRuns.status}, 'failed')`,
      failureReason: sql<string | null>`coalesce(${curatorTraces.failureReason}, ${curatorRuns.failureReason})`,
    })
    .from(curatorTraces)
    .leftJoin(curatorRuns, eq(curatorRuns.id, curatorTraces.runId))
    .where(id === undefined ? undefined : eq(curatorTraces.id, id))
    .orderBy(desc(curatorTraces.id));
  const traces = await (limit === undefined ? query : query.limit(limit));
  if (!traces.length) return [];
  const ids = traces.map((trace) => trace.id);
  const calls = await db
    .select()
    .from(curatorTraceCalls)
    .where(inArray(curatorTraceCalls.traceId, ids))
    .orderBy(asc(curatorTraceCalls.traceId), asc(curatorTraceCalls.round));
  const used = await db
    .select({ traceId: curatorTraceSearches.traceId, searches: count() })
    .from(curatorTraceSearches)
    .where(and(inArray(curatorTraceSearches.traceId, ids), isNull(curatorTraceSearches.error)))
    .groupBy(curatorTraceSearches.traceId);
  return traces.map((trace) => ({
    ...trace,
    calls: calls.filter(({ traceId }) => traceId === trace.id),
    searches: used.find(({ traceId }) => traceId === trace.id)?.searches ?? 0,
  }));
}

/** The searches of a trace in the order they were made, each with what it returned. */
export async function readTraceSearches(db: HouseholdDb, traceId: number) {
  const searches = await db
    .select()
    .from(curatorTraceSearches)
    .where(eq(curatorTraceSearches.traceId, traceId))
    .orderBy(asc(curatorTraceSearches.round), asc(curatorTraceSearches.position));
  const results = await db
    .select()
    .from(curatorTraceResults)
    .where(eq(curatorTraceResults.traceId, traceId))
    .orderBy(asc(curatorTraceResults.round), asc(curatorTraceResults.search), asc(curatorTraceResults.position));
  return searches.map((search) => ({
    ...search,
    results: results.filter(({ round, search: position }) => round === search.round && position === search.position),
  }));
}

/**
 * The picks of the given runs with what a score asks of each: its title's dates, with the release at home in the
 * household's `releaseRegions`, and whether the catalogue held it.
 */
export async function readScoredPicks(db: HouseholdDb, runIds: readonly number[], releaseRegions: readonly string[]) {
  return db
    .select({
      runId: curatorPicks.runId,
      outcome: curatorPicks.outcome,
      forOther: curatorPicks.forOther,
      type: curatorPicks.type,
      releaseDate: titles.releaseDate,
      homeReleaseDate: await homeRelease(db, releaseRegions),
      known: sql<boolean>`${exists(
        db
          .select({ one: sql`1` })
          .from(titleSources)
          .where(and(eq(titleSources.titleId, curatorPicks.titleId), lt(titleSources.firstSeenAt, curatorRuns.startedAt))),
      )}`,
    })
    .from(curatorPicks)
    .innerJoin(curatorRuns, eq(curatorRuns.id, curatorPicks.runId))
    .leftJoin(titles, eq(titles.imdbId, curatorPicks.titleId))
    .where(inArray(curatorPicks.runId, [...runIds]))
    .orderBy(asc(curatorPicks.runId), asc(curatorPicks.position));
}
