import { z } from 'zod';

// `src/types/rating/` of `stremio-core`, tag `stremio-core-web-v0.72.0`. Stremio documents it nowhere
const LIKES_URL = 'https://likes.stremio.com/api';
const TIMEOUT_MS = 30_000;

/** What Stremio says of a title for the account. `watched` is sent by its player, and is no opinion. */
const statusSchema = z.enum(['watched', 'liked', 'loved']).nullable();
export type LikeStatus = z.infer<typeof statusSchema>;

// The field must be there: another reply with status 200 would else read as a title with no status, and be written over
const getReplySchema = z.object({ status: statusSchema });
const sendReplySchema = z.object({ message: z.string() });

type Media = { id: string; type: 'movie' | 'series' };

/**
 * One call to the likes of the account. Reading puts the key into the address, which is how the service is made, so no
 * error holds the address, the reply or what `fetch` itself threw.
 */
async function call<Schema extends z.ZodType>(schema: Schema, path: string, init?: RequestInit): Promise<z.infer<Schema>> {
  let response: Response;
  try {
    response = await fetch(`${LIKES_URL}/${path}`, {
      ...init,
      headers: { 'content-type': 'application/json' },
      // Followed, a redirect would hand the key to another host
      redirect: 'error',
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    throw new Error('Stremio’s likes did not answer');
  }
  if (!response.ok) throw new Error(`Stremio’s likes did not answer: HTTP ${response.status}`);
  const reply = schema.safeParse(await response.json().catch(() => undefined));
  if (!reply.success) throw new Error('Stremio’s likes gave a reply that could not be read');
  return reply.data;
}

export async function readLikeStatus(authKey: string, { id, type }: Media): Promise<LikeStatus> {
  const query = new URLSearchParams({ authToken: authKey, mediaId: id, mediaType: type });
  return (await call(getReplySchema, `get_status?${query}`)).status;
}

export async function sendLikeStatus(authKey: string, { id, type }: Media, status: LikeStatus): Promise<void> {
  await call(sendReplySchema, 'send', {
    method: 'POST',
    body: JSON.stringify({ authToken: authKey, mediaId: id, mediaType: type, status }),
  });
}
