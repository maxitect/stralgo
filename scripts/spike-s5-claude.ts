// Spike S5, throwaway. One curator run through headless Claude Code, isolated from the user's set-up.
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { z } from 'zod';
import { effort, finishRun, maxOutputTokens, model, prompt, runArgs, save } from './spike-s5-common.js';

const TIMEOUT_MS = 20 * 60_000;

const run = runArgs('claude-code', { 'max-searches': '15', 'max-budget-usd': '5' });
const { brief } = run;
const maxSearches = Number(run.args['max-searches']);

const schema: Record<string, unknown> = z.toJSONSchema(brief.schema, { target: 'draft-7' });

// --safe-mode drops CLAUDE.md, skills, plugins, hooks, MCP and memory but keeps the plan sign-in (--bare
// would not). --restricted ignores settings files, and --tools leaves web search as the only tool.
const args = [
  '--print',
  '--safe-mode',
  '--restricted',
  '--strict-mcp-config',
  '--setting-sources',
  '',
  '--tools',
  'WebSearch',
  '--allowedTools',
  'WebSearch',
  '--permission-mode',
  'dontAsk',
  '--permission-prompts',
  'none',
  '--disable-slash-commands',
  '--no-session-persistence',
  '--no-chrome',
  '--system-prompt',
  prompt,
  '--model',
  model,
  '--effort',
  effort,
  '--max-budget-usd',
  run.args['max-budget-usd'] ?? '',
  '--json-schema',
  JSON.stringify(schema),
  '--output-format',
  'stream-json',
  '--verbose',
];

// A clean environment, as a dedicated user would have. No API key, so the run uses the plan sign-in
const env: Record<string, string | undefined> = Object.fromEntries(
  ['HOME', 'PATH', 'USER', 'LOGNAME', 'TMPDIR'].flatMap((name) => {
    const value = process.env[name];
    return value ? [[name, value]] : [];
  }),
);
env.CLAUDE_CODE_MAX_WEB_SEARCHES_PER_SESSION = String(maxSearches);
env.CLAUDE_CODE_MAX_OUTPUT_TOKENS = String(maxOutputTokens);

const cwd = mkdtempSync(join(tmpdir(), 'curator-'));
const started = Date.now();
const child = spawn('claude', args, {
  cwd,
  env: env as NodeJS.ProcessEnv,
  stdio: ['pipe', 'pipe', 'inherit'],
  timeout: TIMEOUT_MS,
});
child.stdin.end(`${brief.text}\nSearch limit: ${maxSearches} web searches.\n`);

const lines: string[] = [];
const closed = new Promise<number | null>((done, fail) => child.on('error', fail).on('close', done));
for await (const line of createInterface({ input: child.stdout })) lines.push(line);
const exitCode = await closed;
rmSync(cwd, { recursive: true, force: true });
save(run.out, 'stream.jsonl', lines.join('\n'));

const eventSchema = z.looseObject({ type: z.string(), subtype: z.string().optional() });
const events = lines.flatMap((line) => (line ? [eventSchema.parse(JSON.parse(line))] : []));
const names = z.array(z.union([z.string(), z.looseObject({ name: z.string() }).transform((v) => v.name)]));
const init = z
  .looseObject({ tools: names, mcp_servers: names, plugins: names, apiKeySource: z.string().optional() })
  .parse(events.find((event) => event.type === 'system' && event.subtype === 'init'));
const result = z
  .looseObject({
    is_error: z.boolean(),
    subtype: z.string(),
    num_turns: z.number(),
    total_cost_usd: z.number(),
    usage: z.looseObject({ input_tokens: z.number(), output_tokens: z.number() }),
    modelUsage: z.record(z.string(), z.looseObject({ webSearchRequests: z.number().optional() })),
    structured_output: z.unknown().optional(),
    result: z.string().optional(),
  })
  .parse(events.findLast((event) => event.type === 'result'));

finishRun(run.out, brief, result.structured_output ? JSON.stringify(result.structured_output) : (result.result ?? ''), {
  runtime: 'claude-code',
  model: Object.keys(result.modelUsage),
  isolation: { tools: init.tools, mcpServers: init.mcp_servers, plugins: init.plugins, apiKeySource: init.apiKeySource },
  outcome: result.subtype,
  isError: result.is_error,
  exitCode,
  turns: result.num_turns,
  seconds: Math.round((Date.now() - started) / 1000),
  webSearches: Object.values(result.modelUsage).reduce((total, used) => total + (used.webSearchRequests ?? 0), 0),
  // What the same run would cost at API prices; on a plan it counts against plan usage instead
  apiEquivalentCostUsd: Number(result.total_cost_usd.toFixed(3)),
});
