import { createHash } from 'node:crypto';
import { mkdirSync, mkdtempSync, readdirSync, rmSync } from 'node:fs';
import { join } from 'node:path';
import { learnerCache, vectorsHash } from '../backtest/learner-cache.js';
import { listHouseholds } from '../db/households.js';
import { unfinishedTest } from '../db/learners.js';
import { currentModel } from '../db/schema/embeddings.js';
import { learnerEnv } from '../env.js';
import { learnedWith } from '../engine/learned.js';
import { params } from '../engine/params.js';
import { learnerVersion, type Version } from '../engine/scales.js';
import type { LearnerHealth } from '../sources/learner.js';
import { householdDb } from '../db/index.js';

// SPEC §10.5: the replies hold what a viewer is likely to want. They stay in the instance's own volume, for as long as
// what asked for them runs

const TEST = 'test-';
const ASK = 'ask-';

const root = () => learnerEnv().LEARNER_REPLIES_DIR;

/**
 * The learner of the service, whose replies are kept in `dir` by the request, the service's code, its device and the
 * catalogue's vectors. A version that records asks, and `fetch` makes each call not yet kept. The other reads.
 */
function remoteLearner(dir: string, service: Pick<LearnerHealth, 'version' | 'device'>, vectors: ReadonlyMap<string, ArrayLike<number>>) {
  const { LEARNER_URL: url, LEARNER_MODEL: model } = learnerEnv();
  const version = createHash('sha256')
    .update(JSON.stringify([service.version, service.device, vectorsHash(vectors)]))
    .digest('hex');
  const cache = learnerCache(dir, { model, dimensions: params.learner_dimensions, embeddingModel: currentModel.id }, version);
  const asVersion = (raw: typeof cache.read): Version => learnerVersion(learnedWith(raw));
  return {
    recording: asVersion(cache.record),
    reading: asVersion(cache.read),
    async fetch(hooks?: Parameters<typeof cache.fetch>[1]) {
      await cache.fetch(url, hooks);
      cache.forget();
    },
  };
}

export type RemoteLearner = ReturnType<typeof remoteLearner>;

/** The learner for a test, whose replies are kept until the test ends. */
export const testLearner = (testId: number, ...rest: [Pick<LearnerHealth, 'version' | 'device'>, ReadonlyMap<string, ArrayLike<number>>]) =>
  remoteLearner(join(root(), `${TEST}${testId}`), ...rest);

/** The learner for one comparison, whose replies go as soon as it is done. */
export async function withAskingLearner<T>(
  service: Pick<LearnerHealth, 'version' | 'device'>,
  vectors: ReadonlyMap<string, ArrayLike<number>>,
  use: (learner: RemoteLearner) => Promise<T>,
): Promise<T> {
  mkdirSync(root(), { recursive: true });
  const dir = mkdtempSync(join(root(), ASK));
  try {
    return await use(remoteLearner(dir, service, vectors));
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

/**
 * Removes the replies of every test that has ended, and where nothing can be asking, those of a comparison cut off. The
 * directory is the instance's, so a test may be any household's.
 */
export async function sweepReplies({ comparisons = false } = {}): Promise<void> {
  let names: string[];
  try {
    names = readdirSync(root());
  } catch {
    return;
  }
  const unfinished = new Set<number>();
  for (const { id } of await listHouseholds()) {
    const test = await unfinishedTest(householdDb(id));
    if (test) unfinished.add(test.id);
  }
  for (const name of names) {
    if (name.startsWith(TEST)) {
      if (unfinished.has(Number(name.slice(TEST.length)))) continue;
    } else if (!(comparisons && name.startsWith(ASK))) continue;
    rmSync(join(root(), name), { recursive: true, force: true });
  }
}
