import type { titleFactsSchema } from '@schema/title';
import { Fragment } from 'react';
import type { z } from 'zod';
import { factLines } from './facts';
import { imdbPage } from './imdb-name';

const LINE = 'block h-5 truncate text-sm leading-5 text-foreground';

type Person = z.infer<typeof titleFactsSchema>['cast'][number];

// A link no higher than the line it stands in: a taller one would be cut off with the line
const Named = ({ person: { name, imdbId } }: { person: Person }) =>
  imdbId ? (
    <a
      href={imdbPage(imdbId)}
      target="_blank"
      rel="noreferrer"
      aria-label={`${name}, opens IMDb in a new window`}
      className="pointer-events-auto underline underline-offset-2"
    >
      {name}
    </a>
  ) : (
    name
  );

/** Two lines of one height each, whatever the title has, so that no card moves. A long one is cut off. `more` ends the first. */
export const FactLines = ({ facts, more }: { facts: z.infer<typeof titleFactsSchema>; more?: string }) => {
  const [first, groups] = factLines(facts);
  return (
    <>
      <span className={LINE}>{[first, more].filter(Boolean).join(' · ')}</span>
      <span className={LINE}>
        {groups.map((people, group) => (
          <Fragment key={group}>
            {group > 0 && ' · '}
            {people.map((person, i) => (
              <Fragment key={person.imdbId ?? person.name}>
                {i > 0 && ', '}
                <Named person={person} />
              </Fragment>
            ))}
          </Fragment>
        ))}
      </span>
    </>
  );
};
