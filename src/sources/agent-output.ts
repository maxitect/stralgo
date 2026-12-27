// Self-contained and free of dependencies, so that curator/host/run.sh can run it with plain `node`
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';

/** Where the object that opens at `start` closes, or -1. */
function closingBrace(text: string, start: number): number {
  let depth = 0;
  let inString = false;
  for (let index = start; index < text.length; index++) {
    const char = text[index];
    if (inString) {
      if (char === '\\') index++;
      else if (char === '"') inString = false;
    } else if (char === '"') inString = true;
    else if (char === '{') depth++;
    else if (char === '}' && --depth === 0) return index;
  }
  return -1;
}

// Far above the braces of a reply in prose, or of the picks inside a broken object
const maxAttempts = 100;

/**
 * The one JSON object with a `picks` list in an agent's reply, whatever text surrounds it. The ingest validates it.
 * Two such objects are refused: one of them may be a page's. An error says nothing of the reply, which may quote
 * the brief.
 */
export function extractJson(reply: string): string {
  let found: string | undefined;
  let attempts = 0;
  for (let start = reply.indexOf('{'); start !== -1; start = reply.indexOf('{', start + 1)) {
    if (++attempts > maxAttempts) throw new Error('The agent reply holds too many braces to read');
    const end = closingBrace(reply, start);
    if (end === -1) continue;
    const candidate = reply.slice(start, end + 1);
    let picks: unknown;
    try {
      ({ picks } = JSON.parse(candidate) as { picks?: unknown });
    } catch {
      continue;
    }
    // Only top-level objects count: what a parsed one holds is skipped
    start = end;
    if (!Array.isArray(picks)) continue;
    if (found !== undefined) throw new Error('The agent returned more than one JSON object with picks');
    found = candidate;
  }
  if (found === undefined) throw new Error('The agent returned no JSON object with picks');
  return found;
}

type Event = {
  type?: string;
  subtype?: string;
  model?: string;
  is_error?: boolean;
  result?: string;
  /** With `--json-schema`, the reply that fits it. */
  structured_output?: unknown;
  total_cost_usd?: number;
  modelUsage?: Record<string, Partial<Record<'inputTokens' | 'cacheReadInputTokens' | 'cacheCreationInputTokens' | 'outputTokens' | 'webSearchRequests', number>>>;
  message?: { content?: unknown };
  tool_use_result?: unknown;
};
type Block = { type?: string; id?: string; name?: string; input?: { query?: unknown }; tool_use_id?: string };
type Search = { query: string; error: string | null; results: { url: string; title: string }[] };

const blocksOf = (event: Event): Block[] => (Array.isArray(event.message?.content) ? (event.message.content as Block[]) : []);

/** The addresses and titles a search returned, or nothing when it was refused or failed: Claude Code then gives a text. */
function resultsOf(result: unknown): Search['results'] | undefined {
  const { results } = (typeof result === 'object' && result !== null ? result : {}) as { results?: unknown };
  if (!Array.isArray(results)) return undefined;
  const lists = results.flatMap((one: unknown) => {
    const { content } = (typeof one === 'object' && one !== null ? one : {}) as { content?: unknown };
    return Array.isArray(content) ? [content as unknown[]] : [];
  });
  if (!lists.length) return undefined;
  return lists.flat().flatMap((one) => {
    const { url, title } = (one ?? {}) as { url?: unknown; title?: unknown };
    return typeof url === 'string' ? [{ url, title: typeof title === 'string' ? title : '' }] : [];
  });
}

/**
 * One call of headless Claude Code as `curatorCallSchema` has it, from its `stream-json` output (SPEC §7.5). `given` is
 * what the run could still use when the call began. The agent's own error text is left out: it can quote the brief.
 */
export function callOf(
  stream: string,
  { prompt, sent, status, startedAt, given }: { prompt: string; sent: string; status: number; startedAt: Date; given: { searches: number; seconds: number; usd: number } },
  now = new Date(),
) {
  const events = stream.split('\n').flatMap((line): Event[] => {
    try {
      const event: unknown = JSON.parse(line);
      return typeof event === 'object' && event !== null ? [event] : [];
    } catch {
      // A line cut off by the timeout
      return [];
    }
  });
  const searches: Search[] = [];
  const asked = new Map<string, Search>();
  for (const event of events) {
    for (const block of blocksOf(event)) {
      if (block.type === 'tool_use' && block.name === 'WebSearch' && block.id) {
        const search: Search = { query: typeof block.input?.query === 'string' ? block.input.query : '', error: 'no result', results: [] };
        asked.set(block.id, search);
        searches.push(search);
      }
      const search = block.type === 'tool_result' ? asked.get(block.tool_use_id ?? '') : undefined;
      if (!search) continue;
      const results = resultsOf(event.tool_use_result);
      search.error = results ? null : 'refused or failed';
      search.results = results ?? [];
    }
  }
  const end = events.findLast((event) => event.type === 'result');
  const used = Object.values(end?.modelUsage ?? {});
  const total = (...names: (keyof (typeof used)[number])[]) => used.reduce((sum, one) => sum + names.reduce((all, name) => all + (one[name] ?? 0), 0), 0);
  const error =
    status !== 0
      ? `The agent failed with status ${status}${status === 124 ? ', out of time' : ''}`
      : !end
        ? 'The agent ended without a result'
        : end.is_error || end.subtype !== 'success'
          ? `The agent ended with ${/^\w+$/.test(end.subtype ?? '') ? end.subtype : 'an error'}`
          : null;
  const usd = end?.total_cost_usd ?? null;
  return {
    runtime: 'host',
    promptVersion: createHash('sha256').update(prompt).digest('hex').slice(0, 12),
    model: events.find((event) => event.type === 'system' && event.subtype === 'init')?.model ?? null,
    sent,
    reply: end?.structured_output === undefined ? (end?.result ?? '') : JSON.stringify(end.structured_output),
    error,
    searches,
    startedAt: startedAt.toISOString(),
    finishedAt: now.toISOString(),
    inputTokens: total('inputTokens', 'cacheReadInputTokens', 'cacheCreationInputTokens'),
    outputTokens: total('outputTokens'),
    costUsd: usd,
    left: {
      searches: given.searches - Math.max(total('webSearchRequests'), searches.filter((search) => search.error === null).length),
      seconds: given.seconds - (now.getTime() - startedAt.getTime()) / 1000,
      usd: given.usd - (usd ?? given.usd),
    },
  };
}

// Run by curator/host/run.sh: the agent's stream on standard input, what it was sent on file descriptor 3, and the call
// as one line on standard output. `argv` is the prompt's path, the agent's status, the start in seconds
// since 1970, and the searches, seconds and dollars that were left at the start
if (import.meta.main) {
  const [path = '', status, started, searches, seconds, usd] = process.argv.slice(2);
  const call = callOf(readFileSync(0, 'utf8'), {
    prompt: readFileSync(path, 'utf8'),
    sent: readFileSync(3, 'utf8'),
    status: Number(status),
    startedAt: new Date(Number(started) * 1000),
    given: { searches: Number(searches), seconds: Number(seconds), usd: Number(usd) },
  });
  process.stdout.write(`${JSON.stringify(call)}\n`);
}
