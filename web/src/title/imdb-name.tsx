import { cn } from '@/lib/utils';

type Props = { id: string; name: string; className?: string; inline?: boolean };

/** A title's name as the link to its page on IMDb, which is told nothing about where the visit comes from. */
export const ImdbName = ({ id, name, className, inline }: Props) => (
  // As high as a finger needs, and no higher to the layout around it. Inside a sentence it breaks as its words do
  <a
    href={`https://www.imdb.com/title/${id}/`}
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
