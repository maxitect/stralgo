import { readFileSync } from 'node:fs';
import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import { params } from '../engine/params.js';
import { dossierReplySchema } from './dossier.js';

// The model and effort of trial S5 (SPEC §11, D7)
const model = 'claude-opus-5-6';
const effort = 'medium';

/** The brief in, the agent's reply out (SPEC §7.2). The signal ends the run. */
export type CuratorAgent = (brief: string, signal: AbortSignal) => Promise<string>;

// An API error's message can echo the request, which holds the brief: only its status and codes go on
export function safeError(error: unknown): Error {
  if (error instanceof Anthropic.APIUserAbortError) return new Error('Claude API request stopped before it finished');
  if (!(error instanceof Anthropic.APIError)) return new Error('Claude API request failed: unreadable response');
  const code = (value: string | null | undefined) => (value && /^\w+$/.test(value) ? value : undefined);
  const details = [error.status, code(error.type), code(error.requestID)].filter(Boolean).join(' ');
  return new Error(`Claude API request failed: ${details || 'no connection, or an error in the stream'}`);
}

function countTokens(used: { input: number; output: number }, usage: Anthropic.Beta.BetaUsage): void {
  // After a fallback the totals are the serving model's alone: `iterations` has each attempt
  const fellBack = usage.iterations?.some((iteration) => iteration.type === 'fallback_message');
  for (const part of fellBack ? usage.iterations! : [usage]) {
    used.input += part.input_tokens + (part.cache_creation_input_tokens ?? 0) + (part.cache_read_input_tokens ?? 0);
    used.output += part.output_tokens;
  }
}

/** The Claude API with its web search tool and no other (SPEC §7.3). */
export function claudeAgent({ apiKey, fetch }: { apiKey?: string; fetch?: typeof globalThis.fetch }): CuratorAgent {
  // Without this the SDK would look for a token or a sign-in profile
  if (!apiKey) throw new Error('ANTHROPIC_API_KEY is not set: the curator needs it with curator.runtime "api"');
  const system = readFileSync(new URL('../../curator/prompt.md', import.meta.url), 'utf8');
  // `logLevel` off, so that ANTHROPIC_LOG cannot print a request
  const client = new Anthropic({ apiKey, authToken: null, logLevel: 'off', fetch });

  return async (brief, signal) => {
    const messages: Anthropic.Beta.BetaMessageParam[] = [
      { role: 'user', content: `${brief}\nSearch limit: ${params.curator_max_searches} web searches.\n` },
    ];
    const texts: string[] = [];
    const used = { requests: 0, input: 0, output: 0, searches: 0 };
    let unfinished = false;
    const count = (usage: Anthropic.Beta.BetaUsage) => {
      countTokens(used, usage);
      used.searches += usage.server_tool_use?.web_search_requests ?? 0;
    };
    const started = Date.now();
    try {
      for (;;) {
        used.requests += 1;
        const stream = client.beta.messages.stream(
          {
            model,
            max_tokens: params.curator_max_tokens,
            betas: ['server-side-fallback-2026-07-01'],
            fallbacks: 'default',
            output_config: { effort },
            system,
            // `direct`: no code execution behind the search. The limit counts over the whole turn
            tools: [
              {
                type: 'web_search_20260318',
                name: 'web_search',
                allowed_callers: ['direct'],
                max_uses: params.curator_max_searches,
              },
            ],
            messages,
          },
          { signal },
        );
        let partial: Anthropic.Beta.BetaUsage | undefined;
        stream.on('streamEvent', (_event, snapshot) => {
          partial = snapshot.usage;
        });
        const message = await stream.finalMessage().catch((error: unknown) => {
          unfinished = true;
          if (partial) count(partial);
          throw safeError(error);
        });
        count(message.usage);
        // Citations split a reply into several text blocks
        texts.push(...message.content.flatMap((block) => (block.type === 'text' ? [block.text] : [])));

        if (message.stop_reason === 'end_turn') return texts.join('');
        if (message.stop_reason !== 'pause_turn') {
          throw new Error(`The curator's turn ended with ${message.stop_reason}, not a complete reply`);
        }
        if (used.requests > params.curator_max_continuations) {
          throw new Error(`The curator's turn paused more than ${params.curator_max_continuations} times`);
        }
        // Continuing would replay one model's turn to another
        if (message.content.some((block) => block.type === 'fallback')) {
          throw new Error("The curator's turn paused after a model fallback");
        }
        messages.push({ role: 'assistant', content: message.content });
      }
    } finally {
      const seconds = Math.round((Date.now() - started) / 1000);
      console.log(
        `curator: ${used.requests} requests sent, ${used.input} input tokens, ${used.output} output tokens, ` +
          `${used.searches} searches, ${seconds} s` +
          (unfinished ? '. One request did not finish: its cost is unknown, see the Claude Console' : ''),
      );
    }
  };
}

/** The tokens a call used, filled in also when it fails. */
export type Tokens = { input: number; output: number };

/** A dossier's input in, the reply's JSON out (SPEC §7.4). It throws unless the reply is complete. */
export type DossierAgent = (input: string, signal: AbortSignal, used: Tokens) => Promise<string>;

/**
 * The curator's client and settings with no tool: one request that answers in the given JSON schema. It is not retried,
 * so that a dossier is never paid for twice.
 */
export function dossierAgent({ apiKey, fetch }: { apiKey?: string; fetch?: typeof globalThis.fetch }): DossierAgent {
  // Without this the SDK would look for a token or a sign-in profile
  if (!apiKey) throw new Error('ANTHROPIC_API_KEY is not set: the dossier refresh needs it');
  const system = readFileSync(new URL('../../curator/dossier-prompt.md', import.meta.url), 'utf8');
  const client = new Anthropic({ apiKey, authToken: null, logLevel: 'off', maxRetries: 0, fetch });
  // Without the helper's `parse`, which would throw on a reply cut off and hide its stop reason
  const { type, schema } = betaZodOutputFormat(dossierReplySchema);
  const format = { type, schema };

  return async (input, signal, used) => {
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
      throw safeError(error);
    });
    countTokens(used, message.usage);
    if (message.stop_reason !== 'end_turn') {
      throw new Error(`The reply ended with ${message.stop_reason}, not complete`);
    }
    // A model that declined before a fallback may have left the start of an answer
    const served = message.content.slice(message.content.findLastIndex((block) => block.type === 'fallback') + 1);
    return served.flatMap((block) => (block.type === 'text' ? [block.text] : [])).join('');
  };
}
