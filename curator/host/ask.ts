// Example: Claude Code answering the requests of the dossier refresh and the categories (deploy/README.md, "Claude Code on
// the server"). It runs with plain `node`, as the agent's user. The requests come in on standard input, one line of JSON
// each, and their answers go out in the same way. Claude Code gets no tool, and nothing is written to disk.
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { HostAnswer, HostAsk } from '../../src/sources/host-call.js';

const { CLAUDE_BIN = 'claude', CURATOR_EXTRACT, ASK_MAX_BUDGET_USD = '2', ...rest } = process.env;
const extract = CURATOR_EXTRACT ?? new URL('../../src/sources/agent-output.ts', import.meta.url).href;
const { callOf } = (await import(extract)) as typeof import('../../src/sources/agent-output.js');

// The plan sign-in, not a key
const env = { ...rest };
delete env.ANTHROPIC_API_KEY;
delete env.ANTHROPIC_AUTH_TOKEN;

const work = mkdtempSync(join(tmpdir(), 'stralgo-ask-'));

function answer({ id, model, effort, system, schema, input, seconds }: HostAsk): HostAnswer {
  const startedAt = new Date();
  const args = [
    ['--print', '--safe-mode', '--restricted', '--strict-mcp-config', '--setting-sources', ''],
    ['--tools', '', '--permission-mode', 'dontAsk', '--permission-prompts', 'none'],
    ['--disable-slash-commands', '--no-session-persistence', '--no-chrome'],
    ['--system-prompt', system, '--model', model, '--effort', effort, '--json-schema', JSON.stringify(schema)],
    ['--max-budget-usd', ASK_MAX_BUDGET_USD, '--output-format', 'stream-json', '--verbose'],
  ].flat();
  const run = spawnSync(CLAUDE_BIN, args, {
    input,
    cwd: work,
    env,
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
    timeout: seconds * 1000,
    killSignal: 'SIGKILL',
    // Its error output is dropped: it can quote the input
    stdio: ['pipe', 'pipe', 'ignore'],
  });
  const stream = run.stdout ?? '';
  // Neither a signal nor a program that is not there leaves a status
  const status = run.status ?? (run.signal ? 124 : 127);
  const given = { searches: 0, seconds, usd: Number(ASK_MAX_BUDGET_USD) };
  const { reply, error, inputTokens, outputTokens } = callOf(stream, { prompt: system, sent: '', status, startedAt, given });
  // It answered, and never in the form asked for: an answer of no use, and no failure to run
  const misfit = stream.includes('"error_max_structured_output_retries"');
  return { id, reply: misfit ? '' : reply, error: misfit ? null : error, inputTokens, outputTokens };
}

try {
  let failed = 0;
  for (const line of readFileSync(0, 'utf8').split('\n').filter(Boolean)) {
    // Two failures one after the other are not the request's fault. What is not answered is asked again another day
    if (failed === 2) break;
    const answered = answer(JSON.parse(line) as HostAsk);
    failed = answered.error === null ? 0 : failed + 1;
    process.stdout.write(`${JSON.stringify(answered)}\n`);
  }
} finally {
  rmSync(work, { recursive: true, force: true });
}
