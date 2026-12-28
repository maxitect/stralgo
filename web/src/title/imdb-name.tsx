import { cn } from '@/lib/utils';

/** A title's name as the link to its page on IMDb, which is told nothing about where the visit comes from. */
export const ImdbName = ({ id, name, className }: { id: string; name: string; className?: string }) => (
  // As high as a finger needs, and no higher to the layout around it
  <a
    href={`https://www.imdb.com/title/${id}/`}
    target="_blank"
    rel="noreferrer"
    aria-label={`${name}, opens IMDb in a new window`}
    className="pointer-events-auto -my-2 inline-flex min-h-11 max-w-full items-center py-2 underline decoration-2 underline-offset-4"
  >
    <span className={cn('break-words', className)}>{name}</span>
  </a>
);
