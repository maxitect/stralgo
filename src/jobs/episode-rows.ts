import type { z } from 'zod';
import type { seriesEpisodes } from '../db/schema/index.js';
import type { seasonSchema } from '../sources/tmdb.js';

export const toEpisodeRows = (
  titleId: string,
  seasons: z.output<typeof seasonSchema>[],
): (typeof seriesEpisodes.$inferInsert)[] =>
  seasons.flatMap(({ episodes }) =>
    episodes.map((episode) => ({
      titleId,
      seasonNumber: episode.season_number,
      episodeNumber: episode.episode_number,
      airDate: episode.air_date,
    })),
  );
