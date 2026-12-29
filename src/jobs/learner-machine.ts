import { LEARNER_CHECK, requestJob } from '../db/job-requests.js';
import { type LearnerService, noteService, readService, removeService } from '../db/learners.js';
import { countVectors } from '../db/embeddings.js';
import { readLearnerChoices, saveLearnerChoice } from '../db/settings.js';
import { addVersionRun, latestVersionRun } from '../db/versions.js';
import { learnerEnv } from '../env.js';
import { params } from '../engine/params.js';
import { errorMessage } from '../error-message.js';
import { health, machine } from '../sources/learner.js';

// SPEC §10.1: whether this machine can run TabPFN, and what the pages say of it

const GB = 2 ** 30;
// The service predicts the candidates of a call in blocks of this many
const BLOCK = 1024;

export type Verdict =
  | { state: 'not run' | 'down' | 'unchecked' | 'failed'; said: string }
  | { state: 'too little memory' | 'too slow'; said: string }
  | { state: 'can run'; said: string; callSeconds: number };

const gb = (bytes: number) => (bytes / GB).toFixed(1);

const device = (found: Pick<LearnerService, 'device'>) =>
  found.device === 'cuda' ? 'on the graphics card, which is untried' : 'on the processor';

/** What the last check says, for a pool of the size given. No call is made. */
export function verdictOf(found: LearnerService | undefined, pool: number): Verdict {
  if (!found) {
    return { state: 'not run', said: 'This server does not run it. To add it, see “TabPFN” in deploy/README.md.' };
  }
  if (!found.answering) return { state: 'down', said: 'The learner service does not answer.' };
  if (!found.checkedAt) return { state: 'unchecked', said: 'The server is not checked yet.' };
  if (found.device === 'cpu' && found.memoryBytes! < params.learner_min_memory_gb * GB) {
    return {
      state: 'too little memory',
      said: `Too little memory: the learner may use ${gb(found.memoryBytes!)} GB and needs ${params.learner_min_memory_gb} GB.`,
    };
  }
  const least = params.learner_min_gpu_memory_gb * GB;
  if (found.checkError === 'out of memory' || (found.device === 'cuda' && (found.gpuFreeBytes ?? 0) < least)) {
    return { state: 'too little memory', said: 'Too little memory: the trial ran out of it on the graphics card.' };
  }
  if (found.fitSeconds === null) {
    return { state: 'failed', said: `The check of the server failed: ${found.checkError ?? 'no trial was run'}.` };
  }
  const callSeconds = found.fitSeconds + found.blockSeconds! * Math.max(1, Math.ceil(pool / BLOCK));
  if (callSeconds > params.learner_call_max_minutes * 60) {
    return {
      state: 'too slow',
      said: `Too slow: one call over the catalogue would take about ${Math.round(callSeconds / 60)} minutes, and the limit is ${params.learner_call_max_minutes}.`,
    };
  }
  return { state: 'can run', said: `It can run here, ${device(found)}.`, callSeconds };
}

export const tabpfnVerdict = async (): Promise<Verdict> =>
  verdictOf(await readService('tabpfn'), await countVectors());

/** Runs the check on the service and keeps what it found. A machine that no longer passes is no longer asked about. */
export async function checkLearner(): Promise<{ rowsWritten: number }> {
  const { LEARNER_URL: url, LEARNER_MODEL: model } = learnerEnv();
  if (!url) {
    await removeService('tabpfn');
    return { rowsWritten: 0 };
  }
  let found;
  try {
    found = await machine(url, model, params.learner_min_memory_gb * GB);
  } catch (error) {
    await noteService('tabpfn', { answering: false });
    throw error;
  }
  await noteService('tabpfn', {
    answering: true,
    checkedAt: new Date(),
    version: found.version,
    device: found.device,
    processors: found.processors,
    memoryBytes: found.memory_bytes,
    gpuName: found.gpu?.name ?? null,
    gpuFreeBytes: found.gpu?.free_bytes ?? null,
    fitSeconds: found.trial?.fit_seconds ?? null,
    blockSeconds: found.trial?.block_seconds ?? null,
    checkError: found.error,
  });
  const verdict = await tabpfnVerdict();
  console.log(`learner-check: ${verdict.state}`);
  if (verdict.state !== 'can run' && (await readLearnerChoices()).get('tabpfn')?.asking) {
    await saveLearnerChoice('tabpfn', false);
    if ((await latestVersionRun())?.version === 'tabpfn') await addVersionRun('engine', []);
  }
  return { rowsWritten: 1 };
}

/**
 * Notes whether the service answers, and asks for a check when it first does, or where its version or its machine is not
 * the one checked.
 */
export async function lookAtLearner(): Promise<void> {
  const { LEARNER_URL: url } = learnerEnv();
  if (!url) return void (await removeService('tabpfn'));
  let now;
  try {
    now = await health(url);
  } catch {
    return noteService('tabpfn', { answering: false });
  }
  await noteService('tabpfn', { answering: true });
  const checked = await readService('tabpfn');
  const same =
    !!checked?.checkedAt &&
    checked.version === now.version &&
    checked.device === now.device &&
    checked.processors === now.processors &&
    checked.memoryBytes === now.memory_bytes;
  if (!same) await requestJob(LEARNER_CHECK);
}

/** Looks at once and then every `learner_health_minutes`, outside the queue of the jobs. */
export async function watchLearner(): Promise<() => void> {
  const look = () =>
    lookAtLearner().catch((error: unknown) => console.error(`learner: cannot note the service: ${errorMessage(error)}`));
  await look();
  const timer = setInterval(() => void look(), params.learner_health_minutes * 60_000);
  return () => clearInterval(timer);
}
