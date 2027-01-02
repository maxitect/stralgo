import { setTimeout as wait } from 'node:timers/promises';
import { z } from 'zod';
import { SOURCE_URL } from '../source-url.js';

// The second version of Wikidata's query service. The first is switched off on 30 June 2027
const WIKIDATA_URL = 'https://query-next.wikidata.org/sparql';
const WIKIPEDIA_URL = 'https://en.wikipedia.org/w/api.php';
// Wikimedia asks for the project and where to write to, and gives a client without them a tenth of the requests
const HEADERS = { 'user-agent': `stralgo-bot/0.0 (${SOURCE_URL})` };
const TIMEOUT_MS = 70_000;
// Both services count requests, and Wikipedia asks for a longer pause after one that took it over a second
const PAUSE_MS = 500;
const LONG_PAUSE_MS = 5000;
const LEAST_WAIT_MS = 5000;
const FAILURES = 3;
const REFUSALS = 6;
// Seconds that Wikipedia's databases may lag behind, over which a request is refused
const MAXLAG = '5';
// Wikipedia takes no more articles in one request
export const WIKI_BATCH = 50;

/** A service refused more requests for now, or there is no time left to wait for it. */
export class BusyError extends Error {}

const uri = z.object({ value: z.string() });
export const wikidataReplySchema = z.object({
  results: z.object({
    bindings: z.array(
      z.object({ imdb: uri, item: uri, genre: uri.optional(), name: uri.optional(), article: uri.optional() }),
    ),
  }),
});

export const wikipediaReplySchema = z.object({
  continue: z.record(z.string(), z.string()).optional(),
  query: z.object({
    pages: z.array(
      z.object({
        title: z.string(),
        missing: z.boolean().optional(),
        categories: z.array(z.object({ title: z.string().startsWith('Category:') })).optional(),
      }),
    ),
  }),
});
const errorSchema = z.object({ error: z.object({ code: z.string() }) });

/** What Wikidata says of a title: its item, the article about that item, and the genres by their ids. */
export type WikiItem = { item: string; article: string | null; genres: Map<string, string> };

const idOf = (address: string) => z.string().regex(/^Q[1-9]\d*$/).parse(address.slice(address.lastIndexOf('/') + 1));
const articleOf = (address: string) => decodeURIComponent(address.slice(address.indexOf('/wiki/') + 6)).replaceAll('_', ' ');

// `wdt:` leaves out what editors marked as outdated or wrong
const queryOf = (imdbIds: readonly string[]) => `PREFIX wdt: <http://www.wikidata.org/prop/direct/>
PREFIX rdfs: <http://www.w3.org/2000/01/rdf-schema#>
PREFIX schema: <http://schema.org/>
SELECT ?imdb ?item ?genre ?name ?article WHERE {
  VALUES ?imdb { ${imdbIds.map((id) => `"${id}"`).join(' ')} }
  ?item wdt:P345 ?imdb .
  OPTIONAL { ?item wdt:P136 ?genre . OPTIONAL { ?genre rdfs:label ?name . FILTER(LANG(?name) = "en") } }
  OPTIONAL { ?article schema:about ?item ; schema:isPartOf <https://en.wikipedia.org/> }
}`;

/** The wait a refusal asks for: seconds, or a date. */
function retryAfterMs(response: Response, now: number): number {
  const said = response.headers.get('retry-after') ?? '';
  const ms = /^\d+$/.test(said) ? Number(said) * 1000 : Date.parse(said) - now;
  return Number.isFinite(ms) ? ms : 0;
}

/**
 * Asks Wikidata and Wikipedia, one request after another whichever of the two it is for. After `deadline` nothing more
 * is asked, nor waited for.
 */
export function wikiClient(deadline = Infinity, { now, sleep }: { now: () => number; sleep: (ms: number) => Promise<unknown> } = { now: Date.now, sleep: wait }) {
  let next = 0;
  const pause = async (ms: number) => {
    if (now() + ms >= deadline) throw new BusyError('No time is left');
    if (ms > 0) await sleep(ms);
  };

  async function ask<T extends z.ZodType>(name: string, schema: T, url: string, init: RequestInit = {}): Promise<z.output<T>> {
    let failures = 0;
    for (let refusals = 0; ; ) {
      await pause(Math.max(next - now(), 0));
      const started = now();
      let response: Response;
      let text: string;
      try {
        response = await fetch(url, { ...init, headers: { ...HEADERS, ...init.headers }, signal: AbortSignal.timeout(TIMEOUT_MS) });
        text = await response.text();
      } catch (error) {
        next = now() + LONG_PAUSE_MS;
        if (++failures >= FAILURES) throw new Error(`${name} did not answer`, { cause: error });
        continue;
      }
      next = now() + (now() - started > 1000 ? LONG_PAUSE_MS : PAUSE_MS);
      const payload = response.ok ? (JSON.parse(text) as unknown) : undefined;
      const refused = errorSchema.safeParse(payload).data?.error.code;
      if (response.status === 429 || response.status === 503 || refused === 'maxlag' || refused === 'ratelimited') {
        if (++refusals > REFUSALS) throw new BusyError(`${name} refused ${refusals} requests in a row`);
        next = now() + Math.max(retryAfterMs(response, now()), LEAST_WAIT_MS * 2 ** (refusals - 1));
        continue;
      }
      if (refused) throw new Error(`${name} refused the request: ${refused}`);
      if (response.status >= 500 && ++failures < FAILURES) {
        next = now() + LONG_PAUSE_MS;
        continue;
      }
      if (!response.ok) throw new Error(`${name} returned HTTP ${response.status}`);
      return schema.parse(payload);
    }
  }

  return {
    /** The item of each title that has one. An id that two items claim names neither. */
    async fetchItems(imdbIds: readonly string[]): Promise<Map<string, WikiItem>> {
      const query = queryOf(z.array(z.string().regex(/^tt\d+$/)).max(WIKI_BATCH).parse(imdbIds));
      const { results } = await ask('Wikidata', wikidataReplySchema, WIKIDATA_URL, {
        method: 'POST',
        headers: { accept: 'application/sparql-results+json', 'content-type': 'application/sparql-query' },
        body: query,
      });
      const found = new Map<string, WikiItem>();
      for (const [imdbId, rows] of Map.groupBy(results.bindings, ({ imdb }) => imdb.value)) {
        const [first] = rows;
        if (!imdbIds.includes(imdbId) || rows.some(({ item }) => item.value !== first!.item.value)) continue;
        found.set(imdbId, {
          item: idOf(first!.item.value),
          article: first!.article ? articleOf(first!.article.value) : null,
          genres: new Map(
            rows.flatMap(({ genre, name }) => {
              // "Unknown" is a value there, and no item
              if (!genre?.value.startsWith('http://www.wikidata.org/entity/')) return [];
              return [[idOf(genre.value), name?.value ?? idOf(genre.value)]];
            }),
          ),
        });
      }
      return found;
    },

    /** The categories of each article that is there, but for those that only editors see. A redirect is not followed. */
    async fetchCategories(articles: readonly string[]): Promise<Map<string, string[]>> {
      const found = new Map<string, string[]>();
      if (!articles.length) return found;
      const params = {
        action: 'query',
        format: 'json',
        formatversion: '2',
        maxlag: MAXLAG,
        prop: 'categories',
        clshow: '!hidden',
        cllimit: 'max',
        titles: articles.slice(0, WIKI_BATCH).join('|'),
      };
      for (let more: Record<string, string> | undefined = {}; more; ) {
        const reply: z.output<typeof wikipediaReplySchema> = await ask(
          'Wikipedia',
          wikipediaReplySchema,
          `${WIKIPEDIA_URL}?${new URLSearchParams({ ...params, ...more })}`,
        );
        for (const { title, missing, categories = [] } of reply.query.pages) {
          if (missing) continue;
          found.set(title, [...(found.get(title) ?? []), ...categories.map((one) => one.title.slice('Category:'.length))]);
        }
        more = reply.continue;
      }
      return found;
    },
  };
}

export type WikiClient = ReturnType<typeof wikiClient>;
