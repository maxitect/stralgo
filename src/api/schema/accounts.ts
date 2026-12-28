import { z } from 'zod';
import { MAX_PASSWORD, MIN_PASSWORD, USERNAME } from '../../auth/limits.js';

export const newUserSchema = z.object({
  username: z.string().regex(USERNAME).toLowerCase(),
  password: z.string().min(MIN_PASSWORD).max(MAX_PASSWORD),
});

export const signInSchema = z.object({
  username: z.string().max(100),
  password: z.string().max(MAX_PASSWORD),
  next: z.string().default('/'),
});

export const setupSchema = newUserSchema.extend({ code: z.string() });

export const inviteAcceptSchema = newUserSchema.extend({ code: z.string() });

/** A viewer's slug. Empty, where it is allowed, is none of them. */
export const viewerChoiceSchema = z.object({ viewer: z.string() });

export const newPasswordSchema = z.object({ id: z.string().min(1), password: newUserSchema.shape.password });

export const removeAccountSchema = z.object({ id: z.string().min(1) });

/** Where to go after signing in, a path of this server. */
export const nextSchema = z.object({ next: z.string() });

export const inviteLinkSchema = z.object({ viewer: z.string(), url: z.string() });

export const accountsSchema = z.object({
  accounts: z.array(
    z.object({
      id: z.string(),
      username: z.string(),
      isAdmin: z.boolean(),
      viewer: z.string().nullable(),
      /** The caller's own, which no other request here changes. */
      you: z.boolean(),
      /** Another person, who lets the admin answer for their viewer. */
      letsAnswer: z.literal(true).optional(),
    }),
  ),
  viewers: z.array(
    z.object({ slug: z.string(), name: z.string(), hasAccount: z.boolean(), invited: z.boolean() }),
  ),
});

/** A refusal: the sentence to show. */
export const errorSchema = z.object({ error: z.string() });
