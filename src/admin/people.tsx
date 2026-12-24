import { raw } from 'hono/html';
import type { peopleEntries } from './people-entries.js';

type Page = Awaited<ReturnType<typeof peopleEntries>>;

const style = `
  body { font: 16px/1.4 system-ui, sans-serif; margin: 0 auto; max-width: 40rem; padding: 0 12px; }
  ul { list-style: none; padding: 0; }
  li { border-top: 1px solid #8886; padding: 12px 0; }
  li p { margin: 0 0 4px; }
`;

export function PeoplePage({ viewers, learned }: Page) {
  return (
    <>
      <style>{raw(style)}</style>
      <h1>People</h1>
      <p>Say whom you love, or never want to see, on your tastes page:</p>
      <ul>
        {viewers.map((viewer) => (
          <li>
            <a href={`tastes/${viewer.slug}`}>{viewer.name}'s tastes</a>
          </li>
        ))}
      </ul>
      {learned.map(({ viewer, people }) => (
        <section>
          <h2>{viewer.name}</h2>
          <h3>Learned from the history</h3>
          <p>These widen the catalogue. Love someone on the tastes page to lift their titles.</p>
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
