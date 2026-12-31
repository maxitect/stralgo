import type { searchGroupSchema } from '@schema/search';
import type { z } from 'zod';
import { Button } from '@/components/ui/button';
import { CategoryLink } from '../category/link';
import { categoryPage } from '../category/place';

export type Group = z.infer<typeof searchGroupSchema>;

/** Said where a typo had to be forgiven for anything to be found (SPEC §8.3). */
export const CloseOnly = () => <p role="status">Nothing by that name. Close to it:</p>;

/** Said under a search that found nothing. */
export const NOTHING = 'Nothing found. Of a cast only the first five are stored, so a small part is not found by the actor’s name.';

/** What a group of results was found by, and the way to its page where it has one, to see it whole and answer about it. */
export const GroupHeading = ({ group, as: Heading = 'h3' }: { group: Group; as?: 'h2' | 'h3' }) => (
  <div className="flex items-center justify-between gap-3 pt-3">
    <div className="min-w-0">
      <Heading className="text-base font-semibold break-words">{group.label}</Heading>
      <p className="text-sm text-muted-foreground">
        {[group.roles, group.about, group.total === 1 ? '1 title' : `${group.total} titles`].filter(Boolean).join(' · ')}
      </p>
    </div>
    {group.subject && (
      <Button variant="outline" asChild className="min-h-11 shrink-0">
        <CategoryLink href={categoryPage(group.subject)} aria-label={`Open: ${group.label.replace(/^(Directed by|Created by|With|From|On) /, '')}`}>
          Open
        </CategoryLink>
      </Button>
    )}
  </div>
);
