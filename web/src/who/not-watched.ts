import type { notWatchedReplySchema } from '@schema/who';
import type { z } from 'zod';
import { postJson } from '@/lib/api';
import { answered } from './options';

type Reply = z.infer<typeof notWatchedReplySchema>;

export const notWatched = (slug: string, title: string, viewers?: string[]) =>
  postJson<Reply>(`/api/rate/${slug}/not-watched`, { title, viewers: viewers && answered(viewers) });

export const undoNotWatched = (slug: string, title: string) => postJson(`/api/rate/${slug}/not-watched/undo`, { title });
