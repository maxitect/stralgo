import { z } from 'zod';
import { opinion } from '../../db/schema/index.js';
import { searchGroupSchema } from './search.js';
import { tasteCardSchema } from './tastes.js';

/** A title as the search on every page lists it. */
export const foundTitleSchema = z.object({
  id: z.string(),
  name: z.string(),
  type: z.enum(['movie', 'series']),
  year: z.string().optional(),
  poster: z.url(),
  /** Of a caller who answers for a viewer: their answer, and why it cannot be recommended. */
  opinion: z.enum(opinion.enumValues).optional(),
  /** Who gave the answer for the viewer, where they did not give it themselves. */
  givenBy: z.string().optional(),
  note: z.string().optional(),
});

export const searchPageSchema = z.object({
  groups: z.array(searchGroupSchema.extend({ titles: z.array(foundTitleSchema) })),
});

/** What `Tastes` knows of one person or category, to answer there. */
export const subjectCardSchema = tasteCardSchema;
