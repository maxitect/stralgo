import { ANSWERED_BY } from '../../../src/auth/limits';
import { type Me, whoIsSignedIn } from './me';
import { type Fetch, request, RequestError } from './request';
import type { Others } from './together';

const RETRY_LIMIT_MS = 15000;

/** What each kind of answer is sent as. The storage prefix is the kind, so it must not change. */
const KINDS = {
  rate: { subject: 'title', field: 'opinion' },
  tastes: { subject: 'subject', field: 'answer' },
  verdicts: { subject: 'card', field: 'verdict' },
} as const;

export type Kind = keyof typeof KINDS;

/**
 * An answer kept on the phone until the server has it. The shape is that of the pages before this one, whose entries
 * may still be waiting: `title` is whatever the card is about, and `opinion` the answer, on both pages.
 */
export type Entry = {
  title: string;
  name: string;
  opinion: string | null;
  /** How a title was, sent with the verdict that it was seen. */
  level?: string;
  at: number;
  delta: number;
  key: string;
  /** Every present level was on offer. An entry of a page from before them does not say so. */
  everyLevel?: true;
  /** The card asked about a title behind a "Never". */
  check?: true;
  /** What an undoing puts back. */
  earlier?: string;
  /** Who gave it. An entry of a page from before this does not say. */
  by?: string;
  /** The invited household it was given in. Those of the first say nothing, as did every one before there were others. */
  household?: string;
};

/**
 * Whether the signed-in account may send the entry: two households may have viewers of one slug. A user name is one
 * person's on the whole server, so it tells for an entry that names no household. One that names nobody either is from
 * before there was a second.
 */
export const isMine = (entry: Pick<Entry, 'by' | 'household'>, me: Me | undefined): boolean => {
  if (!me) return true;
  if (entry.household !== undefined && entry.household !== me.household) return false;
  return entry.by ? entry.by === me.username : me.household === undefined;
};

/** Takes the answers of a household that is gone off this phone. */
export function forgetWaiting(storage: () => Storage, household: string | undefined) {
  if (!household) return;
  try {
    const held = storage();
    for (const key of Object.keys(held)) {
      if (!Object.keys(KINDS).some((kind) => key.startsWith(`${kind}:`))) continue;
      try {
        if ((JSON.parse(held.getItem(key)!) as Entry).household === household) held.removeItem(key);
      } catch {
        // One that cannot be read is nobody's
      }
    }
  } catch {
    // Without storage nothing waits
  }
}

export type Outbox = ReturnType<typeof createOutbox>;

type Options = {
  kind: Kind;
  slug: string;
  storage: () => Storage;
  fetcher: Fetch;
  /** After each change of what `state` says. */
  onChange: () => void;
  /** The server stored one, and holds this many answers. */
  onStored?: (answered: number, entry: Entry, others?: Others) => void;
  onRefused?: (title: string) => void;
};

export const retryDelay = (failures: number) => Math.min(1000 * 2 ** (failures - 1), RETRY_LIMIT_MS);

/** One viewer's unsaved answers, sent in order, each until the server has it (SPEC §8.3). */
export function createOutbox({ kind, slug, storage, fetcher, onChange, onStored, onRefused }: Options) {
  const prefix = `${kind}:${slug}:`;
  const { subject, field } = KINDS[kind];
  const me = whoIsSignedIn();
  // Another person's viewer, whom the signed-in account answers for by their leave, or because they have no account
  const forThem = !!me && me.viewer !== slug;
  const entries: Entry[] = [];
  const state = {
    failures: 0,
    lost: false,
    // 401: the session is over. 403: whoever signed in since is not this page's viewer. The answers wait
    shutOut: 0,
    refused: [] as string[],
    /** An answer is held in memory alone. */
    unstored: false,
    /** Answers for somebody who no longer lets them be given, and dropped. */
    withdrawn: 0,
    /** What they have answered themselves, once for each answer given for them that was dropped. */
    theirs: [] as { id: string; name: string }[],
    forThem,
  };
  let sending = false;
  let retry: ReturnType<typeof setTimeout> | undefined;

  try {
    const held = storage();
    for (const key of Object.keys(held)) {
      if (!key.startsWith(prefix)) continue;
      try {
        const entry = JSON.parse(held.getItem(key)!) as Entry;
        // Somebody else's answer waits for them to sign in
        if (isMine(entry, me)) entries.push({ ...entry, key });
      } catch {
        // One that cannot be read must not hold back the others
      }
    }
  } catch {
    // Without storage, answers are held in memory alone
  }
  entries.sort((a, b) => a.at - b.at);

  function forget() {
    const { key } = entries.shift()!;
    try {
      storage().removeItem(key);
    } catch {
      // Sent again after a reload, which changes nothing
    }
  }

  async function pump() {
    if (sending) return;
    sending = true;
    clearTimeout(retry);
    while (entries.length) {
      const sent = entries[0]!;
      const { title, name, opinion, level, at, everyLevel, check, earlier, by } = sent;
      try {
        const reply = await request<{ answered: number; others?: Others }>(fetcher, `/api/${kind}/${slug}`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', ...(by && { [ANSWERED_BY]: by }) },
          body: JSON.stringify({ [subject]: title, [field]: opinion, level, at, everyLevel, check, earlier }),
          keepalive: true,
        });
        forget();
        state.failures = 0;
        state.lost = false;
        state.shutOut = 0;
        onStored?.(reply.answered, sent, reply.others);
      } catch (error) {
        const status = error instanceof RequestError ? error.status : 0;
        // The server will never take this one, so it must not hold up the rest
        if (status === 400) {
          state.refused.push(name);
          forget();
          onRefused?.(title);
          continue;
        }
        if (status === 409) {
          state.theirs.push({ id: title, name });
          forget();
          onRefused?.(title);
          continue;
        }
        // The leave to answer for them was taken back, so it is never sent
        if (status === 403 && forThem && by) {
          state.withdrawn += 1;
          state.shutOut = 403;
          forget();
          continue;
        }
        state.lost = status === 404;
        state.shutOut = status === 401 || status === 403 ? status : 0;
        state.failures += 1;
        retry = setTimeout(pump, retryDelay(state.failures));
        break;
      } finally {
        onChange();
      }
    }
    sending = false;
  }

  return {
    entries: entries as readonly Entry[],
    state,
    pump,
    add(answer: Omit<Entry, 'key'>) {
      const entry = { by: me?.username, household: me?.household, ...answer, key: `${prefix}${answer.at}-${Math.random().toString(36).slice(2)}` };
      try {
        storage().setItem(entry.key, JSON.stringify(entry));
      } catch {
        state.unstored = true;
      }
      entries.push(entry);
      onChange();
      void pump();
    },
    stop: () => clearTimeout(retry),
  };
}

/** What the page says about the answers that are not saved, or nothing. */
export function outboxStatus({ entries, state }: Pick<Outbox, 'entries' | 'state'>) {
  const count = entries.length;
  const answers = count === 1 ? '1 answer' : `${count} answers`;
  let text = '';
  const theirs = state.theirs.length ? ` Not saved, as they have answered it themselves: ${[...new Set(state.theirs.map(({ name }) => name))].join(', ')}.` : '';
  if (state.forThem && (state.shutOut === 403 || state.withdrawn)) {
    const lost = state.withdrawn === 1 ? ' 1 answer was not saved.' : state.withdrawn ? ` ${state.withdrawn} answers were not saved.` : '';
    return { text: `You may no longer answer for them.${lost}`, action: undefined };
  }
  if (state.shutOut === 401) text = count ? `Signed out. Sign in to save ${answers}.` : 'Signed out. Sign in to go on.';
  else if (state.shutOut === 403)
    text = count ? `Not signed in as this viewer. ${answers} waiting.` : 'Not signed in as this viewer.';
  else if (state.lost && count)
    text = `This address no longer works. ${answers} not saved. Open the new address on this phone.`;
  else if (state.failures && count) text = `${answers} not saved yet. Trying again.`;
  else if (count > 5) text = `Saving ${answers}…`;
  if (state.refused.length) text += ` Could not save ${state.refused.join(', ')}. Answer again from a fresh page.`;
  return {
    text: `${text}${theirs}`.trim(),
    action: state.shutOut ? ('signIn' as const) : state.failures && count ? ('retry' as const) : undefined,
  };
}
