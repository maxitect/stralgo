// Spike S5, throwaway. One curator run through the Claude API with its web search tool.
import { existsSync } from 'node:fs';
import { join } from 'node:path';
import Anthropic from '@anthropic-ai/sdk';
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod';
import { effort, finishRun, maxOutputTokens, model, prompt, root, runArgs } from './spike-s5-common.js';

const MAX_CONTINUATIONS = 5;
// USD per million tokens for claude-opus-5-6, and USD per web search
const PRICE = { input: 4, output: 20, cacheWrite: 5, cacheRead: 0.2, search: 0.01 };

if (existsSync(join(root, '.env'))) process.loadEnvFile(join(root, '.env'));
if (!process.env.ANTHROPIC_API_KEY) {
  console.error(`ANTHROPIC_API_KEY is not set. Add it to ${join(root, '.env')}`);
  process.exit(1);
}

const run = runArgs('api', { 'max-searches': '15', 'max-tokens': String(maxOutputTokens) });
const { brief } = run;
const maxSearches = Number(run.args['max-searches']);
const client = new Anthropic();

const messages: Anthropic.Beta.BetaMessageParam[] = [
  { role: 'user', content: `${brief.text}\nSearch limit: ${maxSearches} web searches.\n` },
];
const usage = { input: 0, output: 0, cacheWrite: 0, cacheRead: 0, search: 0 };
const started = Date.now();
let container: string | undefined;
let message: Anthropic.Beta.BetaMessage;
let requests = 0;

do {
  message = await client.beta.messages
    .stream({
      model,
      max_tokens: Number(run.args['max-tokens']),
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      system: prompt,
      output_config: { effort, format: { type: 'json_schema', schema: zodOutputFormat(brief.schema).schema } },
      tools: [
        { type: 'web_search_20260318', name: 'web_search', max_uses: Math.max(1, maxSearches - usage.search) },
      ],
      messages,
      ...(container && { container }),
    })
    .finalMessage();
  requests += 1;
  usage.input += message.usage.input_tokens;
  usage.output += message.usage.output_tokens;
  usage.cacheWrite += message.usage.cache_creation_input_tokens ?? 0;
  usage.cacheRead += message.usage.cache_read_input_tokens ?? 0;
  usage.search += message.usage.server_tool_use?.web_search_requests ?? 0;
  container = message.container?.id;
  messages.push({ role: 'assistant', content: message.content });
} while (message.stop_reason === 'pause_turn' && requests <= MAX_CONTINUATIONS);

const seconds = Math.round((Date.now() - started) / 1000);
const costUsd = Object.entries(usage).reduce(
  (total, [kind, amount]) => total + amount * (kind === 'search' ? PRICE.search : PRICE[kind as keyof typeof PRICE] / 1e6),
  0,
);
// With server tools, the JSON is the last text block
const output = message.content.findLast((block) => block.type === 'text')?.text ?? '';

finishRun(run.out, brief, output, {
  runtime: 'api',
  model: message.model,
  stopReason: message.stop_reason,
  requests,
  seconds,
  usage,
  costUsd: Number(costUsd.toFixed(3)),
});
