import { z } from 'zod';
import { opinion } from '../db/schema/index.js';
import { Answer, DeckPage, type Initial, rateScript } from './deck.js';

/** One answer, or its undoing (`null`), with the time it was tapped on the phone. */
export const answerSchema = z.object({
  title: z.string().regex(/^tt\d+$/),
  opinion: z.enum(opinion.enumValues).nullable(),
  at: z.number().int().positive(),
});

const lists = [
  { id: 'discover', label: 'Discover' },
  { id: 'library', label: 'From the library' },
];

/** One viewer's page (SPEC §8.3). It holds no token and no other viewer's name. */
export function RatePage({ name, initial }: { name: string; initial: Initial }) {
  return (
    <DeckPage title={`Rate: ${name}`} heading={`${name}'s answers`} initial={initial} lists={lists} script={rateScript}>
      <Answer value="favourite" small="Seen it" label="★ All-time favourite" tone="favourite" />
      <Answer value="disliked" small="Seen it" label="Didn’t like it" tone="no" />
      <Answer value="liked" small="Seen it" label="Liked it" tone="yes" />
      <Answer value="not_interested" small="Never seen it" label="Don’t want to" tone="no" />
      <Answer value="interested" small="Never seen it" label="Want to watch" tone="yes" />
      <button type="button" class="quiet" data-answer="skip">
        Skip (don’t know it)
      </button>
    </DeckPage>
  );
}
