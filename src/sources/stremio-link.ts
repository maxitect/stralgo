import { z } from 'zod';

// Signing in with a code, as `stremio-core` does (`src/types/api/request.rs`, `LinkRequest`). Undocumented by Stremio
const LINK_URL = 'https://link.stremio.com/api/v2';
const TIMEOUT_MS = 10_000;
/** What `read` answers until a code is approved, and for a code it does not know. */
const NOT_APPROVED = 101;

const stremioAddress = z.url({ protocol: /^https$/, hostname: /(^|\.)(stremio\.com|strem\.io)$/ });

const reply = <Result extends z.ZodType>(result: Result) =>
  z.union([z.object({ error: z.object({ code: z.number() }) }), z.object({ result })]);

const codeSchema = z.object({ code: z.string().regex(/^[\w-]{1,64}$/), link: stremioAddress });
const keySchema = z.object({ authKey: z.string().min(1) });

/**
 * No error here quotes the address or the reply: the one holds the code, the other may hold the key. `undefined` is an
 * outage, which may pass.
 */
async function ask<Result extends z.ZodType>(path: string, result: Result) {
  try {
    const response = await fetch(`${LINK_URL}/${path}`, { redirect: 'error', signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!response.ok) return undefined;
    return reply(result).safeParse(await response.json()).data;
  } catch {
    return undefined;
  }
}

/** A new code, and the address at which it is approved. */
export async function createLink(): Promise<z.infer<typeof codeSchema>> {
  const body = await ask('create?type=Create', codeSchema);
  if (!body || 'error' in body) throw new Error('Stremio gave no code');
  return body.result;
}

/** The auth key once the code is approved. `refused` when Stremio answers with any error but "not yet". */
export async function readLink(
  code: string,
): Promise<{ state: 'approved'; authKey: string } | { state: 'waiting' } | { state: 'refused' }> {
  const body = await ask(`read?${new URLSearchParams({ type: 'Read', code })}`, keySchema);
  if (!body) return { state: 'waiting' };
  if ('error' in body) return body.error.code === NOT_APPROVED ? { state: 'waiting' } : { state: 'refused' };
  return { state: 'approved', authKey: (body.result as z.infer<typeof keySchema>).authKey };
}
