import { z } from 'zod';
import { taste } from '../db/schema/index.js';
import { conceptNames } from '../engine/concepts.js';
import { Answer, DeckPage, type Initial, tastesScript } from './deck.js';

export const searchSchema = z
  .string()
  .max(100)
  // PostgreSQL takes no NUL in text
  .refine((text) => !text.includes('\0'))
  .default('');

/** A card's id: `p` and a person's id, or `c:` and a concept's slug. */
const subjectSchema = z.union([
  z
    .string()
    .regex(/^p\d{1,9}$/)
    .transform((id) => ({ personId: Number(id.slice(1)) })),
  z
    .string()
    .regex(/^c:/)
    .transform((id) => id.slice(2))
    .refine((slug) => conceptNames.has(slug))
    .transform((concept) => ({ concept })),
]);

/** One answer about a person or a concept, or its undoing (`null`), with the time it was tapped on the phone. */
export const tasteSchema = z.object({
  subject: subjectSchema,
  answer: z.enum(taste.enumValues).nullable(),
  at: z.number().int().positive(),
});

const lists = [
  { id: 'people', label: 'People' },
  { id: 'concepts', label: 'Genres and concepts' },
];

const style = `
  #poster.row { display: flex; gap: 4px; }
  #poster.row img { position: static; flex: 1; min-width: 0; }
  #more { margin: 0; font-size: .8rem; opacity: .75; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  #search form { display: flex; gap: 6px; margin-top: 8px; }
  #search input { flex: 1; min-width: 0; font: inherit; min-height: 44px; -webkit-user-select: text; user-select: text; }
  #search form button { width: auto; padding: 0 12px; }
  #answers .never { grid-column: 1 / -1; min-height: 48px; margin-top: 14px; }
  #answers button { min-height: 52px; }
  #answers .favourite { margin-bottom: 0; }
`;

/** One viewer's page (SPEC §8.3). It holds no token and no other viewer's name or answer. */
export function TastesPage({ name, initial }: { name: string; initial: Initial }) {
  return (
    <DeckPage
      title={`Tastes: ${name}`}
      heading={`${name}'s tastes`}
      initial={initial}
      lists={lists}
      script={tastesScript}
      extraStyle={style}
      extraNav={
        <button type="button" id="open-search">
          Find a person
        </button>
      }
      sheets={
        <div id="search" class="sheet" hidden>
          <button type="button" id="close-search">
            Back to the questions
          </button>
          <form>
            <input type="search" maxlength={100} aria-label="Name of an actor, director or creator" />
            <button>Search</button>
          </form>
          <ul />
        </div>
      }
    >
      <Answer value="love" label="★ Love" tone="favourite" />
      <Answer value="fine" label="Fine" tone="yes" />
      <Answer value="less" label="Less of this" tone="no" />
      <Answer value="never" label="Never show me" tone="no never" />
      <button type="button" class="quiet" data-answer="skip">
        Don’t know
      </button>
    </DeckPage>
  );
}
