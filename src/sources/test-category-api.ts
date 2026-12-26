import { categoriesInput } from './categories.js';
import { categoryClient } from './category-api.js';

type Sent = { system: string; messages: { content: string }[]; model: string; max_tokens: number };
type Asked = ReturnType<typeof asked>[number];
type Named = { category: string; verdict?: 'about' | 'unsure'; reason?: string }[];

const asked = (request: Sent) =>
  JSON.parse(request.messages[0]!.content) as ({ number: number } & Parameters<typeof categoriesInput>[0][number])[];
const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/**
 * A stand-in for the Claude API, behind the real client: batches and single requests, answered from `judge`. Nothing
 * leaves the process. `trouble` makes the next calls of a path fail (`down`: no network, `broken`: the connection went
 * before the API had it all), or loses the reply after the API took the call.
 */
export function standIn(judge: (title: Asked) => Named = () => [{ category: 'drama' }]) {
  const batches = new Map<string, { created: string; ended: boolean; requests: { custom_id: string; params: Sent }[] }>();
  const trouble: { path: 'batch' | 'message' | 'results' | 'any'; kind: 'lost' | 'down' | 'broken' | number; times: number }[] = [];
  const calls: string[] = [];
  const usage = { input_tokens: 10_000, output_tokens: 3_000 };
  const state = {
    judge,
    /** Takes the place of a whole reply. */
    reply: undefined as undefined | ((request: Sent) => object),
    calls,
    trouble,
    batches,
    /** Titles sent, by name, in the order they went. */
    titles: [] as string[],
    /** When a batch is made, by the API's clock. */
    clock: () => new Date(),
    end: () => batches.forEach((batch) => (batch.ended = true)),
  };
  const message = (request: Sent) => ({
    stop_reason: 'end_turn',
    usage,
    content: [
      {
        type: 'text',
        text: JSON.stringify({
          titles: asked(request).map((title) => ({
            number: title.number,
            categories: state.judge(title).map((one) => ({ verdict: 'about', reason: 'Made up for a test.', ...one })),
          })),
        }),
      },
    ],
    ...state.reply?.(request),
  });

  const fetch: typeof globalThis.fetch = async (input, init) => {
    const { pathname } = new URL(input instanceof Request ? input.url : input);
    const post = init?.method?.toUpperCase() === 'POST';
    const path = pathname.endsWith('/results') ? 'results' : pathname.endsWith('/batches') && post ? 'batch' : pathname.endsWith('/messages') ? 'message' : 'look';
    calls.push(path);
    const wrong = trouble.find((one) => one.times > 0 && (one.path === path || one.path === 'any'));
    if (wrong) wrong.times -= 1;
    // As Node says it when there is no network
    if (wrong?.kind === 'down') throw new TypeError('fetch failed', { cause: Object.assign(new Error('getaddrinfo'), { code: 'ENOTFOUND' }) });
    if (wrong?.kind === 'broken') throw new TypeError('fetch failed');
    if (typeof wrong?.kind === 'number') return json({ type: 'error', error: { type: 'api_error', message: 'no' } }, wrong.kind);
    const answer = () => {
      if (path === 'message') {
        const request = JSON.parse(String(init!.body)) as Sent;
        state.titles.push(...asked(request).map((title) => title.name));
        return json(message(request));
      }
      if (path === 'batch') {
        const { requests } = JSON.parse(String(init!.body)) as { requests: { custom_id: string; params: Sent }[] };
        state.titles.push(...requests.flatMap((one) => asked(one.params).map((title) => title.name)));
        const id = `msgbatch_${batches.size + 1}`;
        batches.set(id, { created: state.clock().toISOString(), ended: false, requests });
        return json({ id, processing_status: 'in_progress' });
      }
      const show = (id: string) => ({
        id,
        created_at: batches.get(id)!.created,
        processing_status: batches.get(id)!.ended ? 'ended' : 'in_progress',
        results_url: `https://api.anthropic.com/v1/messages/batches/${id}/results`,
      });
      if (pathname.endsWith('/batches')) return json({ data: [...batches.keys()].reverse().map(show), has_more: false });
      const id = pathname.split('/')[4]!;
      if (!batches.has(id)) return json({ type: 'error', error: { type: 'not_found_error', message: 'no' } }, 404);
      if (path !== 'results') return json(show(id));
      const lines = batches.get(id)!.requests.map(({ custom_id, params }) =>
        JSON.stringify({ custom_id, result: { type: 'succeeded', message: message(params) } }),
      );
      return new Response(lines.join('\n'), { headers: { 'content-type': 'application/x-jsonl' } });
    };
    const response = answer();
    if (wrong?.kind === 'lost') throw new TypeError('fetch failed');
    return response;
  };
  return Object.assign(state, { client: categoryClient({ apiKey: 'test-key', fetch }) });
}
