import { createHash } from 'node:crypto';
import { z } from 'zod';
import type { TitleFacts } from './categories.js';
import { type Answer, neverSent, RefusedError } from './category-api.js';
import { type JevQuestion, jevQuestions } from './jev-questions.js';

// TypeSafe's classification model: which version, how it is asked, how its reply is read and what it costs
// (https://docs.typesafe.ai/api/system-one, read on 28 December 2026)

// Pinned: the cut was found with this version (SPEC §11, D53)
export const jevModel = 'jev-1.16.0';
const URL = 'https://api.typesafe.ai/v1/systemone';
// USD per million input tokens: the standard price, https://docs.typesafe.ai/models. Output is free
const PRICE = 0.042;
// The API refuses a longer request, so none can cost more
const MOST_TOKENS = 64_000;
const TIMEOUT_MS = 60_000;

const costUsd = (tokens: number) => (tokens * PRICE) / 1e6;
export const mostJevUsd = costUsd(MOST_TOKENS);
/** What a title usually costs: about 8,500 tokens, nearly all of them the questions (SPEC §11, D53 and D63). */
export const usualJevUsd = costUsd(8500);

/** The wording the titles are sorted by. The cut is no part of it. */
export const jevHash = createHash('sha256').update(JSON.stringify(jevQuestions)).digest('hex');
export const jevDefinitions = Object.fromEntries(
  Object.entries(jevQuestions).map(([category, { question, yes, no, examples }]) => [
    category,
    [`${question} Yes: ${yes} No: ${no}`, examples && `Such as, yes: ${examples.yes.join('; ')}. No: ${examples.no.join('; ')}.`].filter(Boolean).join(' '),
  ]),
);

/** The public facts that the cut was found with: those of IMDb, Wikidata and Wikipedia were not among them. */
const stateOf = ({ name, year, type, genres, keywords, overview }: TitleFacts) => ({ name, year, type, genres, keywords, overview });

type Questions = Readonly<Record<string, JevQuestion>>;
const questionsFor = (questions: Questions, type: TitleFacts['type']) =>
  Object.fromEntries(
    Object.entries(questions).map(([category, { question, yes, no, examples }]) => [
      category,
      {
        type: 'noul',
        instructions: question.replace('{type}', type),
        criteria: examples
          ? { true: { what: yes, examples: examples.yes }, false: { what: no, examples: examples.no } }
          : { true: yes, false: no },
      },
    ]),
  );

const usageSchema = z.object({ usage: z.object({ input_tokens: z.int().nonnegative() }) });
const answersSchema = z.object({
  model: z.literal(jevModel),
  answers: z.record(z.string(), z.object({ type: z.literal('noul'), noul: z.number().min(0).max(1) })),
});

function answerOf(reply: unknown, questions: Questions): Answer {
  const used = usageSchema.safeParse(reply);
  const usd = used.success ? costUsd(used.data.usage.input_tokens) : mostJevUsd;
  const parsed = answersSchema.safeParse(reply);
  // Paid for all the same
  if (!parsed.success) return { usd };
  const { answers } = parsed.data;
  const probabilities = Object.keys(questions).flatMap((category) =>
    answers[category] ? [{ category, probability: answers[category].noul }] : [],
  );
  const whole = probabilities.length === Object.keys(questions).length;
  return whole ? { usd, probabilities: new Map([[1, probabilities]]) } : { usd };
}

/** Jev for the categories: one title a request with a question for each category, public catalogue facts alone (SPEC §8.3). */
export function jevClient({ apiKey, fetch = globalThis.fetch }: { apiKey?: string; fetch?: typeof globalThis.fetch }) {
  if (!apiKey) throw new Error('TYPESAFE_API_KEY is not set: Jev needs it');
  return {
    /** `questions`: others than today's, to try a wording (`scripts/tune-jev.ts`). */
    ask: async (title: TitleFacts, questions: Questions = jevQuestions): Promise<Answer> => {
      let response: Response;
      let text: string;
      try {
        response = await fetch(URL, {
          method: 'POST',
          headers: { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' },
          body: JSON.stringify({ model: jevModel, state: stateOf(title), questions: questionsFor(questions, title.type) }),
          signal: AbortSignal.timeout(TIMEOUT_MS),
        });
        text = await response.text();
      } catch (error) {
        // The cause is left out: it could quote the request
        const failure = new Error('Jev did not answer');
        throw neverSent(error) ? new RefusedError(failure, true) : failure;
      }
      if (!response.ok) {
        const failure = new Error(`Jev refused the request: HTTP ${response.status}`);
        if (response.status === 429 || response.status === 529) throw new RefusedError(failure, true);
        throw response.status < 500 && response.status !== 408 ? new RefusedError(failure, false) : failure;
      }
      try {
        return answerOf(JSON.parse(text), questions);
      } catch {
        return { usd: mostJevUsd };
      }
    },
  };
}

export type JevClient = ReturnType<typeof jevClient>;
