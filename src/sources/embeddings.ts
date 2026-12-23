import { setTimeout as sleep } from 'node:timers/promises';
import { z } from 'zod';
import { currentModel } from '../db/schema/embeddings.js';

const API_URL = `https://generativelanguage.googleapis.com/v1beta/models/${currentModel.id}:batchEmbedContents`;
const TIMEOUT_MS = 120_000;
const ATTEMPTS = 6;
const MAX_DELAY_SECONDS = 60;
// The model's format for a document with no separate title (SPEC §4.6)
const PREFIX = 'title: none | text: ';

/** The most documents the API takes in one request. */
export const BATCH_SIZE = 100;
export const KEY_REJECTED = 'Gemini rejected GEMINI_API_KEY';

export const embeddingsSchema = z.object({
  embeddings: z.array(z.object({ values: z.array(z.number()).length(currentModel.dimension) })),
  usageMetadata: z.object({ promptTokenCount: z.number().int().nonnegative() }).optional(),
});

const errorSchema = z.object({
  error: z.object({
    status: z.string(),
    details: z.array(z.object({ reason: z.string().optional() })).optional(),
  }),
});

/** Names the refusal by its status only: a provider may quote the request, key included, in the rest of its answer. */
async function refusal(response: Response): Promise<Error & { retry: boolean }> {
  const body = await response.text();
  let detail: z.infer<typeof errorSchema>['error'] | undefined;
  try {
    detail = errorSchema.parse(JSON.parse(body)).error;
  } catch {
    // Not every refusal comes from the API itself
  }
  const keyRejected =
    response.status === 401 ||
    response.status === 403 ||
    detail?.details?.some(({ reason }) => reason === 'API_KEY_INVALID');
  const what = keyRejected ? KEY_REJECTED : 'Gemini refused a batch';
  return Object.assign(new Error(`${what}${detail ? ` (${detail.status})` : ''}: HTTP ${response.status}`), {
    // A daily quota does not clear by waiting
    retry: (response.status === 429 && !body.includes('PerDay')) || response.status >= 500,
  });
}

function parseResponse(payload: unknown, expected: number) {
  const parsed = embeddingsSchema.safeParse(payload);
  if (!parsed.success) {
    const [issue] = parsed.error.issues;
    throw new Error(`Gemini returned an unexpected response at ${issue!.path.join('.')}: ${issue!.message}`);
  }
  const { embeddings, usageMetadata } = parsed.data;
  if (embeddings.length !== expected) {
    throw new Error(`Gemini returned ${embeddings.length} vectors for ${expected} documents`);
  }
  return { vectors: embeddings.map(({ values }) => values), tokens: usageMetadata?.promptTokenCount ?? 0 };
}

/** One vector per document, in order, and the tokens billed for them. */
export async function embedDocuments(documents: string[], { apiKey }: { apiKey: string }) {
  const requests = documents.map((document) => ({
    model: `models/${currentModel.id}`,
    content: { parts: [{ text: PREFIX + document }] },
    embedContentConfig: { outputDimensionality: currentModel.dimension },
  }));
  const body = JSON.stringify({ requests });
  for (let attempt = 1; ; attempt++) {
    let response: Response | undefined;
    let failure: Error & { retry: boolean };
    try {
      response = await fetch(API_URL, {
        method: 'POST',
        headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey },
        body,
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
      if (response.ok) return parseResponse(await response.json(), documents.length);
      failure = await refusal(response);
    } catch (error) {
      // A connection that drops or times out is worth asking again; an answer that arrived is not
      if (response?.ok) throw error;
      failure = Object.assign(new Error('Gemini could not be reached', { cause: error }), { retry: true });
    }
    if (!failure.retry || attempt === ATTEMPTS) throw failure;
    const seconds = Number(response?.headers.get('retry-after')) || Math.min(MAX_DELAY_SECONDS, 5 * 2 ** attempt);
    await sleep(1000 * seconds);
  }
}
