import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../addon/app.js';
import { authSecret, createAccount, sessionCookie } from '../auth/test-session.js';
import { configSchema } from '../config.js';
import { homeRows, imdbRatings, titles, tvs } from '../db/schema/index.js';
import { useTestDb } from '../db/test-db.js';
import { ensureViewers } from '../db/viewers.js';
import { params } from '../engine/params.js';
import { tvEndpoint } from '../sources/home-network.js';
import { makeCertificate, startTv, TV_KEY } from '../sources/test-tv.js';
import { openedSchema, pairingSchema, triedSchema, tvsSchema } from './schema/tv.js';

// Where the app would call each address: always a port of this machine that the tests listen on, or one nothing does
const doors = vi.hoisted(() => ({ secure: 0, plain: 0, wake: 0, dialled: [] as string[] }));
vi.mock('../sources/home-network.js', async (original) => {
  const real = await original<typeof import('../sources/home-network.js')>();
  return {
    ...real,
    tvEndpoint: (address: string, service: 'secure' | 'plain' | 'wake') => {
      // The real check first
      real.tvEndpoint(address, service);
      doors.dialled.push(`${service} ${address}`);
      return { host: '127.0.0.1', port: doors[service] };
    },
  };
});

const db = useTestDb();
const token = 'c'.repeat(64);
const config = configSchema.parse({ viewers: [{ slug: 'alex', name: 'Alex' }, { slug: 'sam', name: 'Sam' }], region: 'GB' });
const ADDRESS = '10.255.254.253';
const [film, series] = ['tt9900001', 'tt9900002'];

const certificate = makeCertificate();
type Tv = Awaited<ReturnType<typeof startTv>>;
let running: Tv[] = [];
let app: ReturnType<typeof createApp>;
let cookies: Record<'boss' | 'sam', string>;
let logged: string[];

const post = (path: string, body: unknown = {}, as: 'boss' | 'sam' = 'boss') =>
  app.request(`/api/tv${path}`, {
    method: 'POST',
    headers: { cookie: cookies[as], 'sec-fetch-site': 'same-origin', 'content-type': 'application/json' },
    body: JSON.stringify(body),
  });
const get = (path: string, as: 'boss' | 'sam' = 'boss') => app.request(path, { headers: { cookie: cookies[as] } });

/** Port 1 of this machine: nothing listens there. */
const nothing = 1;
const plugIn = async (own = certificate) => {
  const tv = await startTv(own);
  running.push(tv);
  Object.assign(doors, { secure: tv.port, wake: tv.wakePort });
  return tv;
};
const pair = async (name = 'Living room', address = ADDRESS) => post('/pair', { address, name });
const state = async (response: Response | Promise<Response>) => pairingSchema.parse(await (await response).json()).state;
const settled = () => vi.waitFor(async () => {
  const now = await state(post('/pair/check'));
  expect(now).not.toBe('asking');
  return now;
}, 5000);
const paired = async () => {
  const tv = await plugIn();
  await pair();
  expect(await settled()).toBe('paired');
  tv.heard.length = 0;
  return tv;
};
const theTv = async () => (await db.select().from(tvs))[0]!;
const open = async (title: string, as: 'boss' | 'sam' = 'boss') => post('/open', { tv: (await theTv()).id, title }, as);
const opened = async (title: string) => openedSchema.parse(await (await open(title)).json());
const picked = async () => ((await (await get('/api/picked')).json()) as { items: { titleId: string }[] }).items.map(({ titleId }) => titleId);
const launches = (tv: Tv) => tv.heard.filter(({ uri }) => uri === 'ssap://system.launcher/launch').map(({ payload }) => payload);
const restart = () => (app = createApp({ token, config, authSecret }));

beforeEach(async () => {
  logged = [];
  for (const method of ['log', 'error', 'warn'] as const) vi.spyOn(console, method).mockImplementation((...said) => void logged.push(said.join(' ')));
  vi.stubEnv('AUTH_SECRET', authSecret);
  Object.assign(doors, { secure: nothing, plain: nothing, wake: nothing, dialled: [] });
  // No test may call the network, whatever becomes of the mock
  expect(tvEndpoint(ADDRESS, 'secure').host).toBe('127.0.0.1');
  doors.dialled.length = 0;
  restart();
  await ensureViewers(db, config);
  await createAccount('boss', 'admin');
  await createAccount('sam', 'user');
  cookies = { boss: await sessionCookie('boss'), sam: await sessionCookie('sam') };
  await db.insert(titles).values([
    { imdbId: film!, name: 'A film', type: 'movie' },
    { imdbId: series!, name: 'A series', type: 'series' },
  ]);
  await db.insert(imdbRatings).values({ imdbId: film!, averageRating: 8, voteCount: 1000 });
});

afterEach(async () => {
  expect(logged.join('\n')).not.toContain(TV_KEY);
  await Promise.all(running.map((tv) => tv.stop()));
  running = [];
  vi.useRealTimers();
  vi.restoreAllMocks();
  vi.unstubAllEnvs();
});

describe('pairing a TV', () => {
  it('asks on the TV, and keeps what it gave after a yes, also over a restart', async () => {
    const tv = await plugIn();
    tv.remote = 'nothing';
    expect(await state(pair())).toBe('asking');
    expect(await db.select().from(tvs)).toEqual([]);
    await tv.stop();

    restart();
    const again = await plugIn();
    await pair();
    expect(await settled()).toBe('paired');
    // The least it can ask for, and no key while there is none
    expect(again.heard[0]).toMatchObject({
      type: 'register',
      payload: { pairingType: 'PROMPT', manifest: { permissions: ['LAUNCH', 'READ_INSTALLED_APPS', 'READ_NETWORK_STATE'] } },
    });
    expect(again.heard[0]!.payload).not.toHaveProperty('client-key');
    expect(await theTv()).toMatchObject({ name: 'Living room', address: ADDRESS, wiredMac: '02:00:00:00:00:0a', wifiMac: '02:00:00:00:00:0b' });
    expect((await theTv()).certificate).toMatch(/^([0-9A-F]{2}:){31}/);

    restart();
    again.heard.length = 0;
    expect((await opened(film!)).state).toBe('title');
    expect(again.heard[0]).toMatchObject({ type: 'register', payload: { 'client-key': TV_KEY } });
  });

  it('stores nothing after a no', async () => {
    const tv = await plugIn();
    tv.remote = 'no';
    await pair();
    expect(await settled()).toBe('refused');
    expect(await db.select().from(tvs)).toEqual([]);
  });

  it('gives up when nobody answers the TV in time', async () => {
    const tv = await plugIn();
    tv.remote = 'nothing';
    vi.useFakeTimers({ toFake: ['setTimeout', 'clearTimeout', 'Date'], shouldAdvanceTime: true });
    expect(await state(pair())).toBe('asking');
    // Another one waits for this one's end
    expect((await pair()).status).toBe(409);
    await vi.advanceTimersByTimeAsync(params.tv_pair_seconds * 1000);
    vi.useRealTimers();
    expect(await settled()).toBe('unanswered');
    expect(await db.select().from(tvs)).toEqual([]);
  });

  it('works on the older port, without a certificate', async () => {
    const tv = await startTv();
    running.push(tv);
    Object.assign(doors, { plain: tv.port, wake: tv.wakePort });
    await pair();
    expect(await settled()).toBe('paired');
    expect((await theTv()).certificate).toBeNull();
    // The page says that the key goes out in the clear
    expect(tvsSchema.parse(await (await get('/api/tv')).json()).tvs[0]).toMatchObject({ encrypted: false });
    doors.dialled.length = 0;
    expect((await opened(film!)).state).toBe('title');
    expect(doors.dialled).toEqual([`wake ${ADDRESS}`, `plain ${ADDRESS}`]);
  });

  it('says the same, after the same time, of an address with nothing, with something silent and with something else', async () => {
    const limit = params.tv_reach_seconds * 2000;
    const silent = await plugIn();
    silent.silent = true;
    const replies: string[] = [];
    for (const door of [nothing, silent.port, silent.wakePort]) {
      doors.secure = door;
      const from = Date.now();
      const response = await pair();
      replies.push(`${response.status} ${await response.text()}`);
      expect(Date.now() - from).toBeGreaterThan(limit - 100);
      expect(Date.now() - from).toBeLessThan(limit + 1500);
    }
    expect(new Set(replies)).toEqual(new Set(['200 {"state":"unreached"}']));
  });

  it('is told to the session that began it alone', async () => {
    const tv = await plugIn();
    tv.remote = 'nothing';
    await pair();
    cookies.boss = await sessionCookie('boss');
    expect((await post('/pair/check')).status).toBe(409);
  });
});

describe('what may be called', () => {
  it('is no name, public address, port, or address of the server’s own', async () => {
    const tv = await plugIn();
    for (const address of ['127.0.0.1', '8.8.8.8', '169.254.169.254', '224.0.0.1', 'tv.local', 'localhost', '::1', '::ffff:192.168.1.20', '192.168.1.20:22', '0xc0a80114', '']) {
      const response = await pair('TV', address);
      expect(response.status, address).toBe(400);
    }
    expect((await post('/pair', { address: ADDRESS, name: 'TV', port: 22 })).status).toBe(400);
    expect(doors.dialled).toEqual([]);
    expect(tv.connections).toBe(0);
  });

  it('is not a member’s to choose, change or see', async () => {
    const tv = await paired();
    const { id } = await theTv();
    doors.dialled.length = 0;
    const writes: [string, object][] = [
      ['/pair', { address: ADDRESS, name: 'Mine' }],
      ['/pair/check', {}],
      ['/rename', { tv: id, name: 'Mine' }],
      ['/remove', { tv: id }],
      ['/try', { tv: id }],
      ['/saw', { tv: id, title: false }],
    ];
    for (const [path, body] of writes) expect((await post(path, body, 'sam')).status, path).toBe(403);
    expect(doors.dialled).toEqual([]);
    expect(tv.heard).toEqual([]);
    expect(await theTv()).toMatchObject({ name: 'Living room', opensTitles: null });
    // They see its name, to open something there
    expect(await (await get('/api/tv', 'sam')).json()).toEqual({ offered: true, tvs: [{ id, name: 'Living room' }] });
    expect(tvsSchema.parse(await (await get('/api/tv')).json()).tvs[0]).toMatchObject({ address: ADDRESS, opensTitles: null, encrypted: true });
  });

  it('is limited for each account', async () => {
    const tv = await paired();
    for (let count = 0; count < params.tv_opens; count += 1) expect((await open(film!, 'sam')).status).toBe(200);
    expect((await open(film!, 'sam')).status).toBe(429);
    expect(launches(tv)).toHaveLength(params.tv_opens);
    expect((await open(film!)).status).toBe(200);
  });

  it('is not asked twice at once of one TV', async () => {
    const tv = await paired();
    tv.silent = true;
    const first = open(film!);
    await vi.waitFor(() => expect(tv.heard).toHaveLength(1));
    expect((await open(film!, 'sam')).status).toBe(409);
    await tv.stop();
    doors.secure = nothing;
    await first;
  });
});

describe('opening a title', () => {
  it('sends a film and a series as Stremio’s addresses, to the app the TV names', async () => {
    const tv = await paired();
    await post('/saw', { tv: (await theTv()).id, title: true });
    expect(await opened(film!)).toEqual({ state: 'title', sure: true });
    expect(await opened(series!)).toEqual({ state: 'title', sure: true });
    const [filmLink, seriesLink] = [`stremio:///detail/movie/${film}/${film}`, `stremio:///detail/series/${series}`];
    expect(launches(tv)).toEqual([
      { id: 'com.example.stremio-on-tv', contentId: filmLink, params: { contentTarget: filmLink, type: 'movie', id: film } },
      { id: 'com.example.stremio-on-tv', contentId: seriesLink, params: { contentTarget: seriesLink, type: 'series', id: series } },
    ]);
    expect(await picked()).toEqual([]);
  });

  it('puts the title first in the row where the TV opens only the app', async () => {
    const tv = await paired();
    tv.opens = 'app';
    expect(await opened(series!)).toEqual({ state: 'app', sure: false, row: 'Picked by us' });
    expect(launches(tv).at(-1)).toEqual({ id: 'com.example.stremio-on-tv' });
    expect(await opened(film!)).toMatchObject({ state: 'app' });
    expect(await picked()).toEqual([film, series]);
  });

  it('does so too until a trial showed the title itself, since a TV does not say what the app did', async () => {
    const tv = await paired();
    expect(await opened(film!)).toEqual({ state: 'title', sure: false, row: 'Picked by us' });
    await post('/saw', { tv: (await theTv()).id, title: false });
    expect(await opened(series!)).toEqual({ state: 'app', sure: false, row: 'Picked by us' });
    expect(launches(tv).at(-1)).toEqual({ id: 'com.example.stremio-on-tv' });
    expect(await picked()).toEqual([series, film]);
  });

  it('names no row where that row is off', async () => {
    const tv = await paired();
    tv.opens = 'app';
    await db.insert(homeRows).values({ rowId: 'picked', shown: false });
    expect(await opened(film!)).toEqual({ state: 'app', sure: false });
    expect(await picked()).toEqual([]);
  });

  it('says so where Stremio is not there or does not open', async () => {
    const tv = await paired();
    tv.opens = 'nothing';
    expect(await opened(film!)).toEqual({ state: 'missing', sure: false });
    tv.apps = [];
    expect(await opened(film!)).toEqual({ state: 'missing', sure: false });
    expect(await picked()).toEqual([]);
  });

  it('wakes the TV, at its own address alone', async () => {
    const tv = await paired();
    expect(tv.packets).toEqual([]);
    await opened(film!);
    await vi.waitFor(() => expect(tv.packets.length).toBeGreaterThanOrEqual(2));
    for (const packet of tv.packets) {
      expect(packet.subarray(0, 6)).toEqual(Buffer.alloc(6, 0xff));
      expect(['02000000000a', '02000000000b']).toContain(packet.subarray(6, 12).toString('hex'));
      expect(packet).toHaveLength(102);
    }
  });

  it('waits for a TV that is waking', async () => {
    const tv = await paired();
    doors.secure = nothing;
    setTimeout(() => (doors.secure = tv.port), 1200);
    expect((await opened(film!)).state).toBe('title');
  });

  it('knows no other title, TV or body', async () => {
    await paired();
    const { id } = await theTv();
    expect((await open('tt9999999')).status).toBe(404);
    expect((await post('/open', { tv: id + 1, title: film })).status).toBe(404);
    expect((await post('/open', { tv: id, title: '../x' })).status).toBe(400);
  });
});

describe('a TV that changed', () => {
  it('that has forgotten the pairing is not asked again, and works once it is paired anew', async () => {
    const tv = await paired();
    tv.keys.clear();
    tv.remote = 'nothing';
    expect((await opened(film!)).state).toBe('unpaired');
    expect(launches(tv)).toEqual([]);
    tv.remote = 'yes';
    await pair();
    expect(await settled()).toBe('paired');
    expect((await opened(film!)).state).toBe('title');
  });

  it('that shows another certificate is sent nothing until it is paired again', async () => {
    await paired();
    const other = await plugIn(makeCertificate());
    other.keys.add(TV_KEY);
    expect((await opened(film!)).state).toBe('unpaired');
    expect(other.connections).toBe(1);
    expect(other.heard).toEqual([]);
    await pair();
    expect(await settled()).toBe('paired');
    expect((await opened(film!)).state).toBe('title');
  });

  it('that answers only without a certificate is not sent the key, nor paired again without one', async () => {
    await paired();
    const other = await startTv();
    running.push(other);
    Object.assign(doors, { secure: nothing, plain: other.port });
    expect((await opened(film!)).state).toBe('unreached');
    expect(await state(pair())).toBe('unreached');
    expect(other.connections).toBe(0);
    // Only once it was removed here
    await post('/remove', { tv: (await theTv()).id });
    await pair();
    expect(await settled()).toBe('paired');
  });

  it('whose key cannot be read, after AUTH_SECRET changed, is not called', async () => {
    await paired();
    doors.dialled.length = 0;
    vi.stubEnv('AUTH_SECRET', 'another-secret-for-tests-0123456789abcdef');
    expect((await opened(film!)).state).toBe('unpaired');
    expect(doors.dialled).toEqual([]);
  });
});

describe('a TV that is off or silent', () => {
  it.each(['off', 'silent'])('%s: gives an answer within the time limit, and the rows are served meanwhile', async (how) => {
    const tv = await paired();
    if (how === 'silent') tv.silent = true;
    else doors.secure = nothing;
    const from = Date.now();
    const opening = opened(film!);
    const catalog = await app.request(`/${token}/catalog/movie/picked.json`);
    expect(catalog.status).toBe(200);
    expect(Date.now() - from).toBeLessThan(2000);
    expect((await opening).state).toBe('unreached');
    // The app gives every request ten seconds
    expect(Date.now() - from).toBeLessThan(params.tv_open_seconds * 1000 + 1000);
    expect(await picked()).toEqual([]);
  });
});

describe('trying a TV', () => {
  it('says how far it got, in the TV’s words but without its key, and puts nothing in the row', async () => {
    const tv = await paired();
    const { id } = await theTv();
    const tried = async () => triedSchema.parse(await (await post('/try', { tv: id })).json());
    const app = 'com.example.stremio-on-tv';
    expect(await tried()).toEqual({ state: 'title', app, title: 'A film' });
    tv.opens = 'app';
    expect(await tried()).toEqual({ state: 'app', app, title: 'A film', said: 'cannot launch, asked with …' });
    tv.apps = [];
    expect(await tried()).toMatchObject({ state: 'missing' });
    expect(await picked()).toEqual([]);
  });

  it('comes after a name and before a removal', async () => {
    await paired();
    const { id } = await theTv();
    expect((await post('/rename', { tv: id, name: ' Kitchen ' })).status).toBe(204);
    expect((await theTv()).name).toBe('Kitchen');
    expect((await post('/remove', { tv: id })).status).toBe(204);
    expect(await db.select().from(tvs)).toEqual([]);
    expect((await post('/try', { tv: id })).status).toBe(404);
  });
});
