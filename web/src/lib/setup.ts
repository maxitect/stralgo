import type { startSchema } from '@schema/start';
import type { z } from 'zod';

export type Start = z.infer<typeof startSchema>;
export type Step = Start['household'][number];

// Kept on the phone alone, like "Ask me later": a skipped step is still undone, and nothing is lost by forgetting it
const key = (username: string) => `setup-skipped:${username}`;

export function readSkipped(username: string): string[] {
  try {
    const stored: unknown = JSON.parse(localStorage.getItem(key(username)) ?? '[]');
    return Array.isArray(stored) ? stored.filter((id) => typeof id === 'string') : [];
  } catch {
    return [];
  }
}

export function writeSkipped(username: string, ids: string[]): void {
  try {
    localStorage.setItem(key(username), JSON.stringify(ids));
  } catch {
    // A full or blocked store only forgets the skip
  }
}

const open = (skipped: string[]) => (step: Step) => step.state !== 'done' && !skipped.includes(step.id);

/** The steps left for the caller, and what is left for each viewer they do not answer for. */
export function stepsLeft({ household, viewers }: Start, skipped: string[]) {
  const mine = [...household, ...viewers.filter((viewer) => viewer.mine).flatMap((viewer) => viewer.steps)];
  return {
    mine: mine.filter(open(skipped)).length,
    others: viewers
      .filter((viewer) => !viewer.mine)
      .map(({ name, steps }) => ({ name, left: steps.filter(open(skipped)).length }))
      .filter(({ left }) => left),
  };
}
