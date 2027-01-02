import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { Sent } from '@/lib/api';
import { AGAIN, createDeck, type DeckCard } from './deck';
import { createOutbox, forgetWaiting, outboxStatus } from './outbox';
import { signedInAs } from './me';
import { waitingQueues } from './unsent';
import { createTapGuard } from './use-tap';

class Phone {
  private kept = new Map<string, string>();
  storage = () => {
    const kept = this.kept;
    return new Proxy(
      {
        getItem: (key: string) => kept.get(key) ?? null,
        setItem: (key: string, value: string) => void kept.set(key, value),
        removeItem: (key: string) => void kept.delete(key),
      },
      { ownKeys: () => [...kept.keys()], getOwnPropertyDescriptor: () => ({ enumerable: true, configurable: true }) },
    ) as unknown as Storage;
  };
  keys = () => [...this.kept.keys()];
}

type Body = Record<string, unknown>;

/** A server that answers as the API does, or not at all. */
function server(cards: DeckCard[] = []) {
  const sent: [string, Body][] = [];
  const state = { online: true, status: 200, answered: 0 };
  const fetcher = (async (path: string, init?: RequestInit) => {
    if (!state.online) throw new TypeError('offline');
    // A session that is over, or another viewer's, refuses the reads too
    if (state.status === 401 || state.status === 403) return new Response(null, { status: state.status });
    if (init?.method === 'POST') {
      if (state.status !== 200) return new Response(null, { status: state.status });
      sent.push([path, JSON.parse(init.body as string) as Body]);
      return Response.json({ answered: ++state.answered });
    }
    if (path.endsWith('/answers')) return Response.json([{ ...cards[2], opinion: 'skip' }]);
    const held = new URL(path, 'http://x').searchParams.get('held')?.split(',') ?? [];
    return Response.json({ now: Date.now(), answered: state.answered, questions: cards.filter(({ id }) => !held.includes(id)) });
  }) as typeof fetch;
  return { fetcher, sent, state };
}

const cards = ['tt1', 'tt2', 'tt3'].map((id) => ({ id, name: `Film ${id}` }));
const open = (phone: Phone, fetcher: typeof fetch, slug = 'alex') =>
  createDeck({ kind: 'rate', slug, lists: ['discover'], storage: phone.storage, fetcher });
const settle = () => vi.advanceTimersByTimeAsync(0);

/** A deck whose lists each hold what `waiting` has for them. */
async function openLists(waiting: Record<string, DeckCard[]>, onPost?: () => void) {
  const fetcher = (async (path: string, init?: RequestInit) => {
    if (init?.method === 'POST') {
      await new Promise((done) => setTimeout(done, 100));
      onPost?.();
      return Response.json({ answered: 0 });
    }
    const { searchParams } = new URL(path, 'http://x');
    const held = searchParams.get('held')!.split(',');
    const questions = waiting[searchParams.get('list')!]!.filter(({ id }) => !held.includes(id));
    return Response.json({ now: Date.now(), answered: 0, questions });
  }) as typeof fetch;
  const deck = createDeck({ kind: 'rate', slug: 'alex', lists: Object.keys(waiting), storage: new Phone().storage, fetcher });
  deck.start();
  await settle();
  return deck;
}

beforeEach(() => void vi.useFakeTimers({ now: 1_000_000 }));
afterEach(() => void vi.useRealTimers());

describe('the deck', () => {
  it('says what the others said of the title just answered, until the next answer', async () => {
    const others = [{ name: 'Sam', opinion: 'loved' }];
    const { fetcher } = server(cards);
    const told = (async (path: string, init?: RequestInit) => {
      const reply = await fetcher(path, init);
      if (init?.method !== 'POST') return reply;
      const { opinion } = JSON.parse(init.body as string) as Body;
      return Response.json({ ...((await reply.json()) as Body), others: opinion === 'skip' ? undefined : others });
    }) as typeof fetch;
    const deck = open(new Phone(), told);
    deck.start();
    await settle();

    deck.answer('liked');
    await settle();
    expect(deck.said()).toEqual({ name: 'Film tt1', opinion: 'liked', others });
    deck.answer('skip');
    await settle();
    expect(deck.said()).toBeUndefined();
  });

  it('keeps answers given offline and sends them in order once back, after a reload too', async () => {
    const phone = new Phone();
    const { fetcher, sent, state } = server(cards);
    const before = open(phone, fetcher);
    before.start();
    await settle();

    state.online = false;
    before.answer('liked');
    before.answer('disliked');
    await settle();
    expect(phone.keys()).toHaveLength(2);
    expect(outboxStatus(before.outbox).text).toBe('2 answers not saved yet. Trying again.');
    before.stop();

    state.online = true;
    const after = open(phone, fetcher);
    after.start();
    await settle();

    expect(sent.map(([path, body]) => `${path} ${String(body.title)} ${String(body.opinion)}`)).toEqual([
      '/api/rate/alex tt1 liked',
      '/api/rate/alex tt2 disliked',
    ]);
    expect(sent.map(([, body]) => body.at as number)).toEqual([...sent.map(([, body]) => body.at as number)].sort());
    expect(phone.keys()).toEqual([]);
  });

  it('says of an answer given offline that its card was a check, and of no other', async () => {
    const phone = new Phone();
    const { fetcher, sent, state } = server([{ ...cards[0]!, check: { id: 'p7', name: 'Robin Invented' } }, ...cards.slice(1)]);
    const before = open(phone, fetcher);
    before.start();
    await settle();
    state.online = false;
    before.answer('interested');
    before.answer('liked');
    before.undo();
    before.undo();
    before.stop();
    state.online = true;
    open(phone, fetcher).start();
    await settle();
    expect(sent.map(([, { title, opinion, check }]) => [title, opinion, check])).toEqual([
      ['tt1', 'interested', true], ['tt2', 'liked', undefined], ['tt2', null, undefined], ['tt1', null, undefined],
    ]);
  });

  it('is not ready for an answer until it knows the server’s time', async () => {
    const { fetcher, state } = server(cards);
    state.online = false;
    const deck = open(new Phone(), fetcher);
    deck.start();
    await settle();
    expect(deck.ready()).toBe(false);
    state.online = true;
    await vi.advanceTimersByTimeAsync(1000);
    expect(deck.ready()).toBe(true);
  });

  it('prepares the cards of the list on screen before those of the others', async () => {
    const prepared: string[] = [];
    const fetcher = (async (path: string) => {
      const list = new URL(path, 'http://x').searchParams.get('list')!;
      if (list === 'discover') await new Promise((done) => setTimeout(done, 1000));
      return Response.json({ now: Date.now(), answered: 0, questions: [{ id: list, name: list }] });
    }) as typeof fetch;
    const deck = createDeck({
      kind: 'rate',
      slug: 'alex',
      lists: ['discover', 'library'],
      storage: new Phone().storage,
      fetcher,
      prepare: ({ id }) => void prepared.push(id),
    });
    deck.start();
    await vi.advanceTimersByTimeAsync(1000);
    expect([...new Set(prepared)]).toEqual(['discover', 'library']);
    deck.stop();
  });

  it.each(['an answer taken back', 'a page left open', 'a play disowned'])('opens another card on a tap on a tab, also after %s', async (after) => {
    const [marked, late] = [cards[0]!, cards[1]!];
    const waiting: Record<string, DeckCard[]> = { discover: [marked, cards[2]!], library: [marked] };
    const arrive = () => void (waiting.library = [late, marked]);
    const deck = await openLists(waiting, arrive);

    if (after === 'an answer taken back') deck.takeBack(late);
    else {
      arrive();
      if (after === 'a page left open') deck.refresh();
      else deck.moved(late.id);
    }
    await vi.advanceTimersByTimeAsync(100);
    deck.choose('library');
    expect(deck.card()).toEqual(late);
    await settle();
    expect(deck.card()).toEqual(late);
    deck.choose('discover');
    expect(deck.card()).toEqual(marked);
  });

  it('retries by itself', async () => {
    const phone = new Phone();
    const { fetcher, sent, state } = server(cards);
    const deck = open(phone, fetcher);
    deck.start();
    await settle();
    state.online = false;
    deck.answer('liked');
    await settle();
    state.online = true;
    await vi.advanceTimersByTimeAsync(1000);

    expect(sent).toHaveLength(1);
    expect(outboxStatus(deck.outbox).text).toBe('');
  });

  it('takes an answer back from a list once, with nothing left of it to undo', async () => {
    const { fetcher, sent } = server(cards);
    const deck = open(new Phone(), fetcher);
    deck.start();
    await settle();
    deck.answer('liked');
    deck.answer('disliked');
    deck.takeBack(cards[1]!);
    deck.undo();
    await settle();
    expect(sent.map(([, body]) => `${String(body.title)} ${String(body.opinion)}`)).toEqual([
      'tt1 liked',
      'tt2 disliked',
      'tt2 null',
      'tt1 null',
    ]);
    expect(deck.canUndo()).toBe(false);
  });

  it('takes the last answer back, which is sent as no answer, and shows its card again', async () => {
    const { fetcher, sent } = server(cards);
    const deck = open(new Phone(), fetcher);
    deck.start();
    await settle();

    deck.answer('liked');
    await settle();
    expect(deck.card()?.id).toBe('tt2');
    expect(deck.count()).toBe(1);
    deck.undo();
    await settle();

    expect(deck.card()?.id).toBe('tt1');
    expect(sent.at(-1)?.[1]).toMatchObject({ title: 'tt1', opinion: null });
    expect(sent[1]![1].at as number).toBeGreaterThan(sent[0]![1].at as number);
  });

  it('takes back an answer the server already has, and lets one it refuses go', async () => {
    const { fetcher, sent } = server(cards);
    const deck = open(new Phone(), fetcher);
    deck.start();
    await settle();
    deck.answer('liked');
    let reply: Sent<unknown> = { ok: false, error: 'No answer', refused: false };
    deck.drop('tt2', () => Promise.resolve(reply));
    expect(deck.card()?.id).toBe('tt3');

    deck.undo();
    await settle();
    expect(deck.undoError()).toBe('No answer');
    expect(deck.card()?.id).toBe('tt3');
    reply = { ok: true, data: undefined };
    deck.undo();
    await settle();
    expect(deck.undoError()).toBeUndefined();
    expect(deck.card()?.id).toBe('tt2');

    deck.drop('tt2', () => Promise.resolve(reply));
    reply = { ok: false, error: 'Too late', refused: true };
    deck.undo();
    await settle();
    expect(deck.undoError()).toBe('Too late');
    // The answer before it can still be taken back
    deck.undo();
    await settle();
    expect(deck.card()?.id).toBe('tt1');
    expect(sent.at(-1)?.[1]).toMatchObject({ title: 'tt1', opinion: null });
  });

  it('lists an answer that is not saved yet, as it stands on the phone', async () => {
    const { fetcher, state } = server(cards);
    const deck = open(new Phone(), fetcher);
    deck.start();
    await settle();
    state.status = 500;
    deck.answer('liked');
    deck.answer('disliked');
    const found = await deck.listed('answers', 'opinion');

    expect(found.map(({ id, current }) => `${id} ${current}`)).toEqual(['tt2 disliked', 'tt1 liked', 'tt3 skip']);
  });

  it('takes back with an answer what was added to it, and says so where that is refused', async () => {
    const { fetcher, sent } = server(cards);
    const deck = open(new Phone(), fetcher);
    deck.start();
    await settle();
    const reverted: string[] = [];
    deck.answer('not_interested');
    deck.alsoUndo('tt1', async () => (reverted.push('tt1'), { ok: false, refused: true, error: 'It stays.' }));
    deck.undo();
    await settle();
    expect(reverted).toEqual(['tt1']);
    expect(sent.at(-1)![1]).toMatchObject({ title: 'tt1', opinion: null });
    expect(deck.card()?.id).toBe('tt1');
    expect(deck.undoError()).toBe('It stays.');
  });

  it('drops an answer the server will never take, says so, and goes on', async () => {
    const phone = new Phone();
    const { fetcher, state } = server(cards);
    const deck = open(phone, fetcher);
    deck.start();
    await settle();
    state.status = 400;
    deck.answer('liked');
    await settle();

    expect(phone.keys()).toEqual([]);
    expect(outboxStatus(deck.outbox).text).toBe('Could not save Film tt1. Answer again from a fresh page.');
  });

  it.each([
    [401, 'Signed out. Sign in to save 1 answer.', 'signIn'],
    [403, 'Not signed in as this viewer. 1 answer waiting.', 'signIn'],
    [404, 'This address no longer works. 1 answer not saved. Open the new address on this phone.', 'retry'],
  ])('keeps the answer on a %i', async (status, text, action) => {
    const phone = new Phone();
    const { fetcher, state } = server(cards);
    const deck = open(phone, fetcher);
    deck.start();
    await settle();
    state.status = status;
    deck.answer('liked');
    await settle();

    expect(phone.keys()).toHaveLength(1);
    expect(outboxStatus(deck.outbox)).toEqual({ text, action });
  });
});

describe('a card that leads two lists', () => {
  const both = () => openLists({ discover: [cards[0]!, cards[1]!], library: [cards[0]!, cards[2]!] });

  it.each([
    ['answered', (deck: Awaited<ReturnType<typeof both>>) => deck.answer('liked')],
    ['answered from a search', (deck: Awaited<ReturnType<typeof both>>) => deck.set(cards[0]!, 'liked')],
    ['not watched', (deck: Awaited<ReturnType<typeof both>>) => deck.drop('tt1', async () => ({ ok: true, data: undefined }))],
  ])('goes from both once %s', async (_, settleIt) => {
    const deck = await both();
    settleIt(deck);
    expect(deck.card()?.id).toBe('tt2');
    deck.choose('library');
    expect(deck.card()?.id).toBe('tt3');
    deck.stop();
  });
});

describe('the list of earlier answers', () => {
  /** A server that holds earlier answers, and looks at each as the API does. */
  function holding(ids: string[], batch = 24) {
    const waiting = new Map(ids.map((id) => [id, 'liked']));
    const sent: Body[] = [];
    const fetcher = (async (path: string, init?: RequestInit) => {
      if (init?.method === 'POST') {
        const body = JSON.parse(init.body as string) as Body;
        sent.push(body);
        if (body.opinion) waiting.delete(body.title as string);
        else if (body.earlier) waiting.set(body.title as string, body.earlier as string);
        else waiting.delete(body.title as string);
        return Response.json({ answered: ids.length });
      }
      const url = new URL(path, 'http://x');
      if (url.pathname.endsWith('/answers')) return Response.json(ids.map((id) => ({ id, name: id, opinion: 'liked' })));
      const held = url.searchParams.get('held')!.split(',');
      const open = url.searchParams.get('list') === AGAIN ? [...waiting].filter(([id]) => !held.includes(id)) : [];
      return Response.json({
        now: Date.now(),
        answered: ids.length,
        questions: open.slice(0, batch).map(([id, earlier]) => ({ id, name: id, earlier })),
        ...(url.searchParams.get('list') === AGAIN && { left: Math.max(0, open.length - batch) }),
      });
    }) as typeof fetch;
    return { fetcher, sent };
  }
  const started = async (fetcher: typeof fetch, phone = new Phone()) => {
    const deck = createDeck({ kind: 'rate', slug: 'alex', lists: ['discover', AGAIN], storage: phone.storage, fetcher });
    deck.start();
    await settle();
    deck.choose(AGAIN);
    await settle();
    return deck;
  };

  it('counts what is left, beyond what the phone holds, and adds nothing to the answers given', async () => {
    const { fetcher, sent } = holding(Array.from({ length: 40 }, (_, i) => `tt${i}`));
    const deck = await started(fetcher);
    expect(deck.left(AGAIN)).toBe(40);
    for (let i = 0; i < 15; i++) {
      deck.answer('liked');
      expect(deck.left(AGAIN)).toBe(39 - i);
      await settle();
      expect(deck.left(AGAIN)).toBe(39 - i);
    }
    expect(deck.count()).toBe(40);
    expect(sent[0]).toEqual({ title: 'tt0', opinion: 'liked', at: expect.any(Number) as number, everyLevel: true });
    deck.refresh();
    expect(deck.left(AGAIN)).toBe(25);
    await settle();
    expect(deck.left(AGAIN)).toBe(25);
  });

  it('puts the earlier answer back on an undo, with its card in front', async () => {
    const { fetcher, sent } = holding(['tt1', 'tt2']);
    const deck = await started(fetcher);
    deck.answer('loved');
    expect(deck.card()?.id).toBe('tt2');
    deck.undo();
    await settle();
    expect(deck.card()).toMatchObject({ id: 'tt1', earlier: 'liked' });
    expect(deck.left(AGAIN)).toBe(2);
    expect(deck.count()).toBe(2);
    expect(sent.at(-1)).toMatchObject({ title: 'tt1', opinion: null, earlier: 'liked' });
  });

  it('lists an answer undone and not saved yet as it was before', async () => {
    const { fetcher } = holding(['tt1']);
    const deck = await started((path, init) => (init?.method === 'POST' ? Promise.reject(new TypeError('offline')) : fetcher(path, init)));
    deck.answer('loved');
    expect((await deck.listed('answers', 'opinion')).map(({ current }) => current)).toEqual(['loved']);
    deck.undo();
    expect((await deck.listed('answers', 'opinion')).map(({ current }) => current)).toEqual(['liked']);
  });

  it('goes with its last card, and comes back with an undo', async () => {
    const { fetcher } = holding(['tt1', 'tt2']);
    const deck = await started(fetcher);
    deck.answer('liked');
    deck.set({ id: 'tt2', name: 'tt2', current: 'liked' } as DeckCard, 'loved');
    expect(deck.left(AGAIN)).toBe(0);
    expect(deck.list()).toBe('discover');
    await settle();
    deck.undo();
    expect(deck.list()).toBe(AGAIN);
    expect(deck.card()?.id).toBe('tt1');
  });

  it('undoes no look at an answer that was changed since in the list of answers', async () => {
    const { fetcher, sent } = holding(['tt1', 'tt2', 'tt3']);
    const deck = await started(fetcher);
    deck.answer('loved');
    deck.answer('liked');
    deck.set({ id: 'tt2', name: 'tt2', current: 'liked' }, 'fine');
    deck.undo();
    await settle();
    expect(sent.at(-1)).toMatchObject({ title: 'tt1', opinion: null, earlier: 'liked' });
    expect(deck.card()?.id).toBe('tt1');
    expect(deck.canUndo()).toBe(false);
  });

  it('drops a card whose answer is taken back in the list of answers', async () => {
    const { fetcher, sent } = holding(['tt1', 'tt2']);
    const deck = await started(fetcher);
    deck.takeBack({ id: 'tt1', name: 'tt1' });
    await settle();
    expect(deck.card()?.id).toBe('tt2');
    expect(deck.left(AGAIN)).toBe(1);
    expect(sent.at(-1)).toEqual({ title: 'tt1', opinion: null, at: expect.any(Number) as number, everyLevel: true });
  });
});

describe('one title’s card, in a deck with no list', () => {
  it('has the answer as it stands on the phone, and sends one given offline once back', async () => {
    const phone = new Phone();
    const { fetcher, sent, state } = server();
    const card = { id: 'tt1', name: 'Film tt1', opinion: 'liked' };
    const reads = (async (path: string, init?: RequestInit) =>
      path.endsWith('/title/tt1') ? Response.json({ now: Date.now(), card }) : fetcher(path, init)) as typeof fetch;
    const deck = createDeck({ kind: 'rate', slug: 'alex', lists: [], storage: phone.storage, fetcher: reads });
    deck.start();
    const found = await deck.one('tt1');
    expect(found.current).toBe('liked');

    state.online = false;
    deck.set(found, 'loved');
    await settle();
    expect((await deck.one('tt1')).current).toBe('loved');
    deck.takeBack(found);
    expect((await deck.one('tt1')).current).toBeUndefined();

    state.online = true;
    await vi.advanceTimersByTimeAsync(4000);
    expect(sent.map(([, body]) => body.opinion)).toEqual(['loved', null]);
    expect(phone.keys()).toEqual([]);
  });
});

describe('answers left by the pages before', () => {
  // As `deck.client.js` wrote them, on the version with the token in the address and on the one with accounts
  const old = (phone: Phone, kind: string, slug: string, title: string, opinion: string, at: number) =>
    phone.storage().setItem(
      `${kind}:${slug}:${at}-abc`,
      JSON.stringify({ title, name: title, opinion, at, delta: 1, key: `${kind}:${slug}:${at}-abc` }),
    );

  it('are sent by the viewer’s own page alone, each as what it was', async () => {
    const phone = new Phone();
    old(phone, 'rate', 'alex', 'tt1', 'liked', 2000);
    old(phone, 'rate', 'alex', 'tt2', 'not_interested', 1000);
    old(phone, 'tastes', 'alex', 'c:drama', 'love', 3000);
    old(phone, 'rate', 'sam', 'tt3', 'favourite', 4000);
    const { fetcher, sent } = server();
    for (const kind of ['rate', 'tastes'] as const) {
      await createOutbox({ kind, slug: 'alex', storage: phone.storage, fetcher, onChange: () => {} }).pump();
    }

    expect(sent).toEqual([
      ['/api/rate/alex', { title: 'tt2', opinion: 'not_interested', at: 1000 }],
      ['/api/rate/alex', { title: 'tt1', opinion: 'liked', at: 2000 }],
      ['/api/tastes/alex', { subject: 'c:drama', answer: 'love', at: 3000 }],
    ]);
    expect(phone.keys()).toEqual(['rate:sam:4000-abc']);
  });

  it('are sent although one of them cannot be read', async () => {
    const phone = new Phone();
    phone.storage().setItem('rate:alex:1-abc', '{');
    old(phone, 'rate', 'alex', 'tt1', 'liked', 2000);
    old(phone, 'rate', 'alex', 'tt2', 'liked', 1000);
    const { fetcher, sent } = server();
    await createOutbox({ kind: 'rate', slug: 'alex', storage: phone.storage, fetcher, onChange: () => {} }).pump();

    expect(sent.map(([, body]) => body.title)).toEqual(['tt2', 'tt1']);
  });

  it('are not asked about again', async () => {
    const phone = new Phone();
    old(phone, 'rate', 'alex', 'tt1', 'liked', 2000);
    const { fetcher, state } = server(cards);
    state.status = 500;
    const deck = open(phone, fetcher);
    deck.start();
    await settle();

    expect(deck.card()?.id).toBe('tt2');
  });
});

describe('answers given for somebody, kept on the phone', () => {
  const admin = { username: 'boss', viewer: 'alex' };
  afterEach(() => signedInAs(undefined));

  /** The admin answers one card for Sam with no connection, and leaves. */
  async function begun() {
    const phone = new Phone();
    const api = server(cards);
    signedInAs(admin);
    const deck = open(phone, api.fetcher, 'sam');
    deck.start();
    await settle();
    api.state.online = false;
    deck.answer('liked');
    await settle();
    deck.stop();
    api.state.online = true;
    return { phone, api };
  }

  const send = async (phone: Phone, fetcher: typeof fetch) => {
    const outbox = createOutbox({ kind: 'rate', slug: 'sam', storage: phone.storage, fetcher, onChange: () => {} });
    await outbox.pump();
    outbox.stop();
    return outbox;
  };

  it('waits in Sam’s queue after switching back, and arrives there with who gave it', async () => {
    const { phone, api } = await begun();
    expect(waitingQueues(phone.storage(), admin, '/rate/alex', 'alex')).toEqual([{ kind: 'rate', slug: 'sam' }]);
    // A page that sends them itself, and one that Sam's leave no longer opens
    for (const path of ['/rate/sam', '/', '/title/tt1']) expect(waitingQueues(phone.storage(), admin, path, 'sam')).toEqual([]);
    for (const path of ['/tastes/sam', '/more']) expect(waitingQueues(phone.storage(), admin, path, 'sam')).toHaveLength(1);
    expect(waitingQueues(phone.storage(), admin, '/rate/sam', 'alex')).toHaveLength(1);
    const seen: (string | null)[] = [];
    await send(phone, (path, init) => {
      seen.push(new Headers(init?.headers).get('x-answered-by'));
      return api.fetcher(path, init);
    });
    expect(api.sent.map(([path, body]) => [path, body.title])).toEqual([['/api/rate/sam', 'tt1']]);
    expect(seen).toEqual(['boss']);
    expect(phone.keys()).toEqual([]);
  });

  it('is left alone while somebody else is signed in', async () => {
    const { phone, api } = await begun();
    signedInAs({ username: 'sam', viewer: 'sam' });
    await send(phone, api.fetcher);
    expect(waitingQueues(phone.storage(), { username: 'sam', viewer: 'sam' }, '/', 'alex')).toEqual([]);
    expect(api.sent).toEqual([]);
    expect(phone.keys()).toHaveLength(1);
  });

  it('is dropped, and said so, once the leave is taken back', async () => {
    const { phone, api } = await begun();
    api.state.status = 403;
    const outbox = await send(phone, api.fetcher);
    expect(phone.keys()).toEqual([]);
    expect(outboxStatus(outbox).text).toBe('You may no longer answer for them. 1 answer was not saved.');
  });

  it('is dropped, and said so, where they have answered themselves', async () => {
    const { phone, api } = await begun();
    api.state.status = 409;
    const outbox = await send(phone, api.fetcher);
    expect(phone.keys()).toEqual([]);
    expect(outboxStatus(outbox).text).toBe('Not saved, as they have answered it themselves: Film tt1.');
  });

  it('leaves nothing to undo where they have answered themselves', async () => {
    const phone = new Phone();
    const api = server(cards);
    signedInAs(admin);
    const deck = open(phone, api.fetcher, 'sam');
    deck.start();
    await settle();
    api.state.status = 409;
    deck.answer('liked');
    await settle();
    expect(deck.canUndo()).toBe(false);
    deck.stop();
  });
});

describe('a tap', () => {
  const tap = { detail: 1, timeStamp: 1000 };

  it('is dropped when it comes too soon after the last', () => {
    const guard = createTapGuard(() => 'tt1');
    const button = {};
    expect(guard.allow(button, tap)).toBe(true);
    expect(guard.allow(button, { ...tap, timeStamp: 1349 })).toBe(false);
    expect(guard.allow(button, { ...tap, timeStamp: 1350 })).toBe(true);
  });

  it('answers the card that was there when the finger went down, or none', () => {
    let shown = 'tt1';
    const guard = createTapGuard(() => shown);
    const button = {};
    guard.down(button);
    shown = 'tt2';
    expect(guard.allow(button, tap)).toBe(false);
    // A key press has no finger
    expect(guard.allow(button, { detail: 0, timeStamp: 2000 })).toBe(true);
  });
});

describe('the deck of verdicts', () => {
  it('sends the card with its run, and takes a verdict back with none', async () => {
    const phone = new Phone();
    const { fetcher, sent } = server([{ id: '3:tt1', name: 'Film 1' }]);
    const deck = createDeck({ kind: 'verdicts', slug: 'alex', lists: ['today'], storage: phone.storage, fetcher });
    deck.start();
    await settle();
    deck.answer('yes');
    await settle();
    deck.undo();
    await settle();
    expect(sent).toEqual([
      ['/api/verdicts/alex', expect.objectContaining({ card: '3:tt1', verdict: 'yes' })],
      ['/api/verdicts/alex', expect.objectContaining({ card: '3:tt1', verdict: null })],
    ]);
  });
});

describe('a title seen, with no connection', () => {
  it('is kept with how it was, and sent once when the connection is back, with its undo after it', async () => {
    const phone = new Phone();
    const { fetcher, sent, state } = server(cards);
    const deck = createDeck({ kind: 'verdicts', slug: 'alex', lists: ['today'], storage: phone.storage, fetcher });
    deck.start();
    await settle();
    state.online = false;
    deck.answer('seen', 'loved');
    await settle();
    expect(deck.card()?.id).toBe('tt2');
    // A reload keeps both halves in one entry
    expect(phone.keys()).toHaveLength(1);
    deck.stop();

    state.online = true;
    const again = createDeck({ kind: 'verdicts', slug: 'alex', lists: ['today'], storage: phone.storage, fetcher });
    again.start();
    await settle();
    expect(sent.map(([, body]) => body)).toEqual([{ card: 'tt1', verdict: 'seen', level: 'loved', at: expect.any(Number) as number }]);
    expect(phone.keys()).toEqual([]);
  });

  it('is undone by a verdict of none, with no level', async () => {
    const { fetcher, sent } = server(cards);
    const deck = createDeck({ kind: 'verdicts', slug: 'alex', lists: ['today'], storage: new Phone().storage, fetcher });
    deck.start();
    await settle();
    deck.answer('seen', 'fine');
    deck.undo();
    await settle();
    expect(sent.map(([, body]) => body)).toMatchObject([{ verdict: 'seen', level: 'fine' }, { verdict: null }]);
    expect(sent[1]![1]).not.toHaveProperty('level');
    expect(deck.card()?.id).toBe('tt1');
  });
});

describe('answers on a phone that two households share, each with an Alex', () => {
  afterEach(() => signedInAs(undefined));
  const ours = { username: 'alex', viewer: 'alex' };
  const theirs = { username: 'alex_too', viewer: 'alex', household: 'b2f0' };
  const entry = { title: 'tt1', name: 'Film tt1', opinion: 'liked', at: 1, delta: 1 };
  const put = (phone: Phone, name: string, more: object) => phone.storage().setItem(`rate:alex:1-${name}`, JSON.stringify({ ...entry, title: name, ...more }));
  /** What the signed-in account sends of what waits there. */
  const sends = async (phone: Phone, me: typeof ours | typeof theirs) => {
    const api = server();
    signedInAs(me);
    const outbox = createOutbox({ kind: 'rate', slug: 'alex', storage: phone.storage, fetcher: api.fetcher, onChange: () => {} });
    await outbox.pump();
    outbox.stop();
    return api.sent.map(([, body]) => body.title);
  };

  it('are kept with the household, and sent by nobody of the other', async () => {
    const phone = new Phone();
    const api = server(cards);
    api.state.online = false;
    signedInAs(theirs);
    const outbox = createOutbox({ kind: 'rate', slug: 'alex', storage: phone.storage, fetcher: api.fetcher, onChange: () => {} });
    outbox.add(entry);
    outbox.stop();
    expect(JSON.parse(phone.storage().getItem(phone.keys()[0]!)!)).toMatchObject({ by: 'alex_too', household: 'b2f0' });
    expect(waitingQueues(phone.storage(), ours, '/more', 'alex')).toEqual([]);
    expect(await sends(phone, ours)).toEqual([]);
    expect(await sends(phone, theirs)).toEqual(['tt1']);
    expect(phone.keys()).toEqual([]);
  });

  it('still arrive from before they were, by the name of who gave them, or else for the first household', async () => {
    const phone = new Phone();
    put(phone, 'named', { by: 'alex' });
    put(phone, 'theirs', { by: 'alex_too' });
    put(phone, 'oldest', {});
    expect(await sends(phone, theirs)).toEqual(['theirs']);
    expect((await sends(phone, ours)).toSorted()).toEqual(['named', 'oldest']);
    expect(phone.keys()).toEqual([]);
  });

  it('go from the phone with the household that left, and no other’s do', () => {
    const phone = new Phone();
    put(phone, 'theirs', { by: 'alex_too', household: 'b2f0' });
    put(phone, 'ours', { by: 'alex' });
    phone.storage().setItem('setup-skipped:alex', '[]');
    forgetWaiting(phone.storage, undefined);
    expect(phone.keys()).toHaveLength(3);
    forgetWaiting(phone.storage, 'b2f0');
    expect(phone.keys()).toEqual(['rate:alex:1-ours', 'setup-skipped:alex']);
  });
});
