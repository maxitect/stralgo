import { cn } from '@/lib/utils';

/** An IMDb id says what it is of: `nm` a person, `tt` a title. */
export const imdbPage = (id: string) => `https://www.imdb.com/${id.startsWith('nm') ? 'name' : 'title'}/${id}/`;

type Props = { id: string; name: string; className?: string; inline?: boolean };

/** A title's or a person's name as the link to their page on IMDb, which is told nothing about where the visit comes from. */
export const ImdbName = ({ id, name, className, inline }: Props) => (
  // As high as a finger needs, and no higher to the layout around it. Inside a sentence it breaks as its words do
  <a
    href={imdbPage(id)}
    target="_blank"
    rel="noreferrer"
    aria-label={`${name}, opens IMDb in a new window`}
    className={cn(
      'pointer-events-auto py-2 underline decoration-2 underline-offset-4',
      inline ? 'py-3.5' : '-my-2 inline-flex min-h-11 max-w-full items-center',
    )}
  >
    <span className={cn('break-words', className)}>{name}</span>
  </a>
);
