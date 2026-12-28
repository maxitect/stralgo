import { jevClient, jevModel } from './jev.js';

type Request = {
  model: string;
  state: { name: string; type: string };
  questions: Record<string, { type: string; instructions: string; criteria: Record<'true' | 'false', string> }>;
};

/**
 * A stand-in for TypeSafe's API, behind the real client: each question gets 0.02 but for those that `judge` names.
 * Nothing leaves the process. `trouble` makes the next calls fail: `down` never left, `lost` was taken and not answered.
 */
export function standInJev(judge: (title: Request['state']) => Record<string, number> = () => ({ drama: 0.99 })) {
  const state = {
    judge,
    /** What was asked, in the order it went. */
    requests: [] as Request[],
    headers: [] as Headers[],
    trouble: [] as { kind: 'lost' | 'down' | number; times: number }[],
    /** Takes the place of a whole reply. */
    reply: undefined as undefined | (() => unknown),
  };
  const fetch: typeof globalThis.fetch = async (_url, init) => {
    const wrong = state.trouble.find(({ times }) => times > 0);
    if (wrong) wrong.times -= 1;
    if (wrong?.kind === 'down') throw new TypeError('fetch failed', { cause: Object.assign(new Error('getaddrinfo'), { code: 'ENOTFOUND' }) });
    const request = JSON.parse(String(init!.body)) as Request;
    state.requests.push(request);
    state.headers.push(new Headers(init!.headers));
    if (wrong?.kind === 'lost') throw new TypeError('fetch failed');
    if (wrong) return new Response('{"detail":"no"}', { status: Number(wrong.kind) });
    if (state.reply) return Response.json(state.reply());
    const given = state.judge(request.state);
    const answers = Object.fromEntries(Object.keys(request.questions).map((slug) => [slug, { type: 'noul', noul: given[slug] ?? 0.02 }]));
    return Response.json({ model: jevModel, answers, usage: { input_tokens: 7600, output_tokens: 1936 } });
  };
  return Object.assign(state, {
    client: jevClient({ apiKey: 'jev-test-key', fetch }),
    names: () => state.requests.map((request) => request.state.name),
  });
}
