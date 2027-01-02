import { z } from 'zod';
import { aiFeature, aiProvider } from '../../db/schema/ai.js';
import { statusJobSchema } from './status.js';

const feature = z.enum(aiFeature.enumValues);
const provider = z.enum(aiProvider.enumValues);

export const aiFeatureSchema = z.object({
  id: feature,
  name: z.string(),
  about: z.string(),
  /** What bounds a run, whoever makes it. */
  limits: z.string(),
  on: z.boolean(),
  provider,
  providers: z.array(
    z.object({
      id: provider,
      name: z.string(),
      /** What sets it apart from the others, where more than one does the work in its own way. */
      about: z.string().nullable(),
      /** Why it cannot be chosen, if it cannot. Never more of a key than that it is not set. */
      missing: z.string().nullable(),
      /** What it may cost, or whom it counts for. */
      limits: z.string(),
      /** What the next run may cost at most: switching on has to be agreed to. Nothing for one that does not bill. */
      cost: z.string().nullable(),
    }),
  ),
  /** What it cost this month. */
  spent: z.string(),
  last: statusJobSchema.shape.last,
  /** When it is due, or that it is and waits for the script on the server. */
  due: z.string().nullable(),
  /** What is under way, and what else a choice brings with it. */
  notes: z.array(z.string()),
});

export const aiPageSchema = z.object({
  features: z.array(aiFeatureSchema),
  /** The categories are left out, as the system admin sets them for the whole server. */
  forServer: z.boolean(),
});

export const aiChoiceSchema = z
  .object({
    feature,
    on: z.boolean(),
    provider,
    /** Whether the admin was told what the next run may cost, and agreed. */
    agreed: z.boolean().default(false),
  })
  // It writes no text
  .refine((choice) => choice.provider !== 'jev' || choice.feature === 'categories');
