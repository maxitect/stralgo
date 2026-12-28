import { describe, expect, it } from 'vitest';
import { configSchema } from '../config.js';
import { buildManifest } from './manifest.js';
import { boardRows, type Favourite, householdRows, upgradeState } from './rows.js';

const alex = { slug: 'alex', name: 'Alex' };
const sam = { slug: 'sam', name: 'Sam' };
const household = (viewers: (typeof alex)[]) => configSchema.parse({ viewers, region: 'GB', curator: { enabled: true } });
const one = household([alex]);
const two = household([alex, sam]);

const favourite = (key: string, name: string, ...viewers: string[]): Favourite => ({ key, name, viewers });
const comedy = favourite('british-comedy', 'British comedies', 'alex');
const stored = (rowId: string, over: { shown?: boolean; position?: number; type?: 'movie' | 'series' } = {}) => ({
  rowId,
  shown: true,
  position: null,
  type: null,
  ...over,
});
const on = (rows: ReturnType<typeof boardRows>) => rows.filter((row) => row.on);

describe('the rows there can be', () => {
  it.each([one, two])('leave the manifest byte for byte what it was until something is changed (%#)', (config) => {
    const rows = boardRows(config, [comedy, favourite('channel-4', 'Channel 4', 'alex')], []);
    expect(JSON.stringify(buildManifest(config, on(rows)))).toBe(JSON.stringify(buildManifest(config)));
    expect(rows.slice(-2).map((row) => [row.id, row.on, row.type])).toEqual([
      ['fav-british-comedy', false, 'movie'],
      ['fav-channel-4', false, 'series'],
    ]);
  });

  it('names a favourite for who has it, and for nobody where all do, by an id with no name', () => {
    const name = (config: typeof two, ...viewers: string[]) => boardRows(config, [favourite('comedy', 'Comedy', ...viewers)], []).at(-1)!;
    expect(name(two, 'alex')).toMatchObject({ id: 'fav-comedy', name: 'Comedy for Alex' });
    expect(name(two, 'alex', 'sam')).toMatchObject({ id: 'fav-comedy', name: 'Comedy' });
    expect(name(one, 'alex')).toMatchObject({ name: 'Comedy' });
    const three = household([alex, sam, { slug: 'kim', name: 'Kim' }]);
    expect(name(three, 'kim', 'alex')).toMatchObject({ name: 'Comedy for Alex and Kim' });
  });

  it('come in the stored order, a new favourite at the end and a new main row after the one it follows', () => {
    const order = householdRows({ ...two, curator: { ...two.curator, enabled: false } }).map((row) => row.id);
    const moved = [order.at(-1)!, ...order.slice(0, -1)].map((rowId, position) => stored(rowId, { position }));
    const rows = boardRows(two, [comedy], moved).map((row) => row.id);
    expect(rows).toEqual(['because', 'for-us-movie', 'for-us-series', 'picks', ...order.slice(2, -1), 'fav-british-comedy']);
  });

  it('keep a stored type, and leave out a setting of a favourite that is one no more', () => {
    const rows = boardRows(two, [comedy], [stored('fav-british-comedy', { type: 'series' }), stored('fav-drama')]);
    expect(rows.at(-1)).toMatchObject({ id: 'fav-british-comedy', on: true, type: 'series' });
    expect(rows.map((row) => row.id)).not.toContain('fav-drama');
  });
});

describe('what Stremio has to be upgraded for', () => {
  const rows = boardRows(two, [comedy], []);
  const installed = on(rows).map(({ id, name }) => ({ rowId: id, name }));

  it('is nothing where it holds the rows that are on, or more than them', () => {
    expect(upgradeState(on(rows), installed).needed).toBe(false);
    expect(upgradeState(on(rows).slice(1), installed).needed).toBe(false);
  });

  it('is a row it lacks, an old name or another order', () => {
    const added = boardRows(two, [comedy], [stored('fav-british-comedy')]);
    expect(upgradeState(on(added), installed)).toMatchObject({ needed: true, lacks: [{ id: 'fav-british-comedy' }], reordered: false });
    expect(upgradeState(on(rows), installed.map((row) => ({ ...row, name: 'Old' }))).renamed).toHaveLength(on(rows).length);
    expect(upgradeState(on(rows).toReversed(), installed)).toMatchObject({ needed: true, reordered: true });
  });
});
