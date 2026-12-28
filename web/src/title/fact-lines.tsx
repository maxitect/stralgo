import type { titleFactsSchema } from '@schema/title';
import type { z } from 'zod';
import { factLines } from './facts';

/** Two lines of one height each, whatever the title has, so that no card moves. A long one is cut off. `more` ends the first. */
export const FactLines = ({ facts, more }: { facts: z.infer<typeof titleFactsSchema>; more?: string }) => (
  <>
    {factLines(facts).map((line, i) => (
      <span key={i} className="block h-5 truncate text-sm leading-5 text-foreground">
        {i ? line : [line, more].filter(Boolean).join(' · ')}
      </span>
    ))}
  </>
);
