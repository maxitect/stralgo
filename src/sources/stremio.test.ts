import { readFileSync } from 'node:fs';
import { deflateSync } from 'node:zlib';
import { afterEach, describe, expect, test, vi } from 'vitest';
import { z } from 'zod';
import { decodeWatched, fetchLibrary, libraryItemSchema, seriesVideoSchema } from './stremio.js';

const fixture = z
  .array(z.record(z.string(), z.unknown()))
  .parse(JSON.parse(readFileSync('fixtures/stremio/library.json', 'utf8')));
const [first] = z.tuple([libraryItemSchema.loose()], z.unknown()).parse(fixture);

describe('libraryItemSchema', () => {
  test('parses every item of the fixture', () => {
    const items = z.array(libraryItemSchema).parse(fixture);
    expect(items).toHaveLength(fixture.length);
    expect(items.some((item) => item.removed)).toBe(true);
    expect(items.some((item) => !item._id.startsWith('tt'))).toBe(true);
  });

  test.each(['', null, undefined])('reads %j as unset', (empty) => {
    const item = libraryItemSchema.parse({ ...first, state: { ...first.state, lastWatched: empty, watched: empty } });
    expect(item.state).toMatchObject({ lastWatched: null, watched: null });
  });

  test('rejects a duration given as a string', () => {
    const result = libraryItemSchema.safeParse({ ...first, state: { ...first.state, duration: '6600000' } });
    expect(result.error?.issues.map((issue) => issue.path.join('.'))).toEqual(['state.duration']);
  });
});

describe('fetchLibrary', () => {
  const authKey = 'dummy-key';
  afterEach(() => vi.unstubAllGlobals());
  const respond = (body: unknown, status = 200) => {
    const stub = vi.fn<typeof fetch>(async () => new Response(JSON.stringify(body), { status }));
    vi.stubGlobal('fetch', stub);
    return stub;
  };

  test('asks for the whole library and hands over the unparsed items', async () => {
    const stub = respond({ result: fixture });
    const onPayload = vi.fn();
    await expect(fetchLibrary(authKey, onPayload)).resolves.toHaveLength(fixture.length);
    expect(onPayload).toHaveBeenCalledWith(fixture);
    const [url, init] = stub.mock.calls[0] ?? [];
    expect(url).toBe('https://api.strem.io/api/datastoreGet');
    expect(init?.method).toBe('POST');
    expect(JSON.parse(String(init?.body))).toEqual({ authKey, collection: 'libraryItem', all: true });
  });

  test('keeps the key out of an upstream error', async () => {
    respond({ error: { message: 'no session for dummy-key', code: 1 } });
    await expect(fetchLibrary(authKey)).rejects.toThrow('no session for <authKey>');
  });

  test('fails on an HTTP error', async () => {
    respond({}, 503);
    await expect(fetchLibrary(authKey)).rejects.toThrow('HTTP 503');
  });
});

describe('decodeWatched', () => {
  const episode = (season: number, number: number) =>
    seriesVideoSchema.parse({ id: `tt9900101:${season}:${number}`, season, episode: number });
  const season = (value: number, size: number) => Array.from({ length: size }, (_, i) => episode(value, i + 1));
  const ids = (videos: ReturnType<typeof season>) => videos.map((video) => video.id);
  const encode = (...bytes: number[]) => deflateSync(Uint8Array.from(bytes)).toString('base64');
  // The bitfield from stremio-core's own tests: bytes [31, 0], the first five videos
  const fiveWatched = 'tt9900101:1:5:5:eJyTZwAAAEAAIA==';

  test('decodes the stremio-core encoding', () => {
    expect(ids(decodeWatched(fiveWatched, season(1, 9)))).toEqual(ids(season(1, 5)));
  });

  test('reads bits least significant first, across bytes, whatever the list order', () => {
    const videos = [...season(2, 6), ...season(1, 6)];
    const watched = `tt9900101:2:4:10:${encode(0b0000_0101, 0b0000_0010)}`;
    expect(ids(decodeWatched(watched, videos))).toEqual(['tt9900101:1:1', 'tt9900101:1:3', 'tt9900101:2:4']);
  });

  test('realigns on the anchor when videos are added before it', () => {
    const videos = [...season(0, 2), ...season(1, 9)];
    expect(ids(decodeWatched(fiveWatched, videos))).toEqual(ids(season(1, 5)));
  });

  test('realigns on the anchor when videos are dropped before it', () => {
    expect(ids(decodeWatched(fiveWatched, season(1, 9).slice(2)))).toEqual(ids(season(1, 5).slice(2)));
  });

  test('counts nothing in the empty bitfield a film carries', () => {
    expect(decodeWatched('undefined:1:eJwDAAAAAAE=', season(1, 9))).toEqual([]);
  });

  test('counts nothing when the anchor is gone', () => {
    expect(decodeWatched(fiveWatched, season(2, 9))).toEqual([]);
  });

  test.each(['', 'tt9900101:1:5', 'tt9900101:1:5:x:eJyTZwAAAEAAIA=='])('rejects "%s"', (watched) => {
    expect(() => decodeWatched(watched, season(1, 9))).toThrow();
  });
});
