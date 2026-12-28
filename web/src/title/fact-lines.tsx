import type { titleFactsSchema } from '@schema/title';
import type { z } from 'zod';
import { factLines } from './facts';

/** Two lines of one height each, whatever the title has, so that no card moves. A long one is cut off. */
export const FactLines = ({ facts }: { facts: z.infer<typeof titleFactsSchema> }) => (
  <>
    {factLines(facts).map((line, i) => (
      <span key={i} className="block h-5 truncate text-sm leading-5 text-foreground">
        {line}
      </span>
    ))}
  </>
);
