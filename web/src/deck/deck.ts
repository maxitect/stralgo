import type { Sent } from '@/lib/api';
import { createOutbox, type Kind, retryDelay } from './outbox';
import { type Fetch, request, RequestError } from './request';
import type { Others } from './together';

const REFILL_BELOW = 12;

/** `earlier`: the answer it has from before the present levels, on a card that asks whether that still fits. */
export type DeckCard = { id: string; name: string; earlier?: string; check?: object };

/** The list of the cards with an `earlier` answer, on the pages that have one (SPEC §8.3). */
export const AGAIN = 'again';

/** A card of the list of answers, or of a search: with the answer it has, if any. */
export type Listed<Card> = Card & { current?: string };

type Questions<Card> = { now: number; answered: number; questions: Card[]; left?: number };

type Options<Card> = {
  kind: Kind;
  slug: string;
  /** The tabs, the first shown first. */
  lists: readonly string[];
  storage: () => Storage;
  fetcher: Fetch;
  /** What is done once to a card that joins a list, such as loading its poster. */
  prepare?: (card: Card) => void;
};

/** `rest`: how many wait at the server, beside the queue, where it says so. */
type List<Card> = { queue: Card[]; rest?: number; end?: boolean; loading?: boolean; failures: number };

export type Deck<Card extends DeckCard> = ReturnType<typeof createDeck<Card>>;

/** The cards of a page that asks one viewer about one thing at a time, and their answers (SPEC §8.3). */
export function createDeck<Card extends DeckCard>({ kind, slug, lists, storage, fetcher, prepare }: Options<Card>) {
  const listeners = new Set<() => void>();
  let version = 0;
  const changed = () => {
    version += 1;
    for (const listener of listeners) listener();
  };

  const queues = new Map<string, List<Card>>(lists.map((name) => [name, { queue: [], failures: 0 }]));
  const listOf = (name: string) => queues.get(name)!;
  let current = lists[0]!;
  let stored: number | undefined;
  const answered = new Set<string>();
  // `revert` takes back an answer that did not go through the outbox
  let undoable: { card: Card; list: string; revert?: () => Promise<Sent<unknown>>; also?: () => Promise<Sent<unknown>> }[] = [];
  let undoError: string | undefined;
  // What the others said of the title last answered
  let said: { name: string; opinion: string; others: Others } | undefined;
  // Times are the server's, so that a phone's wrong clock cannot put an answer out of order
  let offset: number | undefined;
  const retries = new Set<ReturnType<typeof setTimeout>>();

  const outbox = createOutbox({
    kind,
    slug,
    storage,
    fetcher,
    onChange: changed,
    onStored: (count, { at, name, opinion }, others) => {
      stored = count;
      // One sent late, after another was given, is no longer what was just answered
      if (at === lastAt && opinion && others) said = { name, opinion, others };
      // What was taken back may be asked about again, and the server knows only now
      if (!opinion) refillAll();
    },
    onRefused: (title) => {
      answered.delete(title);
      // There is nothing to undo where the viewer's own answer stands
      if (outbox.state.theirs.some(({ id }) => id === title)) undoable = undoable.filter(({ card }) => card.id !== title);
    },
  });
  for (const { title, opinion } of outbox.entries) {
    if (opinion) answered.add(title);
    else answered.delete(title);
  }
  let lastAt = outbox.entries.at(-1)?.at ?? 0;

  function send({ id, name, check }: DeckCard, opinion: string | null, delta: number, earlier?: string, level?: string) {
    lastAt = Math.max(Date.now() + (offset ?? 0), lastAt + 1);
    said = undefined;
    outbox.add({ title: id, name, opinion, at: lastAt, delta, everyLevel: kind !== 'verdicts' || undefined, check: (check && opinion && true) || undefined, earlier, level });
  }

  /** How many cards of a list wait, on the phone and at the server, once it has said. */
  function left(name: string) {
    const list = queues.get(name);
    return list?.rest === undefined ? undefined : list.rest + list.queue.length;
  }

  // A marked title is in two lists, so what is settled in one goes from all
  const takeOff = (id: string) => {
    for (const list of queues.values()) list.queue = list.queue.filter((card) => card.id !== id);
  };

  // The tab of the earlier answers goes with the last of them
  function moveOn() {
    if (current === AGAIN && left(AGAIN) === 0) choose(lists[0]!);
  }

  async function refill(name: string) {
    const list = listOf(name);
    // A deck with no lists takes answers about one title
    if (!list || list.loading || list.end || list.queue.length >= REFILL_BELOW) return;
    list.loading = true;
    // The last word on each title, so that one whose answer is being undone is not held back
    const unsaved = new Map(outbox.entries.map(({ title, opinion }) => [title, opinion]));
    const held = [...list.queue.map(({ id }) => id), ...[...unsaved].filter(([, opinion]) => opinion).map(([id]) => id)];
    try {
      const reply = await request<Questions<Card>>(
        fetcher,
        `/api/${kind}/${slug}/questions?list=${name}&held=${[...new Set(held)].join()}`,
      );
      offset ??= reply.now - Date.now();
      if (!outbox.entries.length || stored === undefined) stored = reply.answered;
      const queued = new Set(list.queue.map(({ id }) => id));
      const takenBack = new Set(outbox.entries.flatMap(({ title, opinion, earlier }) => (opinion || earlier ? [] : [title])));
      const fresh = reply.questions.filter(
        ({ id, earlier }) => !answered.has(id) && !queued.has(id) && !(earlier && takenBack.has(id)),
      );
      for (const card of fresh) prepare?.(card);
      list.queue.push(...fresh);
      list.rest = reply.left;
      list.end = !fresh.length;
      list.failures = 0;
      list.loading = false;
      outbox.state.shutOut = 0;
      changed();
      moveOn();
      if (name !== current) void refill(name);
    } catch (error) {
      list.failures += 1;
      const status = error instanceof RequestError ? error.status : 0;
      outbox.state.lost ||= status === 404;
      if (status === 401 || status === 403) outbox.state.shutOut = status;
      const timer = setTimeout(() => {
        retries.delete(timer);
        list.loading = false;
        void refill(name);
      }, retryDelay(list.failures));
      retries.add(timer);
      changed();
    }
  }

  // The list on screen first, so that the pictures of the others do not hold back its own
  function refillAll() {
    for (const list of queues.values()) list.end = false;
    const shown = current;
    void refill(shown).then(() => {
      for (const name of lists) if (name !== shown) void refill(name);
    });
  }

  function choose(name: string) {
    current = name;
    changed();
    void refill(name);
  }

  return {
    outbox,
    subscribe(listener: () => void) {
      listeners.add(listener);
      return () => void listeners.delete(listener);
    },
    version: () => version,
    start() {
      changed();
      refillAll();
      void outbox.pump();
    },
    stop() {
      outbox.stop();
      for (const timer of retries) clearTimeout(timer);
    },
    list: () => current,
    card: (): Card | undefined => listOf(current).queue[0],
    /** Why there is no card. */
    waiting: () => (listOf(current).end ? 'end' : listOf(current).failures ? 'offline' : 'loading'),
    /** How many answers the viewer has given, once the server has said. */
    count: () => (stored === undefined ? undefined : stored + outbox.entries.reduce((sum, { delta }) => sum + delta, 0)),
    /** The server's time is known, so an answer can be given. */
    ready: () => offset !== undefined,
    canUndo: () => undoable.length > 0,
    /** Why the last undo did nothing. */
    undoError: () => undoError,
    said: () => said,
    left,
    /** A card waits in that list. */
    has: (name: string) => listOf(name).queue.length > 0,
    /** A tap on a tab. Any but the first opens with another card than the one on screen, where it has one. */
    choose(name: string) {
      const { queue } = listOf(name);
      const [first] = queue;
      if (name !== current && name !== lists[0] && first && first.id === listOf(current).queue[0]?.id) {
        queue.push(queue.shift()!);
      }
      choose(name);
    },
    answer(opinion: string, level?: string) {
      const card = listOf(current).queue[0];
      if (!card) return;
      takeOff(card.id);
      undoError = undefined;
      answered.add(card.id);
      undoable.push({ card, list: current });
      send(card, opinion, card.earlier ? 0 : 1, undefined, level);
      void refill(current);
      moveOn();
    },
    /** Takes the card off after an answer the server already has, such as "I didn't watch this". */
    drop(id: string, revert: () => Promise<Sent<unknown>>) {
      const card = listOf(current).queue[0];
      if (card?.id !== id) return;
      takeOff(id);
      answered.add(id);
      undoable.push({ card, list: current, revert });
      changed();
      void refill(current);
    },
    /** Who has seen it was changed away from the lists, so what they held of it no longer stands. */
    moved(id: string) {
      takeOff(id);
      answered.delete(id);
      undoable = undoable.filter((one) => one.card.id !== id);
      changed();
      refillAll();
    },
    /** What the undo of a card's answer takes back with it. */
    alsoUndo(id: string, revert: () => Promise<Sent<unknown>>) {
      const last = undoable.findLast((one) => one.card.id === id);
      if (last) last.also = revert;
    },
    undo() {
      const last = undoable.pop();
      if (!last) return;
      undoError = undefined;
      const back = () => {
        answered.delete(last.card.id);
        listOf(last.list).queue.unshift(last.card);
        choose(last.list);
      };
      if (!last.revert) {
        // An earlier answer is put back, and any other leaves none
        send(last.card, null, last.card.earlier ? 0 : -1, last.card.earlier);
        back();
        void last.also?.().then((sent) => {
          if (sent.ok) return;
          undoError = sent.error;
          changed();
        });
        return;
      }
      void last.revert().then((sent) => {
        if (sent.ok) return back();
        undoError = sent.error;
        // One the server refuses for good must not stand in the way of the answers before it
        if (!sent.refused) undoable.push(last);
        changed();
      });
    },
    /** An answer given from a list, where the card may have none yet. */
    set(card: Listed<DeckCard>, opinion: string) {
      const delta = card.current ? 0 : 1;
      answered.add(card.id);
      // What a look at an earlier answer replaced is no longer what stands
      undoable = undoable.filter((one) => one.card.id !== card.id || !one.card.earlier);
      takeOff(card.id);
      send(card, opinion, delta);
      void refill(current);
      moveOn();
    },
    /** Removes an answer from a list. What was answered stays, and may be asked about again. */
    takeBack(card: DeckCard) {
      answered.delete(card.id);
      undoable = undoable.filter((one) => one.card.id !== card.id);
      for (const list of queues.values()) {
        list.queue = list.queue.filter(({ id, earlier }) => id !== card.id || !earlier);
      }
      send(card, null, -1);
      moveOn();
    },
    /** The cards of the list of answers or of a search, each with its answer as it stands on this phone. */
    async listed(path: string, field: 'opinion' | 'answer', init?: RequestInit): Promise<Listed<Card>[]> {
      // An answer can be saved while the list is on its way, after the server read it
      const before = [...outbox.entries];
      const cards = await request<(Card & Partial<Record<typeof field, string>>)[]>(fetcher, `/api/${kind}/${slug}/${path}`, init);
      // What was not saved then, or is not now, is newer than what the server sent
      const unsaved = new Map([...before, ...outbox.entries].map(({ title, opinion, earlier }) => [title, opinion ?? earlier]));
      const listed = cards.map((card) => ({
        ...card,
        current: unsaved.has(card.id) ? unsaved.get(card.id) : card[field],
      }));
      if (path !== 'answers') return listed;
      // The server's list lacks a card whose first answer is not saved yet
      const sent = new Set(cards.map(({ id }) => id));
      const missing = undoable.flatMap(({ card }) => {
        const opinion = unsaved.get(card.id);
        // To be asked on is no answer to list
        return opinion && opinion !== 'keep' && !sent.has(card.id) ? [{ ...card, current: opinion }] : [];
      });
      return [...missing.reverse(), ...listed];
    },
    /** One title's card as the server has it, with the answer as it stands on this phone. */
    async one(id: string): Promise<Listed<Card>> {
      const before = [...outbox.entries];
      const reply = await request<{ now: number; card: Card & { opinion?: string } }>(fetcher, `/api/${kind}/${slug}/title/${id}`);
      offset ??= reply.now - Date.now();
      const unsaved = new Map([...before, ...outbox.entries].map(({ title, opinion, earlier }) => [title, opinion ?? earlier]));
      changed();
      return { ...reply.card, current: unsaved.has(id) ? unsaved.get(id) : reply.card.opinion };
    },
    /** A page left open goes stale: another phone may have answered. The title on screen stays. */
    refresh() {
      for (const list of queues.values()) {
        const kept = list.queue.slice(0, 1);
        if (list.rest !== undefined) list.rest += list.queue.length - kept.length;
        list.queue = kept;
      }
      changed();
      refillAll();
    },
  };
}
