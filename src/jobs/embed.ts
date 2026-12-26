import { createHash } from 'node:crypto';
import { and, asc, eq, inArray, sql } from 'drizzle-orm';
import { getDb } from '../db/index.js';
import {
  currentModel,
  embeddingModels,
  genres,
  keywords,
  networks,
  people,
  titleCountries,
  titleEmbeddings,
  titleGenres,
  titleKeywords,
  titleNetworks,
  titlePeople,
  titles,
} from '../db/schema/index.js';
import { buildDocument } from '../engine/document.js';
import { envSchema } from '../env.js';
import { errorMessage } from '../error-message.js';
import { BATCH_SIZE, embedDocuments, KEY_REJECTED } from '../sources/embeddings.js';

// Titles read at a time, so that memory does not grow with the catalogue
const CHUNK_SIZE = 1000;
// SPEC §4.6
const OUTAGE_FAILED_BATCHES = 3;
const MAX_FAILED_SHARE = 0.1;

type Pending = { titleId: string; document: string; documentHash: string; stored: boolean };
type Named = { titleId: string; name: string };
/** The pool, or a transaction to join. */
type Db = Pick<ReturnType<typeof getDb>, 'select' | 'insert'>;

const hashOf = (document: string) => createHash('sha256').update(document).digest('hex');

const namesByTitle = (rows: Named[]) => {
  const names = new Map<string, string[]>();
  for (const { titleId, name } of rows) names.set(titleId, [...(names.get(titleId) ?? []), name]);
  return (titleId: string) => names.get(titleId) ?? [];
};

/** The document of each given title (SPEC §4.6). */
export async function readDocuments(ids: string[], db: Db = getDb()) {
  const rows = await db
    .select({
      imdbId: titles.imdbId,
      type: titles.type,
      name: titles.name,
      tagline: titles.tagline,
      overview: titles.overview,
      releaseDate: titles.releaseDate,
    })
    .from(titles)
    .where(inArray(titles.imdbId, ids))
    .orderBy(asc(titles.imdbId));
  const genreRows = await db
    .select({ titleId: titleGenres.titleId, name: genres.name })
    .from(titleGenres)
    .innerJoin(genres, eq(genres.id, titleGenres.genreId))
    .where(inArray(titleGenres.titleId, ids));
  const keywordRows = await db
    .select({ titleId: titleKeywords.titleId, name: keywords.name })
    .from(titleKeywords)
    .innerJoin(keywords, eq(keywords.id, titleKeywords.keywordId))
    .where(inArray(titleKeywords.titleId, ids));
  const networkRows = await db
    .select({ titleId: titleNetworks.titleId, name: networks.name })
    .from(titleNetworks)
    .innerJoin(networks, eq(networks.id, titleNetworks.networkId))
    .where(inArray(titleNetworks.titleId, ids));
  const countryRows = await db
    .select({ titleId: titleCountries.titleId, name: titleCountries.countryCode })
    .from(titleCountries)
    .where(inArray(titleCountries.titleId, ids));
  const credits = await db
    .select({ titleId: titlePeople.titleId, name: people.name, role: titlePeople.role })
    .from(titlePeople)
    .innerJoin(people, eq(people.id, titlePeople.personId))
    .where(inArray(titlePeople.titleId, ids))
    .orderBy(asc(titlePeople.billingOrder), asc(people.id));

  const genresOf = namesByTitle(genreRows);
  const keywordsOf = namesByTitle(keywordRows);
  const networksOf = namesByTitle(networkRows);
  const countriesOf = namesByTitle(countryRows);
  const castOf = namesByTitle(credits.filter((credit) => credit.role === 'cast'));
  const directorsOf = namesByTitle(credits.filter((credit) => credit.role === 'director'));
  const creatorsOf = namesByTitle(credits.filter((credit) => credit.role === 'creator'));

  return rows.map(({ imdbId, releaseDate, ...title }) => ({
    titleId: imdbId,
    document: buildDocument({
      ...title,
      year: releaseDate === null ? null : Number(releaseDate.slice(0, 4)),
      genres: genresOf(imdbId),
      keywords: keywordsOf(imdbId),
      cast: castOf(imdbId),
      directors: directorsOf(imdbId),
      creators: creatorsOf(imdbId),
      countries: countriesOf(imdbId),
      networks: networksOf(imdbId),
    }),
  }));
}

async function storedHashes(ids: string[], db: Db = getDb()) {
  const rows = await db
    .select({ titleId: titleEmbeddings.titleId, documentHash: titleEmbeddings.documentHash })
    .from(titleEmbeddings)
    .where(and(eq(titleEmbeddings.modelId, currentModel.id), inArray(titleEmbeddings.titleId, ids)));
  return new Map(rows.map((row) => [row.titleId, row.documentHash]));
}

/** One statement a batch, so that what has been paid for is kept when a later batch or the process fails. */
async function save(batch: Pending[], vectors: number[][], db: Db = getDb()) {
  await db
    .insert(titleEmbeddings)
    .values(
      batch.map(({ titleId, documentHash }, index) => ({
        titleId,
        modelId: currentModel.id,
        embedding: vectors[index]!,
        documentHash,
      })),
    )
    .onConflictDoUpdate({
      target: [titleEmbeddings.titleId, titleEmbeddings.modelId],
      set: {
        embedding: sql`excluded.embedding`,
        documentHash: sql`excluded.document_hash`,
        embeddedAt: sql`now()`,
      },
    });
}

/** The documents of these titles that have no vector yet, or one made from another document. */
export async function pendingDocuments(db: Db, ids: string[]): Promise<Pending[]> {
  const hashes = await storedHashes(ids, db);
  return (await readDocuments(ids, db))
    .map(({ titleId, document }) => ({ titleId, document, documentHash: hashOf(document), stored: hashes.has(titleId) }))
    .filter(({ titleId, documentHash }) => hashes.get(titleId) !== documentHash);
}

/** Stores vectors fetched for `pending` through `db`, so that they commit or roll back with their titles. */
export async function saveVectors(db: Db, pending: Pending[], vectors: number[][]) {
  if (!pending.length) return;
  await db.insert(embeddingModels).values(currentModel).onConflictDoNothing();
  await save(pending, vectors, db);
}

/**
 * Gives every title a vector from its document, and a new one when the document has changed (SPEC §4.6). A batch that
 * fails is counted and left for a later run; a rejected key or a run of failures fails the job.
 */
export async function embed(client: typeof embedDocuments = embedDocuments) {
  const { GEMINI_API_KEY: apiKey } = envSchema.pick({ GEMINI_API_KEY: true }).parse(process.env);
  if (!apiKey) throw new Error('GEMINI_API_KEY is not set: the embed job needs it to embed titles');

  // Two runs at once would both pay for the same titles. The lock lasts as long as this transaction; the batches are
  // stored outside it, each as it arrives
  return getDb().transaction(async (tx) => {
    const { rows } = await tx.execute(sql`select pg_try_advisory_xact_lock(hashtext('stralgo.embed')) as locked`);
    if (rows[0]?.locked) return embedTitles(client, apiKey);
    console.log('embed: another embed is running, nothing sent');
  });
}

async function embedTitles(client: typeof embedDocuments, apiKey: string) {
  await getDb().insert(embeddingModels).values(currentModel).onConflictDoNothing();
  const ids = (await getDb().select({ id: titles.imdbId }).from(titles).orderBy(asc(titles.imdbId))).map(({ id }) => id);

  const counts = { embedded: 0, reembedded: 0, unchanged: 0, failed: 0 };
  let tokens = 0;
  let sent = 0;
  let failedInARow = 0;
  const summary = () =>
    `${counts.embedded} embedded, ${counts.reembedded} re-embedded, ${counts.unchanged} unchanged, ` +
    `${counts.failed} failed, ${tokens} tokens`;

  const send = async (batch: Pending[]) => {
    sent += batch.length;
    let result: Awaited<ReturnType<typeof client>>;
    try {
      result = await client(batch.map(({ document }) => document), { apiKey });
    } catch (error) {
      counts.failed += batch.length;
      failedInARow += 1;
      console.warn(`embed: ${batch.length} titles from ${batch[0]!.titleId} failed: ${errorMessage(error)}`);
      if (errorMessage(error).startsWith(KEY_REJECTED) || failedInARow === OUTAGE_FAILED_BATCHES) {
        throw new Error(`${errorMessage(error)} (${summary()})`, { cause: error });
      }
      return;
    }
    failedInARow = 0;
    tokens += result.tokens;
    await save(batch, result.vectors);
    for (const { stored } of batch) counts[stored ? 'reembedded' : 'embedded'] += 1;
  };

  const pending: Pending[] = [];
  for (let start = 0; start < ids.length; start += CHUNK_SIZE) {
    const chunk = ids.slice(start, start + CHUNK_SIZE);
    const hashes = await storedHashes(chunk);
    for (const { titleId, document } of await readDocuments(chunk)) {
      const documentHash = hashOf(document);
      const stored = hashes.get(titleId);
      if (stored === documentHash) counts.unchanged += 1;
      else pending.push({ titleId, document, documentHash, stored: stored !== undefined });
      if (pending.length === BATCH_SIZE) await send(pending.splice(0));
    }
    console.log(`embed: ${start + chunk.length} of ${ids.length} titles read, ${summary()}`);
  }
  if (pending.length) await send(pending.splice(0));

  console.log(`embed: ${summary()}`);
  if (counts.failed > 1 && counts.failed > sent * MAX_FAILED_SHARE) throw new Error(`Too many failed: ${summary()}`);
  return {
    rowsRead: ids.length,
    rowsWritten: counts.embedded + counts.reembedded,
    rowsSkipped: counts.unchanged,
    counters: {
      titles_embedded: counts.embedded,
      titles_reembedded: counts.reembedded,
      titles_unchanged: counts.unchanged,
      titles_failed: counts.failed,
    },
  };
}
