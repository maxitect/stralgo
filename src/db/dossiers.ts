import { asc, desc, eq, inArray, isNull, sql } from 'drizzle-orm';
import { params } from '../engine/params.js';
import { getDb } from './index.js';
import {
  genres,
  keywords,
  people,
  tasteDossiers,
  titleCountries,
  titleGenres,
  titleKeywords,
  titlePeople,
  titles,
  type viewers as viewersTable,
} from './schema/index.js';

type Version = typeof tasteDossiers.$inferSelect;
/** The pool, or a transaction to join. */
type Db = Pick<ReturnType<typeof getDb>, 'transaction'>;

/** Who has a dossier: each active viewer, and with two or more the household, whose id is null (SPEC §7.4). */
export function dossierSubjects(viewers: Pick<typeof viewersTable.$inferSelect, 'id' | 'slug' | 'name'>[]) {
  const each = viewers.map(({ id, slug, name }) => ({ viewerId: id as number | null, slug, name }));
  if (viewers.length < 2) return each;
  const name = new Intl.ListFormat('en-GB').format(viewers.map((viewer) => viewer.name));
  return [...each, { viewerId: null, slug: '', name }];
}

/** Every version of every subject, the newest of each first. */
export const readDossiers = () =>
  getDb().select().from(tasteDossiers).orderBy(asc(tasteDossiers.viewerId), desc(tasteDossiers.version));

/** Makes writers to one subject take turns until the transaction ends. */
export const lockDossier = (tx: Pick<ReturnType<typeof getDb>, 'execute'>, viewerId: Version['viewerId']) =>
  // The shared dossier has no row to lock. Viewer ids start at 1, so 0 is its key
  tx.execute(sql`select pg_advisory_xact_lock(hashtext('taste_dossiers'), ${viewerId ?? 0})`);

/**
 * Appends a version and returns its number. Writers to one subject take turns, so two at once get two numbers.
 * A body or household notes left out are the latest version's. A draft replaces only another draft: nothing is written
 * or returned for one of a subject whose text a person, the curator or the refresh wrote, or that says the same, nor for a manual text and notes that are already the latest, such as a second tap on Save, nor
 * when `base` is given and is no longer the latest version.
 */
export async function addDossierVersion(
  {
    viewerId,
    body,
    note,
    householdNotes,
    source,
    curatorRunId,
    base,
  }: Pick<Version, 'viewerId' | 'note' | 'source'> &
    Partial<Pick<Version, 'body' | 'householdNotes' | 'curatorRunId'>> & { base?: Version['version'] },
  db: Db = getDb(),
): Promise<number | undefined> {
  if (body !== undefined && (!body || body.length > params.dossier_max_chars)) {
    throw new Error(`A dossier holds 1 to ${params.dossier_max_chars} characters`);
  }
  if (householdNotes !== undefined && householdNotes.length > params.dossier_notes_max_chars) {
    throw new Error(`Household notes hold up to ${params.dossier_notes_max_chars} characters`);
  }
  return db.transaction(async (tx) => {
    await lockDossier(tx, viewerId);
    const [latest] = await tx
      .select({
        version: tasteDossiers.version,
        body: tasteDossiers.body,
        householdNotes: tasteDossiers.householdNotes,
        source: tasteDossiers.source,
      })
      .from(tasteDossiers)
      .where(viewerId === null ? isNull(tasteDossiers.viewerId) : eq(tasteDossiers.viewerId, viewerId))
      .orderBy(desc(tasteDossiers.version))
      .limit(1);
    if (base !== undefined && (latest?.version ?? 0) !== base) return undefined;
    const next = { body: body ?? latest?.body, householdNotes: householdNotes ?? latest?.householdNotes ?? '' };
    if (next.body === undefined) throw new Error('The first version of a dossier needs a body');
    const unchanged = latest && next.body === latest.body && next.householdNotes === latest.householdNotes;
    const kept = source === 'draft' && latest && (latest.source !== 'draft' || next.body === latest.body);
    if (kept || (source === 'manual' && unchanged)) return undefined;
    const version = (latest?.version ?? 0) + 1;
    await tx
      .insert(tasteDossiers)
      .values({ viewerId, version, body: next.body, householdNotes: next.householdNotes, note, source, curatorRunId });
    return version;
  });
}

/** What the draft says of each title: its name and year, and what it may share with others. */
export async function readTitleFacts(titleIds: string[]) {
  const db = getDb();
  const found = await db
    .select({ titleId: titles.imdbId, name: titles.name, releaseDate: titles.releaseDate })
    .from(titles)
    .where(inArray(titles.imdbId, titleIds));
  const grouped = <Row extends { titleId: string }>(rows: Row[]) => Map.groupBy(rows, (row) => row.titleId);
  const genreRows = grouped(
    await db
      .select({ titleId: titleGenres.titleId, value: genres.name })
      .from(titleGenres)
      .innerJoin(genres, eq(genres.id, titleGenres.genreId))
      .where(inArray(titleGenres.titleId, titleIds)),
  );
  const keywordRows = grouped(
    await db
      .select({ titleId: titleKeywords.titleId, value: keywords.name })
      .from(titleKeywords)
      .innerJoin(keywords, eq(keywords.id, titleKeywords.keywordId))
      .where(inArray(titleKeywords.titleId, titleIds)),
  );
  const personRows = grouped(
    await db
      .select({ titleId: titlePeople.titleId, value: people.name })
      .from(titlePeople)
      .innerJoin(people, eq(people.id, titlePeople.personId))
      .where(inArray(titlePeople.titleId, titleIds)),
  );
  const countryRows = grouped(
    await db
      .select({ titleId: titleCountries.titleId, value: titleCountries.countryCode })
      .from(titleCountries)
      .where(inArray(titleCountries.titleId, titleIds)),
  );
  const values = (rows: Map<string, { value: string }[]>, titleId: string) => [
    ...new Set((rows.get(titleId) ?? []).map((row) => row.value)),
  ];
  return new Map(
    found.map(({ titleId, name, releaseDate }) => [
      titleId,
      {
        name,
        year: releaseDate?.slice(0, 4),
        genres: values(genreRows, titleId),
        keywords: values(keywordRows, titleId),
        people: values(personRows, titleId),
        countries: values(countryRows, titleId),
      },
    ]),
  );
}
