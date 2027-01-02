// SPEC §8.3: the search that forgives. PostgreSQL finds what may be meant, by its indexes, and `spelling.ts` says how
// well each name answers
import { and, countDistinct, eq, inArray, sql, type SQL } from 'drizzle-orm';
import { conceptNames, entityKey, imdbCounterparts, listed } from '../engine/concepts.js';
import { params } from '../engine/params.js';
import { placed } from '../engine/placed.js';
import { getDb, type HouseholdDb, type Queries, whenHouseholdGoes } from './index.js';
import { readPeopleFacts } from './people.js';
import {
  categoryCorrections,
  companies,
  networks,
  people,
  titleCompanies,
  titleJudgements,
  titleNetworks,
  titlePeople,
  titles,
} from './schema/index.js';
import { allowedTypos, distance, match, type Match, needed, type Query, rank, small, terms, type Variants } from './spelling.js';
import { readListedTitles } from './tastes.js';

/** What a search takes of what was typed. */
const MAX_WORDS = 8;

/** A name in lower case without accents, runs of space as one. */
export const folded = (name: string) =>
  name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/\s+/g, ' ').trim().toLowerCase();

async function readQuery(text: string): Promise<Query | undefined> {
  const { rows } = await getDb().execute<{ fold: string; words: string[] }>(
    sql`select public.search_fold(${text}) as fold, public.search_words(${text}) as words`,
  );
  const { fold, words } = rows[0]!;
  // "&" alone is a word but folds to nothing, which every name would hold
  return fold ? { fold, words: words.slice(0, MAX_WORDS) } : undefined;
}

/** For each word, those of names that it may stand for: the same, one that it starts, or one a typo or two off. */
async function readVariants(words: string[]): Promise<Variants> {
  const { rows } = await getDb().execute<{ place: number; word: string }>(sql`
    select typed.place::int - 1 as place, found.word
    from unnest(${sql.param(words)}::text[]) with ordinality as typed(word, place)
    cross join lateral (
      select word from search_vocabulary where word = typed.word
      union
      select word from search_vocabulary
      -- A small word is never needed, so it is read as it is
      where char_length(typed.word) >= 3 and typed.word <> all(${sql.param([...small])}::text[]) and word ~>=~ typed.word and word ~<~ (typed.word || chr(1114111))
      union
      select word from search_vocabulary
      where char_length(typed.word) >= ${params.search_typo_letters} and typed.word !~ '^[0-9]+$'
        and length(word) between length(typed.word) - 2 and length(typed.word) + 2
        and levenshtein_less_equal(word, typed.word, 2) <= 2
    ) as found`);
  const variants = words.map(() => new Map<string, number>());
  for (const { place, word } of rows) {
    const typed = words[place]!;
    if (word.startsWith(typed)) variants[place]!.set(word, 0);
    else {
      // PostgreSQL counts a swap as two, so it is counted again here
      const typos = distance(typed, word);
      if (typos <= allowedTypos(typed)) variants[place]!.set(word, typos);
    }
  }
  return variants;
}

type Asked = { query: Query; variants: Variants; joined?: Variants };

async function ask(text: string): Promise<Asked | undefined> {
  const query = await readQuery(text);
  if (!query) return undefined;
  const all = query.words.join('');
  const found = await readVariants(query.words.length > 1 ? [...query.words, all] : query.words);
  return { query, variants: found.slice(0, query.words.length), joined: query.words.length > 1 ? found.slice(-1) : undefined };
}

/** The tables whose names are searched. */
type NamedTable = typeof titles | typeof people | typeof companies | typeof networks;
type NameColumn = NamedTable['name'];

const termsOf = (column: SQL | NameColumn) => sql`public.search_terms(${column})`;
const holdsOneOf = (column: NameColumn, words: ReadonlyMap<string, number>) =>
  sql`${termsOf(column)} && ${sql.param([...words.keys()])}::text[]`;

/**
 * Which names may answer: those that hold what was typed, or a word for each of its words. Under three letters no
 * index reaches a part of a name, and the words alone are read.
 */
function mayAnswer(column: NameColumn, { query, variants, joined }: Asked) {
  // Folded, so it holds no wildcard
  const part = query.fold.length >= 3 ? [sql`public.search_fold(${column}) like ${`%${query.fold}%`}`] : [];
  const every = needed(query.words).map((place) => holdsOneOf(column, variants[place]!));
  return sql.join(
    [...part, and(...every)!, ...(joined ? [holdsOneOf(column, joined[0]!)] : [])].map((one) => sql`(${one})`),
    sql` or `,
  );
}

type Named<Id> = Match & { id: Id; size: number; fold: string };

/**
 * The close ones only where nothing holds what was typed, so that what is typed exactly stays as it was. The best
 * first, then the largest, then by name.
 */
function ranked<Id extends string | number>(found: Named<Id>[]): Named<Id>[] {
  const exact = found.filter((one) => one.rank < rank.close);
  return (exact.length ? exact : found).sort(
    (a, b) =>
      a.rank - b.rank || a.typos - b.typos || b.size - a.size || a.fold.localeCompare(b.fold) || (a.id < b.id ? -1 : 1),
  );
}

type Row<Id> = { id: Id; fold: string; words: string[]; size: number };

const scored = <Id extends string | number>(rows: Row<Id>[], { query, variants, joined }: Asked) =>
  ranked(
    rows.flatMap(({ id, fold, words, size }) => {
      const answers = match(fold, words, query, variants, joined);
      return answers ? [{ id, size, fold, ...answers }] : [];
    }),
  );

const spelled = <Table extends NamedTable>(table: Table) => ({
  fold: sql<string>`public.search_fold(${table.name})`,
  words: sql<string[]>`public.search_words(${table.name})`,
});

/**
 * The names that hold the letters once folded, without an index. Folding is slow, so it is done only where the name as
 * stored holds them, or has a letter that folding changes: one beyond ASCII or an apostrophe.
 */
const folding = (name: NameColumn, pattern: string) =>
  sql`case when ${name} ilike ${pattern} or ${name} ~ '[^ -~]|[''\`]' then public.search_fold(${name}) like ${pattern} else false end`;

// Looked up title by title. A join lets PostgreSQL read through all of IMDb's ratings where it misjudges how few
// Written out, since drizzle leaves the tables' names out of a query of one table
const votes = sql<number>`coalesce((select r.vote_count from imdb_ratings r where r.imdb_id = titles.imdb_id), 0)`.mapWith(Number);

/**
 * Reads names by their indexes. PostgreSQL takes a word with many forms ("john", "johnny", ...) to be in nearly every
 * name, and would then fold and split them all, which takes seconds
 */
const byIndex = <Row>(read: (db: Queries) => PromiseLike<Row[]>): Promise<Row[]> =>
  getDb().transaction(async (tx) => {
    await tx.execute(sql`set local enable_seqscan = off`);
    return read(tx);
  });

/** Titles whose name answers, those of most votes first among equals. */
async function matchTitles(asked: Asked) {
  const read = (db: Queries, where: SQL) =>
    db
      .select({ id: titles.imdbId, ...spelled(titles), size: votes })
      .from(titles)
      .where(where);
  let rows = await byIndex((db) => read(db, mayAnswer(titles.name, asked)));
  const { fold } = asked.query;
  // One or two letters are a word of few names: then their start, and then their middle, by reading every name through
  for (const pattern of [`${fold}%`, `%${fold}%`]) {
    if (fold.length >= 3 || rows.length >= params.search_titles_shown) break;
    const have = new Set(rows.map(({ id }) => id));
    rows = [...rows, ...(await read(getDb(), folding(titles.name, pattern))).filter(({ id }) => !have.has(id))];
  }
  return scored(rows, asked);
}

const credited = { links: titlePeople, id: titlePeople.personId, titleId: titlePeople.titleId };
const made = {
  studio: { names: companies, links: titleCompanies, id: titleCompanies.companyId, titleId: titleCompanies.titleId },
  channel: { names: networks, links: titleNetworks, id: titleNetworks.networkId, titleId: titleNetworks.titleId },
} as const;

/**
 * Those of the names that are linked to a title, each with how many. Read apart from the names, which are read by their
 * indexes
 */
async function withSizes<Name extends { id: number }>({ links, id, titleId }: typeof credited | (typeof made)[keyof typeof made], names: Name[]) {
  if (!names.length) return [];
  const rows = await getDb()
    .select({ id, size: countDistinct(titleId) })
    .from(links)
    .where(sql`${id} = any(${sql.param(names.map((one) => one.id))}::int[])`)
    .groupBy(id);
  const sizes = new Map(rows.map((one) => [one.id, one.size]));
  return names.flatMap((one) => (sizes.has(one.id) ? [{ ...one, size: sizes.get(one.id)! }] : []));
}

/** People of the catalogue whose name answers, those in most titles first among equals. */
async function matchPeople(asked: Asked) {
  const names = await byIndex((db) => db.select({ id: people.id, ...spelled(people) }).from(people).where(mayAnswer(people.name, asked)));
  return scored(await withSizes(credited, names), asked);
}

/** Studios or channels of titles in the catalogue, those of most titles first among equals. */
async function matchEntities(kind: 'studio' | 'channel', asked: Asked) {
  const { names: table } = made[kind];
  const names = await byIndex((db) => db.select({ id: table.id, ...spelled(table) }).from(table).where(mayAnswer(table.name, asked)));
  return scored(await withSizes(made[kind], names), asked);
}

const categories = [...listed, ...placed].map(({ slug, name }) => ({
  slug,
  // IMDb's own name for the same thing, such as "Sci-Fi"
  names: [name, ...(imdbCounterparts.has(slug) ? [imdbCounterparts.get(slug)!] : [])],
}));

const spell = (name: string): Query => {
  const fold = folded(name).replace(/['’]/g, '').replace(/[^\p{L}\p{N}]+/gu, ' ').trim();
  return { fold, words: fold.split(' ') };
};

/** A query's words against the few names of the categories, which need no index. */
function matchCategories({ fold, words }: Query) {
  const found = categories.flatMap(({ slug, names }) => {
    const answers = names.flatMap((name) => {
      const mine = spell(name);
      const held = terms(mine.words);
      const variants = words.map(
        (word) =>
          new Map(
            held.flatMap((term): [string, number][] => {
              if (term === word || (word.length >= 3 && term.startsWith(word))) return [[term, 0]];
              const typos = distance(word, term);
              return typos <= allowedTypos(word) ? [[term, typos]] : [];
            }),
          ),
      );
      const one = match(mine.fold, mine.words, { fold, words }, variants);
      return one ? [one] : [];
    });
    const best = answers.sort((a, b) => a.rank - b.rank || a.typos - b.typos)[0];
    return best ? [{ id: slug, size: 0, fold: slug, ...best }] : [];
  });
  return ranked(found);
}

/** Titles whose name holds `text` or nearly, the best first. */
export async function searchTitles(text: string, limit: number): Promise<string[]> {
  const asked = await ask(text);
  return asked ? (await matchTitles(asked)).slice(0, limit).map(({ id }) => id) : [];
}

/** The people whose name holds `text` or nearly, the best first, each with how many titles they are in. */
export async function searchPeople(text: string, limit: number) {
  const asked = await ask(text);
  return asked ? (await matchPeople(asked)).slice(0, limit).map(({ id, size }) => ({ personId: id, titles: size })) : [];
}

/** The studios or channels of titles in the catalogue whose name holds `text` or nearly. */
export async function searchEntities(kind: 'studio' | 'channel', text: string, limit: number): Promise<number[]> {
  const asked = await ask(text);
  return asked ? (await matchEntities(kind, asked)).slice(0, limit).map(({ id }) => id) : [];
}

/** The concepts and universes whose name holds `text` or nearly. */
export async function searchCategories(text: string): Promise<string[]> {
  const asked = spell(text);
  return asked.fold ? matchCategories(asked).map(({ id }) => id) : [];
}

// A category's titles are worked out from the whole catalogue, too much for each letter typed. They are kept until a
// correction or a judgement changes them, and for what the jobs bring in, for ten minutes: the old ones then answer
// while they are read again
const KEPT_MS = 10 * 60_000;
// The best known first, so that they are not put in order anew for each letter
type Members = { stamp: string; at: number; members: Promise<ReadonlySet<string>> };
// By household too: the corrections are its own
const kept = new Map<string, Members>();
const keptKey = (db: HouseholdDb, slug: string) => `${db.household} ${slug}`;
whenHouseholdGoes((household) => {
  for (const key of kept.keys()) if (key.startsWith(`${household} `)) kept.delete(key);
});

const readMembers = (db: HouseholdDb, slug: string, stamp: string) => {
  const members = readListedTitles(db, [...listed, ...placed].filter((one) => one.slug === slug)).then(async (read) => {
    const ids = [...(read.get(slug) ?? [])];
    return new Set(mostKnown(ids, await readSizes(ids)));
  });
  const entry = { stamp, at: Date.now(), members };
  // One that failed is read again
  members.catch(() => kept.get(keptKey(db, slug)) === entry && kept.delete(keptKey(db, slug)));
  return entry;
};

export async function categoryMembers(db: HouseholdDb, slugs: string[]) {
  const found = new Map<string, ReadonlySet<string>>();
  if (!slugs.length) return found;
  const { rows } = await db.execute<{ stamp: string }>(sql`
    select concat_ws(' ',
      (select count(*) from ${titleJudgements}),
      (select md5(coalesce(string_agg(concat_ws(' ', ${categoryCorrections.titleId}, ${categoryCorrections.category},
        ${categoryCorrections.belongs}), ',' order by ${categoryCorrections.titleId}, ${categoryCorrections.category}), ''))
        from ${categoryCorrections})
    ) as stamp`);
  const { stamp } = rows[0]!;
  for (const slug of slugs) {
    let entry = kept.get(keptKey(db, slug));
    if (!entry || entry.stamp !== stamp) kept.set(keptKey(db, slug), (entry = readMembers(db, slug, stamp)));
    else if (Date.now() - entry.at > KEPT_MS) {
      // Asked for once, and the old one answers until it is there
      entry.at = Date.now();
      const next = readMembers(db, slug, stamp);
      next.members.then(() => kept.set(keptKey(db, slug), next), () => {});
    }
    found.set(slug, await entry.members);
  }
  return found;
}

/** Read ahead at start, one after the other, so that nobody's first search for a category waits for it. */
export async function readCategoriesAhead(db: HouseholdDb) {
  for (const { slug } of categories) await categoryMembers(db, [slug]);
}

/** For tests, which change the tables under it. */
export const forgetCategoryMembers = () => kept.clear();

type Sized = { votes: number; year: string | undefined };

async function readSizes(titleIds: string[]): Promise<Map<string, Sized>> {
  if (!titleIds.length) return new Map();
  const found = await getDb()
    .select({ titleId: titles.imdbId, released: titles.releaseDate, votes })
    .from(titles)
    .where(sql`${titles.imdbId} = any(${sql.param(titleIds)}::text[])`);
  return new Map(found.map(({ titleId, released, votes }) => [titleId, { votes, year: released?.slice(0, 4) }]));
}

const mostKnown = (titleIds: Iterable<string>, sizes: Map<string, Sized>) =>
  [...titleIds].sort((a, b) => (sizes.get(b)?.votes ?? 0) - (sizes.get(a)?.votes ?? 0) || (a < b ? -1 : 1));

const roles = { director: 'Directed by', creator: 'Created by', cast: 'With' } as const;
type Role = keyof typeof roles;

const readCredits = (personIds: number[]) =>
  personIds.length
    ? getDb()
        .select({ personId: titlePeople.personId, titleId: titlePeople.titleId, role: titlePeople.role, name: people.name })
        .from(titlePeople)
        .innerJoin(people, eq(people.id, titlePeople.personId))
        .where(inArray(titlePeople.personId, personIds))
    : Promise.resolve([]);

export type Found = {
  /** Names the group, so that the whole of it can be asked for again. */
  key: string;
  kind: 'titles' | 'person' | 'category' | 'studio' | 'channel' | 'mix';
  label: string;
  /** The card of `Tastes` it opens, where it is one that can be answered. */
  subject?: string;
  /** What a person does, such as "Actor, Director". */
  roles?: string;
  /** What tells it from another of its name: the titles a person is best known for. */
  about?: string;
  /** The best known first, but for titles found by their names, the best match first. */
  titleIds: string[];
  /** Found only by forgiving a typo. */
  close: boolean;
  rank: number;
};

// Ahead of what only stands inside a word of a title's name
const order = { titles: 0, mix: 1, person: 2, category: 3, studio: 4, channel: 4 };
const tier = (one: Found) => (one.kind === 'titles' && one.rank >= rank.inside && one.rank < rank.words ? 1 : 0);

async function personGroups(found: Named<number>[]): Promise<Found[]> {
  const chosen = found.filter((one, _, all) => one.rank !== rank.inside || all[0]!.rank === rank.inside);
  const shown = chosen.slice(0, params.search_people_groups);
  const credits = await readCredits(shown.map(({ id }) => id));
  const sizes = await readSizes([...new Set(credits.map(({ titleId }) => titleId))]);
  const names = await readTitleNames(mostKnownOfEach(credits, sizes));
  const byPerson = Map.groupBy(credits, ({ personId }) => personId);
  const facts = await readPeopleFacts(shown.map(({ id }) => id));
  return shown.flatMap(({ id, rank: at }) => {
    const mine = byPerson.get(id) ?? [];
    const known = mostKnown(new Set(mine.map(({ titleId }) => titleId)), sizes).slice(0, 2);
    // What they did most comes first: an actor who directed one film is found as an actor
    const places = Object.keys(roles);
    return [...Map.groupBy(mine, ({ role }) => role)]
      .sort(([one, a], [two, b]) => b.length - a.length || places.indexOf(one) - places.indexOf(two))
      .map(([role, of]) => ({
        key: `p${id}.${role}`,
        kind: 'person' as const,
        label: `${roles[role]} ${of[0]!.name}`,
        subject: `p${id}`,
        roles: facts.get(id)?.roles,
        about: known.length ? `Known for ${known.map((titleId) => names.get(titleId)).join(', ')}` : undefined,
        titleIds: mostKnown(of.map(({ titleId }) => titleId), sizes),
        close: at === rank.close,
        rank: at,
      }));
  });
}

const mostKnownOfEach = (credits: Awaited<ReturnType<typeof readCredits>>, sizes: Map<string, Sized>) =>
  [...Map.groupBy(credits, ({ personId }) => personId).values()].flatMap((mine) =>
    mostKnown(new Set(mine.map(({ titleId }) => titleId)), sizes).slice(0, 2),
  );

async function readTitleNames(titleIds: string[]) {
  if (!titleIds.length) return new Map<string, string>();
  const found = await getDb()
    .select({ titleId: titles.imdbId, name: titles.name })
    .from(titles)
    .where(inArray(titles.imdbId, titleIds));
  return new Map(found.map(({ titleId, name }) => [titleId, name]));
}

async function categoryGroups(db: HouseholdDb, found: Named<string>[]): Promise<Found[]> {
  // "art" is a part of "Martial arts" and names no category
  const chosen = found.filter((one) => one.rank !== rank.inside).slice(0, params.search_category_groups);
  const members = await categoryMembers(db, chosen.map(({ id }) => id));
  return chosen.map(({ id, rank: at }) => ({
    key: `c.${id}`,
    kind: 'category' as const,
    label: conceptNames.get(id)!,
    subject: `c:${id}`,
    titleIds: [...members.get(id)!],
    close: at === rank.close,
    rank: at,
  }));
}

async function entityGroups(kind: 'studio' | 'channel', found: Named<number>[]): Promise<Found[]> {
  const chosen = found.filter((one) => one.rank !== rank.inside).slice(0, params.search_category_groups);
  if (!chosen.length) return [];
  const { names: table, links, id } = made[kind];
  const rows = await getDb()
    .select({ id: table.id, name: table.name, titleId: links.titleId })
    .from(table)
    .innerJoin(links, eq(id, table.id))
    .where(inArray(table.id, chosen.map((one) => one.id)));
  const sizes = await readSizes(rows.map(({ titleId }) => titleId));
  const byId = Map.groupBy(rows, (row) => row.id);
  return chosen.map(({ id: entity, rank: at }) => ({
    key: `${kind === 'studio' ? 's' : 'n'}.${entity}`,
    kind,
    label: `${kind === 'studio' ? 'From' : 'On'} ${byId.get(entity)![0]!.name}`,
    subject: `c:${entityKey(kind, entity)}`,
    titleIds: mostKnown(byId.get(entity)!.map(({ titleId }) => titleId), sizes),
    close: at === rank.close,
    rank: at,
  }));
}

/** One thing that a part of a query may say. */
type Unit = { close: boolean } & (
  | { kind: 'year'; year: string }
  | { kind: 'category'; slug: string }
  | { kind: 'person'; id: number }
);

/** The ways to cut the words into two parts or more, the fewest parts first. */
function cuts(count: number): number[][][] {
  const places = Array.from({ length: count }, (_, place) => place);
  return Array.from({ length: 2 ** (count - 1) - 1 }, (_, mask) =>
    places.reduce<number[][]>((parts, place) => {
      if (place && (mask + 1) & (1 << (place - 1))) parts.push([]);
      parts.at(-1)!.push(place);
      return parts;
    }, [[]]),
  ).sort((a, b) => a.length - b.length);
}

const isYear = (word: string) => /^(19|20)\d\d$/.test(word);
/** How many ways to read the words are tried, and how many of those with something in them are shown. */
const PEOPLE_PER_PART = 3;
// A longer query is a name
const MIX_WORDS = 6;
const MIXES = 3;

/**
 * Words of more than one kind, such as a person and a category, or a person and a year: the titles that fit them all
 * (SPEC §8.3).
 */
async function mixedGroups(db: HouseholdDb, { query, variants }: Asked): Promise<Found[]> {
  const { words } = query;
  if (words.length < 2 || words.length > MIX_WORDS) return [];
  const telling = needed(words).filter((place) => !isYear(words[place]!));
  const rows = telling.length
    ? await withSizes(
        credited,
        await byIndex((db) =>
          db
            .select({ id: people.id, words: spelled(people).words })
            .from(people)
            .where(holdsOneOf(people.name, new Map(telling.flatMap((place) => [...variants[place]!])))),
        ),
      )
    : [];
  const candidates = rows.sort((a, b) => b.size - a.size || a.id - b.id).map(({ id, words: name }) => ({ id, held: terms(name) }));

  const read = new Map<string, Unit[]>();
  const units = (part: number[]) => {
    const key = part.join();
    if (!read.has(key)) read.set(key, unitsOf(part));
    return read.get(key)!;
  };
  const unitsOf = (part: number[]): Unit[] => {
    if (part.length === 1 && isYear(words[part[0]!]!)) return [{ kind: 'year', year: words[part[0]!]!, close: false }];
    const said = part.map((place) => words[place]!);
    const category = matchCategories({ fold: said.join(' '), words: said })
      .filter((one) => one.rank !== rank.inside)
      .slice(0, 1);
    if (category.length) return category.map((one) => ({ kind: 'category', slug: one.id, close: one.rank === rank.close }));
    const wanted = needed(said).map((at) => variants[part[at]!]!);
    return candidates
      .filter(({ held }) => wanted.every((one) => held.some((term) => one.has(term))))
      .slice(0, PEOPLE_PER_PART)
      .map(({ id, held }) => ({
        kind: 'person',
        id,
        close: wanted.some((one) => !held.some((term) => one.get(term) === 0)),
      }));
  };

  // Everything the ways may need is read once: a few first names can be put together in thousands of ways
  const ways = cuts(words.length).map((parts) => parts.map(units));
  const all = [...read.values()].flat();
  const held = await readHeld(db, all);
  for (const said of ways) {
    const found: Found[] = [];
    for (const { way, ids } of fitting(said, held)) {
      const group = await mixed(way, ids, held);
      if (group) found.push(group);
      if (found.length === MIXES) break;
    }
    if (found.length) return found;
  }
  return [];
}

type Held = {
  credits: Map<number, Awaited<ReturnType<typeof readCredits>>>;
  titles: (unit: Unit) => ReadonlySet<string> | undefined;
};

/** The titles of every person and category among the units. */
async function readHeld(db: HouseholdDb, units: Unit[]): Promise<Held> {
  const personIds = [...new Set(units.flatMap((one) => (one.kind === 'person' ? [one.id] : [])))];
  const slugs = [...new Set(units.flatMap((one) => (one.kind === 'category' ? [one.slug] : [])))];
  const credits = Map.groupBy(await readCredits(personIds), ({ personId }) => personId);
  const byPerson = new Map([...credits].map(([id, theirs]) => [id, new Set(theirs.map(({ titleId }) => titleId))]));
  const members = await categoryMembers(db, slugs);
  return {
    credits,
    titles: (unit) => (unit.kind === 'person' ? byPerson.get(unit.id) : unit.kind === 'category' ? members.get(unit.slug) : undefined),
  };
}

const sameUnit = (a: Unit, b: Unit) =>
  (a.kind === 'person' && b.kind === 'person' && a.id === b.id) ||
  (a.kind === 'category' && b.kind === 'category' && a.slug === b.slug);

/**
 * The ways to choose a unit for each part whose titles have any in common, years aside. A way is given up at the first
 * part that leaves nothing, and where two parts say one thing.
 */
function* fitting(said: Unit[][], held: Held, way: Unit[] = [], ids?: string[]): Generator<{ way: Unit[]; ids: string[] }> {
  if (way.length === said.length) {
    if (ids) yield { way, ids };
    return;
  }
  for (const unit of said[way.length]!) {
    if (way.some((one) => sameUnit(one, unit))) continue;
    const its = held.titles(unit);
    const left = its ? (ids ? ids.filter((id) => its.has(id)) : [...its]) : ids;
    if (left?.length === 0) continue;
    yield* fitting(said, held, [...way, unit], left);
  }
}

/** The group of the titles that fit every unit, in the years that the way names. */
async function mixed(way: Unit[], fit: string[], held: Held): Promise<Found | undefined> {
  const sizes = await readSizes(fit);
  const ids = fit.filter((id) => way.every((one) => one.kind !== 'year' || sizes.get(id)?.year === one.year));
  if (!ids.length) return undefined;
  const label = way.map((one) => {
    if (one.kind === 'year') return one.year;
    if (one.kind === 'category') return conceptNames.get(one.slug)!;
    const theirs = held.credits.get(one.id)!.filter((credit) => ids.includes(credit.titleId));
    const [role] = [...Map.groupBy(theirs, (credit) => credit.role)].sort(([, a], [, b]) => b.length - a.length)[0]!;
    return `${roles[role as Role]} ${theirs[0]!.name}`;
  });
  return {
    key: `m.${way.map((one) => (one.kind === 'year' ? one.year : one.kind === 'category' ? one.slug : one.id)).join('.')}`,
    kind: 'mix',
    label: label.join(' · '),
    titleIds: mostKnown(ids, sizes),
    close: way.some((one) => one.close),
    rank: rank.words,
  };
}

const titleGroups = (found: Named<string>[]): Found[] =>
  found.length
    ? [
        {
          key: 'titles',
          kind: 'titles',
          label: 'By name',
          titleIds: found.map(({ id }) => id),
          close: found[0]!.rank === rank.close,
          rank: found[0]!.rank,
        },
      ]
    : [];

/**
 * Everything that answers `text`, in groups: what holds it as typed before what is only close, titles by their names
 * before people, and people before categories.
 */
export async function search(db: HouseholdDb, text: string): Promise<Found[]> {
  const asked = await ask(text);
  if (!asked) return [];
  const byTitle = await matchTitles(asked);
  const byPerson = await matchPeople(asked);
  const byCategory = matchCategories(asked.query);
  // Words that one person or category answers together are of one kind
  const whole = byPerson.length > 0 || byCategory.some((one) => one.rank !== rank.inside);
  const groups = [
    ...titleGroups(byTitle),
    ...(whole ? [] : await mixedGroups(db, asked)),
    ...(await personGroups(byPerson)),
    ...(await categoryGroups(db, byCategory)),
    ...(await entityGroups('studio', await matchEntities('studio', asked))),
    ...(await entityGroups('channel', await matchEntities('channel', asked))),
  ].filter((one) => one.titleIds.length);
  const exact = groups.some((one) => !one.close);
  return groups
    .filter((one) => !one.close || !exact)
    .sort((a, b) => tier(a) - tier(b) || order[a.kind] - order[b.kind]);
}
