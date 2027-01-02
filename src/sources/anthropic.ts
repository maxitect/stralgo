import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import { params } from '../engine/params.js';
import { type CuratorCall, runLimits } from './curator-call.js';
import { dossierReplySchema } from './dossier.js';

// The model and effort of trial S5 (SPEC §11, D7)
const model = 'claude-opus-5-6';
const effort = 'medium';

// USD per million tokens, and per search: https://platform.claude.com/docs/en/about-claude/pricing, 27 December 2026
const PRICES: Record<string, { input: number; output: number }> = {
  'claude-opus-5-6': { input: 4, output: 20 },
  'claude-opus-5-5': { input: 4, output: 20 },
  // What a refusal can fall back to
  'claude-opus-5': { input: 5, output: 25 },
  'claude-opus-4-8': { input: 5, output: 25 },
};
const SEARCH_USD = 0.01;

/**
 * Sends the brief, or the brief with a correction, and returns the reply (SPEC §7.2). It fills in `call` as it goes, also
 * when it fails. It makes no more than `searches` searches. The signal ends it.
 */
export type CuratorAgent = (sent: string, signal: AbortSignal, searches: number, call: CuratorCall) => Promise<string>;

/** The start of a prompt's SHA-256: another wording is another version. */
export const versionOf = (prompt: string) => createHash('sha256').update(prompt).digest('hex').slice(0, 12);

/** The prices of the dearest model that may serve a request. */
function dearest() {
  const prices = Object.values(PRICES);
  return { input: Math.max(...prices.map((price) => price.input)), output: Math.max(...prices.map((price) => price.output)) };
}

// What one search returns: up to 9,300 in the first real run (D27)
const TOKENS_A_RESULT = 10_000;

/**
 * The most a run is expected to cost through the API, both rounds together, at the price of the dearest model: every
 * request at its output limit, and the searches made one at a time, since each step reads again what was sent and all
 * that was found before it. The API sets no limit on what a search returns, and bills a model that declines before a
 * fallback, so this is a bound with a margin and no guarantee.
 */
export function mostUsd(sent: string): number {
  const { searches, requests } = runLimits();
  const { input: inputPrice, output: outputPrice } = dearest();
  const steps = searches + requests!;
  const input = steps * Buffer.byteLength(sent) + ((searches * (searches + 1)) / 2) * TOKENS_A_RESULT;
  return (input * inputPrice + requests! * params.curator_max_tokens * outputPrice) / 1e6 + searches * SEARCH_USD;
}

// An API error's message can echo the request, which holds the brief: only its status and codes go on
export function safeError(error: unknown): Error {
  if (error instanceof Anthropic.APIUserAbortError) return new Error('Claude API request stopped before it finished');
  if (!(error instanceof Anthropic.APIError)) return new Error('Claude API request failed: unreadable response');
  const code = (value: string | null | undefined) => (value && /^\w+$/.test(value) ? value : undefined);
  const details = [error.status, code(error.type), code(error.requestID)].filter(Boolean).join(' ');
  return new Error(`Claude API request failed: ${details || 'no connection, or an error in the stream'}`);
}

/** The attempts a request was paid for: one, but for a fallback. */
function attempts(usage: Anthropic.Beta.BetaUsage) {
  // After a fallback the totals are the serving model's alone: `iterations` has each attempt
  const fellBack = usage.iterations?.some((iteration) => iteration.type === 'fallback_message');
  return (fellBack ? usage.iterations! : [usage]).map((part) => ({
    model: 'model' in part ? part.model : null,
    // No request asks for a cache, so the last two are nought
    input: part.input_tokens + (part.cache_creation_input_tokens ?? 0) + (part.cache_read_input_tokens ?? 0),
    output: part.output_tokens,
  }));
}

/** An answer with an error and no usage before it: the API billed nothing. */
const wasRefused = (error: unknown) => error instanceof Anthropic.APIError && typeof error.status === 'number';

function countTokens(used: Tokens, usage: Anthropic.Beta.BetaUsage): number | null {
  let usd: number | null = 0;
  for (const { model: by, input, output } of attempts(usage)) {
    used.input += input;
    used.output += output;
    const price = PRICES[by ?? model];
    usd = price && usd !== null ? usd + (input * price.input + output * price.output) / 1e6 : null;
  }
  return usd;
}

/** Keeps what a finished block adds to the trace: the text, a search, or what a search returned. */
function keepBlock(call: CuratorCall, block: Anthropic.Beta.BetaContentBlock, asked: Map<string, CuratorCall['searches'][number]>) {
  if (block.type === 'text') call.reply += block.text;
  if (block.type === 'server_tool_use' && block.name === 'web_search') {
    const { query } = block.input as { query?: unknown };
    const search = { query: typeof query === 'string' ? query : '', error: 'no result', results: [] };
    asked.set(block.id, search);
    call.searches.push(search);
  }
  if (block.type === 'web_search_tool_result') {
    const search = asked.get(block.tool_use_id);
    if (!search) return;
    if (Array.isArray(block.content)) {
      search.error = null;
      search.results = block.content.map(({ url, title }) => ({ url, title }));
    } else search.error = block.content.error_code;
  }
}

const curatorPrompt = () => readFileSync(new URL('../../curator/prompt.md', import.meta.url), 'utf8');

/** The Claude API with its web search tool and no other (SPEC §7.3). `prompt` stands in for `curator/prompt.md`. */
export function claudeAgent({
  apiKey,
  fetch,
  prompt: system = curatorPrompt(),
}: {
  apiKey?: string;
  fetch?: typeof globalThis.fetch;
  prompt?: string;
}): CuratorAgent {
  // Without this the SDK would look for a token or a sign-in profile
  if (!apiKey) throw new Error('ANTHROPIC_API_KEY is not set: the curator needs it with curator.runtime "api"');
  // `logLevel` off, so that ANTHROPIC_LOG cannot print a request
  // The SDK sends a request again that got no answer, and the one lost may have been billed
  let unanswered = false;
  const counting: typeof globalThis.fetch = (...request) =>
    (fetch ?? globalThis.fetch)(...request).catch((error: unknown) => {
      unanswered = true;
      throw error;
    });
  const client = new Anthropic({ apiKey, authToken: null, logLevel: 'off', fetch: counting });

  return async (sent, signal, searches, call) => {
    const messages: Anthropic.Beta.BetaMessageParam[] = [
      { role: 'user', content: `${sent}\nSearch limit: ${searches} web searches.\n` },
    ];
    Object.assign(call, { promptVersion: versionOf(system), model, startedAt: new Date() });
    const { requests: given, searches: searchesLeft } = call.left;
    const requests = given!;
    const asked = new Map<string, CuratorCall['searches'][number]>();
    let sentRequests = 0;
    let billed = 0;
    let usd: number | null = 0;
    let unfinished = false;
    unanswered = false;
    const count = (usage: Anthropic.Beta.BetaUsage, served: string) => {
      for (const { model: by, input, output } of attempts(usage)) {
        call.inputTokens += input;
        call.outputTokens += output;
        const price = PRICES[by ?? served];
        usd = price && usd !== null ? usd + (input * price.input + output * price.output) / 1e6 : null;
      }
      const made = usage.server_tool_use?.web_search_requests ?? 0;
      billed += made;
      if (usd !== null) usd += made * SEARCH_USD;
    };
    try {
      for (;;) {
        sentRequests += 1;
        call.left.requests = requests - sentRequests;
        const stream = client.beta.messages.stream(
          {
            model,
            max_tokens: params.curator_max_tokens,
            betas: ['server-side-fallback-2026-07-01'],
            fallbacks: 'default',
            output_config: { effort },
            system,
            // `direct`: no code execution behind the search. The limit counts over the whole turn
            ...(searches > 0 && {
              tools: [{ type: 'web_search_20260318', name: 'web_search', allowed_callers: ['direct'], max_uses: searches }],
            }),
            messages,
          },
          { signal },
        );
        let partial: Anthropic.Beta.BetaUsage | undefined;
        stream.on('streamEvent', (_event, snapshot) => {
          partial = snapshot.usage;
        });
        // Citations split a reply into several text blocks
        stream.on('contentBlock', (block) => keepBlock(call, block, asked));
        const message = await stream.finalMessage().catch((error: unknown) => {
          unfinished = !!partial || !wasRefused(error);
          if (partial) count(partial, model);
          throw safeError(error);
        });
        count(message.usage, message.model);
        call.model = message.model;

        if (message.stop_reason === 'end_turn') return call.reply;
        if (message.stop_reason !== 'pause_turn') {
          throw new Error(`The curator's turn ended with ${message.stop_reason}, not a complete reply`);
        }
        if (sentRequests >= requests) throw new Error(`The curator's turn paused more than ${requests - 1} times`);
        // Continuing would replay one model's turn to another
        if (message.content.some((block) => block.type === 'fallback')) {
          throw new Error("The curator's turn paused after a model fallback");
        }
        messages.push({ role: 'assistant', content: message.content });
      }
    } finally {
      call.finishedAt = new Date();
      unfinished ||= unanswered;
      // A failed search is not billed, and counts against the limit all the same
      const made = call.searches.filter(({ error }) => error !== 'max_uses_exceeded').length;
      call.left.searches = searchesLeft - Math.max(billed, made);
      call.costUsd = unfinished ? null : usd;
      const seconds = Math.round((call.finishedAt.getTime() - call.startedAt.getTime()) / 1000);
      console.log(
        `curator: ${sentRequests} requests sent, ${call.inputTokens} input tokens, ${call.outputTokens} output tokens, ` +
          `${billed} searches, ${seconds} s` +
          (unfinished ? '. One request did not finish: its cost is unknown, see the Claude Console' : ''),
      );
    }
  };
}

/** What a call used, filled in also when it fails. `usd`: what it cost, null where it ended without saying. */
export type Tokens = { input: number; output: number; usd?: number | null };

/** A dossier's input in, the reply's JSON out (SPEC §7.4). It throws unless the reply is complete. */
export type DossierAgent = (input: string, signal: AbortSignal, used: Tokens) => Promise<string>;

/** What a dossier is asked for with, whoever runs the model. */
export function dossierRequest() {
  // Without the helper's `parse`, which would throw on a reply cut off and hide its stop reason
  const { schema } = betaZodOutputFormat(dossierReplySchema);
  return { model, effort, system: readFileSync(new URL('../../curator/dossier-prompt.md', import.meta.url), 'utf8'), schema } as const;
}

/** What the refresh's tokens cost, at the price of its model. */
export const refreshUsd = ({ input, output }: Tokens) => (input * PRICES[model]!.input + output * PRICES[model]!.output) / 1e6;

/** About the most one dossier can cost: the longest input at two characters a token, a full reply, the dearest model. */
export const mostRefreshUsd = () => {
  const characters = params.dossier_refresh_max_input_chars + dossierRequest().system.length;
  const { input, output } = dearest();
  return ((characters / 2) * input + params.dossier_refresh_max_tokens * output) / 1e6;
};

/**
 * The curator's client and settings with no tool: one request that answers in the given JSON schema. It is not retried,
 * so that a dossier is never paid for twice.
 */
export function dossierAgent({ apiKey, fetch }: { apiKey?: string; fetch?: typeof globalThis.fetch }): DossierAgent {
  // Without this the SDK would look for a token or a sign-in profile
  if (!apiKey) throw new Error('ANTHROPIC_API_KEY is not set: the dossier refresh needs it');
  const { system, schema } = dossierRequest();
  const client = new Anthropic({ apiKey, authToken: null, logLevel: 'off', maxRetries: 0, fetch });
  const format = { type: 'json_schema' as const, schema };

  return async (input, signal, used) => {
    used.usd = null;
    const stream = client.beta.messages.stream(
      {
        model,
        max_tokens: params.dossier_refresh_max_tokens,
        betas: ['server-side-fallback-2026-07-01'],
        fallbacks: 'default',
        output_config: { effort, format },
        system,
        messages: [{ role: 'user', content: input }],
      },
      { signal },
    );
    let partial: Anthropic.Beta.BetaUsage | undefined;
    stream.on('streamEvent', (_event, snapshot) => {
      partial = snapshot.usage;
    });
    const message = await stream.finalMessage().catch((error: unknown) => {
      if (partial) countTokens(used, partial);
      else if (wasRefused(error)) used.usd = 0;
      throw safeError(error);
    });
    used.usd = countTokens(used, message.usage);
    if (message.stop_reason !== 'end_turn') {
      throw new Error(`The reply ended with ${message.stop_reason}, not complete`);
    }
    // A model that declined before a fallback may have left the start of an answer
    const served = message.content.slice(message.content.findLastIndex((block) => block.type === 'fallback') + 1);
    return served.flatMap((block) => (block.type === 'text' ? [block.text] : [])).join('');
  };
}
