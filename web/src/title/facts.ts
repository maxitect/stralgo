import type { titleFactsSchema } from '@schema/title';
import type { z } from 'zod';

type Facts = z.infer<typeof titleFactsSchema>;

const compact = new Intl.NumberFormat('en-US', { notation: 'compact' });

export const ratingText = (rating: number | undefined) => (rating === undefined ? undefined : `${rating.toFixed(1)} on IMDb`);

const length = (minutes: number) =>
  [Math.floor(minutes / 60) && `${Math.floor(minutes / 60)} h`, minutes % 60 && `${minutes % 60} min`].filter(Boolean).join(' ');

/**
 * The two lines a card about one title has, either of which is empty where nothing is stored: the first in words, the
 * second the makers and then the cast.
 */
export function factLines({ rating, votes, runtime, seasons, makers, cast }: Facts): [string, Facts['cast'][]] {
  const rated = rating !== undefined && `${ratingText(rating)}${votes ? ` (${compact.format(votes)})` : ''}`;
  const size = runtime ? length(runtime) : seasons && `${seasons} ${seasons === 1 ? 'season' : 'seasons'}`;
  return [
    [rated, size].filter(Boolean).join(' · '),
    [makers, cast].filter((people) => people.length),
  ];
}
