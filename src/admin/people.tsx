import { raw } from 'hono/html';
import { z } from 'zod';
import { type peopleEntries, RESULTS } from './people-entries.js';

type Page = Awaited<ReturnType<typeof peopleEntries>>;

/** What is searched for, from the address or the form. */
export const searchSchema = z
  .string()
  .trim()
  .max(100)
  .refine((query) => !query.includes('\0'))
  .default('');

/** A form of the People page. `q` is the search to return to. */
export const personSchema = z.object({
  person: z
    .string()
    .regex(/^[1-9]\d{0,8}$/)
    .transform(Number),
  viewer: z.string(),
  action: z.enum(['add', 'remove']),
  q: searchSchema,
});

const style = `
  body { font: 16px/1.4 system-ui, sans-serif; margin: 0 auto; max-width: 40rem; padding: 0 12px; }
  ul { list-style: none; padding: 0; }
  li { border-top: 1px solid #8886; padding: 12px 0; }
  li p { margin: 0 0 4px; }
  .search { display: flex; gap: 8px; }
  input[type=search] { flex: 1; min-width: 0; min-height: 44px; font: inherit; }
  .buttons { display: flex; flex-wrap: wrap; gap: 8px; }
  /* For a moment after the page loads, so that a double tap does not also press what has moved under the finger */
  form[method=post] { animation: settle 600ms; flex: 1 1 8rem; margin: 0; }
  @keyframes settle { from, to { pointer-events: none; } }
  button { min-height: 44px; font: inherit; border: 2px solid #8888; border-radius: 8px; background: none; color: inherit; }
  .buttons button { width: 100%; }
  button.on { border-color: #1a6fd4; background: #1a6fd4; color: #fff; font-weight: 600; }
`;

/** It says what it will do, not "flip", so that a page left open cannot undo a later choice. */
function Toggle({
  personId,
  viewer,
  on,
  query,
  label,
}: {
  personId: number;
  viewer: string;
  on: boolean;
  query: string;
  label: string;
}) {
  return (
    <form method="post" action="people">
      <input type="hidden" name="person" value={String(personId)} />
      <input type="hidden" name="viewer" value={viewer} />
      <input type="hidden" name="q" value={query} />
      <button name="action" value={on ? 'remove' : 'add'} class={on ? 'on' : undefined}>
        {label}
      </button>
    </form>
  );
}

export function PeoplePage({ query, viewers, found, favourites, learned }: Page) {
  const isFavourite = (viewerId: number, personId: number) =>
    favourites.some((one) => one.viewerId === viewerId && one.personId === personId);
  const addOrRemove = (viewer: Page['viewers'][number], personId: number) => {
    const on = isFavourite(viewer.id, personId);
    return (
      <Toggle
        personId={personId}
        viewer={viewer.slug}
        on={on}
        query={query}
        label={on ? `✓ ${viewer.name}: remove` : `Add for ${viewer.name}`}
      />
    );
  };
  return (
    <>
      <style>{raw(style)}</style>
      <h1>People</h1>
      <form method="get" action="people" class="search">
        <input type="search" name="q" value={query} maxlength={100} aria-label="Name of an actor, director or creator" />
        <button>Search</button>
      </form>
      {query && !found.length && (
        <p>
          No one by that name. Only the people of titles in the catalogue are listed: add a film or series where they are
          among the main cast, or that they directed or created, to the Stremio library and search again after the next
          daily run.
        </p>
      )}
      {found.length === RESULTS && <p>Only the first {RESULTS} are shown. A longer name narrows the list.</p>}
      <ul>
        {found.map((person) => (
          <li id={`p${person.personId}`}>
            <p>
              <strong>{person.name}</strong> · {person.titles} {person.titles === 1 ? 'title' : 'titles'}
            </p>
            <p>{person.known.join(', ')}</p>
            <div class="buttons">{viewers.map((viewer) => addOrRemove(viewer, person.personId))}</div>
          </li>
        ))}
      </ul>
      {learned.map(({ viewer, people }) => (
        <section>
          <h2>{viewer.name}</h2>
          <h3>Favourites</h3>
          <ul>
            {favourites
              .filter((one) => one.viewerId === viewer.id)
              .map((one) => (
                <li>
                  <p>{one.name}</p>
                  <div class="buttons">
                    <Toggle personId={one.personId} viewer={viewer.slug} on query={query} label="Remove" />
                  </div>
                </li>
              ))}
          </ul>
          <h3>Learned from the history</h3>
          <p>These widen the catalogue. Add someone as a favourite to lift their titles.</p>
          {!people.length && <p>No one yet: it takes two liked titles.</p>}
          <ul>
            {people.map((person) => (
              <li>
                <p>
                  <strong>{person.name}</strong> · {person.count} liked
                </p>
                <p>{person.titles.join(', ')}</p>
              </li>
            ))}
          </ul>
        </section>
      ))}
    </>
  );
}
