// The backtest is synchronous and a call to the service is not (SPEC §9.2). So a section runs twice: the first pass
// records what it asks, the answers are fetched into a cache, and the second pass reads them. The cache holds what
// the viewers watched and answered.
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { RawLearner } from '../engine/learned.js';
import { type LearnerRequest, parseReply, score } from '../sources/learner.js';

export type LearnerSettings = Pick<LearnerRequest, 'model' | 'embeddingModel' | 'dimensions'>;

type Rows = Parameters<RawLearner>[0];

const order = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/** The request with its rows and candidates in title order, so that one request has one key. */
function requestOf({ model, embeddingModel, dimensions }: LearnerSettings, rows: Rows, candidateIds: readonly string[]) {
  return {
    model,
    embeddingModel,
    dimensions,
    rows: rows
      .map(({ titleId, liked, weight }) => ({ titleId, liked, weight }))
      .sort((a, b) => order(a.titleId, b.titleId)),
    candidates: [...candidateIds].sort(order),
  } satisfies LearnerRequest;
}

/** Stands for the catalogue's vectors, on which the features of every value rest. */
export function vectorsHash(vectors: ReadonlyMap<string, ArrayLike<number>>): string {
  const hash = createHash('sha256');
  for (const titleId of [...vectors.keys()].sort(order)) hash.update(titleId).update(Float32Array.from(vectors.get(titleId)!));
  return hash.digest('hex');
}

/**
 * The answers kept in `dir`. `version` stands for what changes an answer and is not in a request: the service's code
 * and packages, and the catalogue's vectors.
 */
export function learnerCache(dir: string, settings: LearnerSettings, version: string) {
  const keyOf = (request: LearnerRequest) =>
    createHash('sha256').update(JSON.stringify({ version, ...request })).digest('hex');
  const recorded = new Map<string, LearnerRequest>();
  const file = (key: string) => join(dir, `${key}.json`);

  /** Keeps what is asked and answers 0 for every candidate. */
  const record: RawLearner = (rows, candidateIds) => {
    if (candidateIds.length) {
      const request = requestOf(settings, rows, candidateIds);
      recorded.set(keyOf(request), request);
    }
    return new Map(candidateIds.map((titleId) => [titleId, 0]));
  };

  /** Posts, one at a time, what was recorded and has no file. A request that fails writes nothing. */
  async function fetchRecorded(
    url: string | undefined,
    hooks: { before?: () => Promise<void>; after?: (seconds: number) => Promise<void> } = {},
  ) {
    mkdirSync(dir, { recursive: true });
    const fetched: { rows: number; candidates: number; seconds: number }[] = [];
    let cached = 0;
    for (const [key, request] of recorded) {
      if (existsSync(file(key))) {
        cached++;
        continue;
      }
      if (!url) throw new Error('LEARNER_URL is not set, and the cache lacks an answer');
      await hooks.before?.();
      const start = performance.now();
      const reply = await score(url, request);
      // Renamed into place, so that a run cut off leaves no half of a reply
      writeFileSync(`${file(key)}.part`, JSON.stringify(reply));
      renameSync(`${file(key)}.part`, file(key));
      const seconds = (performance.now() - start) / 1000;
      fetched.push({ rows: request.rows.length, candidates: request.candidates.length, seconds });
      await hooks.after?.(seconds);
    }
    return { cached, fetched };
  }

  /** Looks each request up by its key. */
  const read: RawLearner = (rows, candidateIds) => {
    if (!candidateIds.length) return new Map();
    const request = requestOf(settings, rows, candidateIds);
    const path = file(keyOf(request));
    if (!existsSync(path)) {
      throw new Error(
        `The --cache directory has no answer for a request of ${request.rows.length} rows and ${request.candidates.length} candidates`,
      );
    }
    const { values } = parseReply(JSON.parse(readFileSync(path, 'utf8')), request);
    return new Map(values.map(({ titleId, value }) => [titleId, value]));
  };

  /** Drops what was recorded. A request holds the pool, and a long test would otherwise hold one for every call. */
  const forget = () => recorded.clear();

  return { record, fetch: fetchRecorded, forget, read };
}
