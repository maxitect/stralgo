import { desc, eq } from 'drizzle-orm';
import { getDb } from './index.js';
import { imdbRatings, titles } from './schema/index.js';

const shape = { id: titles.imdbId, name: titles.name, type: titles.type };

export async function readTvTitle(id: string) {
  const [title] = await getDb().select(shape).from(titles).where(eq(titles.imdbId, id));
  return title;
}

/** The film to try a TV with: the one with the most votes, which Stremio is sure to have. */
export async function wellKnownFilm() {
  const [film] = await getDb()
    .select(shape)
    .from(titles)
    .innerJoin(imdbRatings, eq(imdbRatings.imdbId, titles.imdbId))
    .where(eq(titles.type, 'movie'))
    .orderBy(desc(imdbRatings.voteCount), titles.imdbId)
    .limit(1);
  return film;
}
