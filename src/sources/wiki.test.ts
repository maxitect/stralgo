import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { SOURCE_URL } from '../source-url.js';
import { BusyError, wikiClient } from './wiki.js';

const entity = (id: string) => ({ value: `http://www.wikidata.org/entity/${id}` });
type Row = { imdb: string; item: string; genre?: string; name?: string; article?: string };
const items = (...rows: Row[]) =>
  Response.json({
    results: {
      bindings: rows.map(({ imdb, item, genre, name, article }) => ({
        imdb: { value: imdb },
        item: entity(item),
        ...(genre && { genre: genre.startsWith('Q') ? entity(genre) : { value: genre } }),
        ...(name && { name: { value: name } }),
        ...(article && { article: { value: `https://en.wikipedia.org/wiki/${article}` } }),
      })),
    },
  });
const page = (title: string, ...categories: string[]) => ({ title, categories: categories.map((name) => ({ title: `Category:${name}` })) });
const pages = (...found: object[]) => Response.json({ query: { pages: found } });
const lagging = () => Response.json({ error: { code: 'maxlag', info: 'Waiting' } }, { headers: { 'retry-after': '7' } });

const sent: { url: string; init: RequestInit }[] = [];
const waits: number[] = [];
let time = 0;
let answers: (() => Response | Promise<Response>)[] = [];
const client = (deadline?: number) =>
  wikiClient(deadline, {
    now: () => time,
    sleep: async (ms) => {
      waits.push(ms);
      time += ms;
    },
  });

beforeEach(() => {
  sent.length = 0;
  waits.length = 0;
  time = 0;
  answers = [];
  vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
    sent.push({ url, init });
    return answers.shift()!();
  });
});
afterEach(() => vi.unstubAllGlobals());

describe('Wikidata', () => {
  it('names the item, its article and its genres, one row for each genre', async () => {
    answers = [
      () =>
        items(
          { imdb: 'tt1', item: 'Q1', genre: 'Q10', name: 'heist film', article: 'First_Film_(caf%C3%A9)' },
          { imdb: 'tt1', item: 'Q1', genre: 'Q11', article: 'First_Film_(caf%C3%A9)' },
          { imdb: 'tt1', item: 'Q1', genre: 'http://www.wikidata.org/.well-known/genid/1', article: 'First_Film_(caf%C3%A9)' },
          { imdb: 'tt2', item: 'Q2' },
        ),
    ];
    expect(await client().fetchItems(['tt1', 'tt2', 'tt3'])).toEqual(
      new Map([
        ['tt1', { item: 'Q1', article: 'First Film (café)', genres: new Map([['Q10', 'heist film'], ['Q11', 'Q11']]) }],
        ['tt2', { item: 'Q2', article: null, genres: new Map() }],
      ]),
    );
  });

  it('names nothing for an id that two items claim, or that was not asked about', async () => {
    answers = [() => items({ imdb: 'tt1', item: 'Q1' }, { imdb: 'tt1', item: 'Q2' }, { imdb: 'tt9', item: 'Q9' })];
    expect(await client().fetchItems(['tt1'])).toEqual(new Map());
  });

  it('is sent public ids and nothing else, and none that is not one', async () => {
    answers = [() => items()];
    await client().fetchItems(['tt1', 'tt2']);
    const body = sent[0]!.init.body as string;
    expect(body).toContain('VALUES ?imdb { "tt1" "tt2" }');
    expect(sent[0]!.init.headers).toMatchObject({ 'user-agent': `stralgo-bot/0.0 (${SOURCE_URL})` });
    for (const bad of ['Alex', 'tt1" } DROP', '']) await expect(client().fetchItems([bad])).rejects.toThrow();
    expect(sent).toHaveLength(1);
  });
});

describe('Wikipedia', () => {
  it('gives the categories of all parts of a reply, and nothing of an article that is missing', async () => {
    answers = [
      () => Response.json({ continue: { clcontinue: 'x|y', continue: '||' }, query: { pages: [page('One', '1999 films'), { title: 'Two' }] } }),
      () => pages({ title: 'One' }, page('Two', 'Heist films'), { title: 'Gone', missing: true }),
    ];
    expect(await client().fetchCategories(['One', 'Two', 'Gone'])).toEqual(new Map([['One', ['1999 films']], ['Two', ['Heist films']]]));
    const asked = sent.map(({ url }) => new URL(url).searchParams);
    expect(asked[0]!.get('maxlag')).toBe('5');
    expect(asked[0]!.get('titles')).toBe('One|Two|Gone');
    expect(asked[1]!.get('clcontinue')).toBe('x|y');
  });

  it('is not asked about nothing', async () => {
    expect(await client().fetchCategories([])).toEqual(new Map());
    expect(sent).toHaveLength(0);
  });
});

describe('a service that is busy', () => {
  it('is left alone as long as it says, and longer each time', async () => {
    answers = [
      () => new Response('', { status: 429, headers: { 'retry-after': '120' } }),
      () => new Response('', { status: 503 }),
      lagging,
      () => pages(page('One', 'Heist films')),
    ];
    expect(await client().fetchCategories(['One'])).toEqual(new Map([['One', ['Heist films']]]));
    expect(waits).toEqual([120_000, 10_000, 20_000]);
  });

  it('is asked no more when the wait is longer than the time left', async () => {
    answers = [() => new Response('', { status: 429, headers: { 'retry-after': '600' } })];
    await expect(client(300_000).fetchCategories(['One'])).rejects.toThrow(BusyError);
    expect(sent).toHaveLength(1);
    expect(waits).toEqual([]);
  });

  it('is asked no more once the time is over, however long ago the last reply came', async () => {
    answers = [() => pages(page('One')), () => pages(page('One'))];
    const one = client(10_000);
    await one.fetchCategories(['One']);
    time = 10_100;
    await expect(one.fetchCategories(['One'])).rejects.toThrow(BusyError);
    expect(sent).toHaveLength(1);
  });

  it('is given up when it refuses again and again', async () => {
    answers = Array.from({ length: 20 }, () => lagging);
    await expect(client().fetchCategories(['One'])).rejects.toThrow(BusyError);
    expect(sent).toHaveLength(7);
  });
});

describe('a service that fails', () => {
  it('is asked again after a time-out and an error, three times in all', async () => {
    const late = () => Promise.reject(new DOMException('timed out', 'TimeoutError'));
    answers = [late, () => new Response('', { status: 502 }), () => pages(page('One', 'Heist films'))];
    expect((await client().fetchCategories(['One'])).size).toBe(1);
    answers = [late, late, late];
    await expect(client().fetchCategories(['One'])).rejects.toThrow('Wikipedia did not answer');
    expect(sent).toHaveLength(6);
  });

  it('is not asked again after a refusal of the request, or a reply of another shape', async () => {
    for (const bad of [
      () => new Response('', { status: 403 }),
      () => Response.json({ error: { code: 'badvalue' } }),
      () => Response.json({ query: { pages: [{ name: 'One' }] } }),
      () => new Response('<html>'),
    ]) {
      sent.length = 0;
      answers = [bad];
      await expect(client().fetchCategories(['One'])).rejects.toThrow();
      expect(sent).toHaveLength(1);
    }
  });
});

it('asks one thing after another, with a pause that is longer after a slow reply', async () => {
  const slow = () => {
    time += 3000;
    return pages(page('One'));
  };
  answers = [slow, () => items(), () => items()];
  const one = client();
  await one.fetchCategories(['One']);
  await one.fetchItems(['tt1']);
  await one.fetchItems(['tt2']);
  expect(waits).toEqual([5000, 500]);
});
