import type { rateAnsweredSchema } from '@schema/rate';
import type { z } from 'zod';

export type Others = NonNullable<z.infer<typeof rateAnsweredSchema>['others']>;

const BOTH = {
  favourite: 'It is an all-time favourite of you both.',
  loved: 'You both loved it.',
  liked: 'You both liked it.',
  fine: 'You both found it fine.',
  disliked: 'Neither of you liked it.',
};

const THEIRS = {
  favourite: (name: string) => `It is an all-time favourite of ${name}’s.`,
  loved: (name: string) => `${name} loved it.`,
  liked: (name: string) => `${name} liked it.`,
  fine: (name: string) => `${name} found it fine.`,
  disliked: (name: string) => `${name} didn’t like it.`,
};

/** What the page says once the viewer has answered a title that others have seen (SPEC §8.3). */
export const togetherWords = (mine: string, others: Others) =>
  others
    .map(({ name, opinion }) => (others.length === 1 && opinion === mine ? BOTH[opinion] : THEIRS[opinion](name)))
    .join(' ');
