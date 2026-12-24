// Self-contained and free of dependencies, so that curator/host/run.sh can run it with plain `node`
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

if (import.meta.main) {
  try {
    process.stdout.write(`${extractJson(readFileSync(0, 'utf8'))}\n`);
  } catch (error) {
    console.error((error as Error).message);
    process.exitCode = 1;
  }
}
