import { readFileSync } from 'node:fs';
import Anthropic from '@anthropic-ai/sdk';
import { params } from '../engine/params.js';

// The model and effort of trial S5 (SPEC §11, D7)
const model = 'claude-opus-5-6';
const effort = 'medium';

/** The brief in, the agent's reply out (SPEC §7.2). The signal ends the run. */
export type CuratorAgent = (brief: string, signal: AbortSignal) => Promise<string>;

// An API error's message can echo the request, which holds the brief: only its status and codes go on
function safeError(error: unknown): Error {
  if (error instanceof Anthropic.APIUserAbortError) return new Error('Claude API request stopped before it finished');
  if (!(error instanceof Anthropic.APIError)) return new Error('Claude API request failed: unreadable response');
  const code = (value: string | null | undefined) => (value && /^\w+$/.test(value) ? value : undefined);
  const details = [error.status, code(error.type), code(error.requestID)].filter(Boolean).join(' ');
  return new Error(`Claude API request failed: ${details || 'no connection, or an error in the stream'}`);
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
    const started = Date.now();
    try {
      for (;;) {
        const message = await client.beta.messages
          .stream(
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
          )
          .finalMessage()
          .catch((error: unknown) => {
            throw safeError(error);
          });
        used.requests += 1;
        used.input +=
          message.usage.input_tokens +
          (message.usage.cache_creation_input_tokens ?? 0) +
          (message.usage.cache_read_input_tokens ?? 0);
        used.output += message.usage.output_tokens;
        used.searches += message.usage.server_tool_use?.web_search_requests ?? 0;
        // Citations split a reply into several text blocks
        texts.push(...message.content.flatMap((block) => (block.type === 'text' ? [block.text] : [])));

        if (message.stop_reason === 'end_turn') return texts.join('');
        if (message.stop_reason !== 'pause_turn') {
          throw new Error(`The curator's turn ended with ${message.stop_reason}, not a complete reply`);
        }
        if (used.requests > params.curator_max_continuations) {
          throw new Error(`The curator's turn paused more than ${params.curator_max_continuations} times`);
        }
        messages.push({ role: 'assistant', content: message.content });
      }
    } finally {
      const seconds = Math.round((Date.now() - started) / 1000);
      console.log(
        `curator: ${used.requests} answered requests, ${used.input} input tokens, ${used.output} output tokens, ` +
          `${used.searches} searches, ${seconds} s`,
      );
    }
  };
}
