import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { listed } from '../engine/concepts.js';
import { params } from '../engine/params.js';
import type { TitleFacts } from './categories.js';
import { RefusedError } from './category-api.js';
import { jevClient, jevDefinitions, mostJevUsd } from './jev.js';
import { jevQuestions } from './jev-questions.js';
import { standInJev } from './test-jev.js';

const film: TitleFacts = {
  name: 'Film 1',
  year: 2001,
  type: 'film',
  genres: ['Drama'],
  imdbGenres: ['Sport'],
  wikidataGenres: ['sports film'],
  wikipediaCategories: ['2000s sports films'],
  keywords: ['boxing'],
  overview: 'About 1.',
};

let printed: string[];
beforeEach(() => {
  printed = [];
  for (const method of ['log', 'warn', 'error', 'info', 'debug'] as const) {
    vi.spyOn(console, method).mockImplementation((...args) => void printed.push(args.map(String).join(' ')));
  }
});
afterEach(() => vi.restoreAllMocks());

describe('the questions', () => {
  it('are one for each category of the list, each with what a yes and a no mean', () => {
    expect(Object.keys(jevQuestions).sort()).toEqual(listed.map(({ slug }) => slug).sort());
    for (const { question, yes, no } of Object.values(jevQuestions)) {
      expect(question).toContain('{type}');
      expect(yes && no).toBeTruthy();
    }
    expect(Object.keys(jevDefinitions)).toHaveLength(listed.length);
  });

  it('of a category that was tuned hold its examples, by name and year', async () => {
    const api = standInJev(() => ({}));
    await api.client.ask(film);
    const { questions } = api.requests[0]!;
    const { yes, no, examples } = jevQuestions.whodunnit!;
    expect(questions.whodunnit!.criteria).toEqual({ true: { what: yes, examples: examples!.yes }, false: { what: no, examples: examples!.no } });
    expect(questions.sport!.criteria).toEqual({ true: jevQuestions.sport!.yes, false: jevQuestions.sport!.no });
    for (const { examples: shown } of Object.values(jevQuestions)) {
      for (const title of [...(shown?.yes ?? []), ...(shown?.no ?? [])]) expect(title).toMatch(/^.+ \(\d{4}\)$/);
    }
    // The wording that is stored says them too
    expect(jevDefinitions.whodunnit).toContain(examples!.no[0]);
  });

  it('are answered with more than is stored where a title belongs', () => {
    expect(params.jev_min_kept).toBeLessThan(params.jev_cut);
  });
});

describe('the client of Jev', () => {
  it('refuses to be made without a key', () => {
    expect(() => jevClient({})).toThrow('TYPESAFE_API_KEY is not set');
  });

  it('sends one title with a question for each category, and its public facts alone', async () => {
    const api = standInJev(() => ({ sport: 0.91, drama: 0.4 }));
    const { usd, probabilities } = await api.client.ask(film);
    expect(usd).toBeCloseTo(0.0003192, 9);
    expect(probabilities!.get(1)).toContainEqual({ category: 'sport', probability: 0.91 });
    expect(probabilities!.get(1)).toHaveLength(listed.length);

    const [request] = api.requests;
    expect(Object.keys(request!).sort()).toEqual(['model', 'questions', 'state']);
    expect(request!.model).toBe('jev-1.16.0');
    expect(request!.state).toEqual({ name: 'Film 1', year: 2001, type: 'film', genres: ['Drama'], keywords: ['boxing'], overview: 'About 1.' });
    expect(Object.keys(request!.questions).sort()).toEqual(listed.map(({ slug }) => slug).sort());
    expect(request!.questions.sport).toMatchObject({ type: 'noul', instructions: 'Does this film belong in the category "Sport"?' });
    await api.client.ask({ ...film, type: 'series' });
    expect(api.requests[1]!.questions.sport!.instructions).toBe('Does this series belong in the category "Sport"?');
    expect(api.headers[0]!.get('authorization')).toBe('Bearer jev-test-key');
  });

  it.each([
    ['another model than the one the cut was found with', { model: 'jev-1.17.0', answers: {}, usage: { input_tokens: 1e6 } }, 0.042],
    ['a question left out', { model: 'jev-1.16.0', answers: { drama: { type: 'noul', noul: 0.9 } }, usage: { input_tokens: 1e6 } }, 0.042],
    ['a probability that is none', { model: 'jev-1.16.0', answers: { drama: { type: 'noul', noul: 7 } }, usage: { input_tokens: 1e6 } }, 0.042],
    ['no usage', { model: 'jev-1.16.0', answers: {} }, mostJevUsd],
    ['nothing it could be', 'Sorry', mostJevUsd],
  ])('gives no answer for %s, which was paid for', async (_case, reply, usd) => {
    const api = standInJev();
    api.reply = () => reply;
    const answer = await api.client.ask(film);
    expect(answer.probabilities).toBeUndefined();
    expect(answer.usd).toBeCloseTo(usd, 9);
  });

  it.each([
    ['down', true, true], [429, true, true], [529, true, true], [401, true, false], [422, true, false],
    ['lost', false, false], [408, false, false], [500, false, false], [503, false, false],
  ] as const)('sends once, tells a refusal from a call that may have been billed, and never says the key: %s', async (kind, refused, passing) => {
    const api = standInJev();
    api.trouble.push({ kind, times: 9 });
    const error = await api.client.ask(film).then(() => undefined, (one: unknown) => one);
    expect(error).toBeInstanceOf(Error);
    expect(error instanceof RefusedError).toBe(refused);
    if (refused) expect((error as RefusedError).passing).toBe(passing);
    expect(api.trouble[0]!.times).toBe(8);
    expect([JSON.stringify(error, Object.getOwnPropertyNames(error)), ...printed].join()).not.toContain('jev-test-key');
  });
});
