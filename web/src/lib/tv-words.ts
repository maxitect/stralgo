import type { openedSchema, pairingSchema, triedSchema } from '@schema/tv';
import type { z } from 'zod';

type Words = { text: string; bad?: boolean };

/** What to say once a title was sent to a TV (SPEC §8.3). */
export function openedWords({ state, sure, row }: z.infer<typeof openedSchema>, tv: string): Words {
  if (state === 'unreached') return { text: `${tv} cannot be reached. Is it on, and on the home network?`, bad: true };
  if (state === 'unpaired') return { text: `${tv} no longer knows this app. The admin can pair it again in Settings.`, bad: true };
  if (state === 'missing') return { text: `Stremio did not open on ${tv}. Is it installed there?`, bad: true };
  if (state === 'title' && sure) return { text: `Opened on ${tv}. Choose there what to play.` };
  const found = row ? `It is first in “${row}” there.` : 'Look for the title there.';
  return { text: state === 'app' ? `Stremio is open on ${tv}, but not at the title. ${found}` : `${tv} took it. If Stremio shows its home: ${row ? `it is first in “${row}”.` : 'look for the title there.'}` };
}

/** How a pairing ended, while it does not work out. */
export const pairingWords: Record<Exclude<z.infer<typeof pairingSchema>['state'], 'asking' | 'paired'>, string> = {
  refused: 'The TV said no. Start again, and choose yes with the remote.',
  unanswered: 'Nobody answered on the TV in time. Start again.',
  unreached: 'No TV was reached. Is it on, and is its address right? Its setting for LG Connect Apps must be on.',
};

/** What worked at a trial, step by step, up to the first that did not. */
export function trialSteps({ state, title, app }: z.infer<typeof triedSchema>): { text: string; worked: boolean }[] {
  const steps = [
    'The TV answered',
    'It knows this app',
    app ? `Stremio opened (${app})` : 'Stremio opened',
    `It took the title “${title}”`,
  ];
  const worked = ['unreached', 'unpaired', 'missing', 'app', 'title'].indexOf(state);
  return steps.slice(0, worked + 1).map((text, index) => ({ text, worked: index < worked }));
}
