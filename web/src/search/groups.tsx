import type { searchGroupSchema } from '@schema/search';
import type { z } from 'zod';
import { SubjectButton } from './subject-sheet';

export type Group = z.infer<typeof searchGroupSchema>;

/** Said where a typo had to be forgiven for anything to be found (SPEC §8.3). */
export const CloseOnly = () => <p role="status">Nothing by that name. Close to it:</p>;

/** Said under a search that found nothing. */
export const NOTHING = 'Nothing found. Of a cast only the first five are stored, so a small part is not found by the actor’s name.';

/** What a group of results was found by, and the way to answer about it where there is one. */
export const GroupHeading = ({ group, slug }: { group: Group; slug: string | undefined }) => (
  <div className="flex items-center justify-between gap-3 pt-3">
    <div className="min-w-0">
      <h3 className="font-semibold break-words">{group.label}</h3>
      <p className="text-sm text-muted-foreground">
        {[group.about, group.total === 1 ? '1 title' : `${group.total} titles`].filter(Boolean).join(' · ')}
      </p>
    </div>
    {group.subject && slug && (
      <SubjectButton slug={slug} subject={group.subject} name={group.label.replace(/^(Directed by|Created by|With|From|On) /, '')} />
    )}
  </div>
);
