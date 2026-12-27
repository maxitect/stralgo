import { describe, expect, it } from 'vitest';
import { buildProfile, type ProfileInputs } from '../engine/profile.js';
import { viewerTaste } from '../engine/score.js';
import type { TasteBuilder } from './full.js';
import { likeCurve } from '../engine/scales.js';
import { scales } from './scales.js';
import { answer, day, viewers } from './test-history.js';

const alex = viewers[0]!;
const today = day(200);
const at = (degrees: number) => Float32Array.of(Math.cos((degrees * Math.PI) / 180), Math.sin((degrees * Math.PI) / 180));
const pool = Array.from({ length: 101 }, (_, i) => `c${i}`);

/** Likes near 0 degrees, dislikes near 90, and candidates from 0 to 100. */
function given(likes: number, dislikes: number): Parameters<TasteBuilder>[0] {
  const rated = (titleId: string, opinion: 'liked' | 'disliked'): ProfileInputs['titles'][number] => ({
    titleId,
    snapshots: [],
    episodes: [],
    seen: [],
    opinions: [answer(alex.id, opinion)],
  });
  const titles = [
    ...Array.from({ length: likes }, (_, i) => rated(`l${i}`, 'liked')),
    ...Array.from({ length: dislikes }, (_, i) => rated(`d${i}`, 'disliked')),
  ];
  const visible = { viewers: [alex], titles };
  const angle = (id: string) => (id[0] === 'd' ? 90 : 0) + Number(id.slice(1));
  return {
    visible,
    viewer: alex,
    today,
    profile: buildProfile(alex, visible, today),
    vectors: new Map([...titles.map((title) => title.titleId), ...pool].map((id) => [id, at(angle(id))])),
  };
}

const scaled = (name: string, input: ReturnType<typeof given>) =>
  new Map([...scales.find((one) => one.name === name)!.taste!(input, pool)].map(([titleId, one]) => [titleId, one.taste]));
const engine = (input: ReturnType<typeof given>) => viewerTaste(input.profile, input.vectors, pool);

describe('the scales', () => {
  it.each(['standard', 'chance'])('%s keeps the order and the exemplars of the engine', (name) => {
    const input = given(30, 20);
    const [base, other] = [engine(input), scaled(name, input)];
    const order = (values: (titleId: string) => number) => pool.toSorted((a, b) => values(b) - values(a) || a.localeCompare(b));
    expect(order((id) => other.get(id)!)).toEqual(order((id) => base.get(id)!.taste));
    const exemplars = scales.find((one) => one.name === name)!.taste!(input, pool).get('c5')!.exemplars;
    expect(exemplars).toEqual(base.get('c5')!.exemplars);
  });

  it.each(['standard', 'chance'])('%s keeps the engine’s percentile rank beside its own taste', (name) => {
    const input = given(30, 20);
    const found = scales.find((one) => one.name === name)!.taste!(input, pool);
    for (const [titleId, one] of engine(input)) expect(found.get(titleId)!.rank).toBe(one.taste);
  });

  it('standard has the mean and the spread of a percentile rank', () => {
    const values = [...scaled('standard', given(30, 20)).values()];
    const mean = values.reduce((sum, value) => sum + value, 0) / values.length;
    expect(mean).toBeCloseTo(0.5, 10);
    expect(Math.sqrt(values.reduce((sum, value) => sum + (value - mean) ** 2, 0) / values.length)).toBeCloseTo(1 / Math.sqrt(12), 10);
  });

  it('chance is above a half by the likes and below it by the dislikes', () => {
    const values = scaled('chance', given(30, 20));
    expect(values.get('c10')).toBeGreaterThan(0.5);
    expect(values.get('c98')).toBeLessThan(0.5);
    for (const value of values.values()) expect(value > 0 && value < 1).toBe(true);
  });

  it('chance keeps the percentile rank with too few dislikes, and both do with no exemplar', () => {
    const few = given(30, 9);
    expect(scaled('chance', few)).toEqual(new Map([...engine(few)].map(([titleId, one]) => [titleId, one.taste])));
    for (const { name } of scales) expect(new Set(scaled(name, given(0, 0)).values())).toEqual(new Set([0]));
  });
});

describe('the chance of a like', () => {
  it('meets the shares of likes, the two sides counting alike', () => {
    // Two values of raw taste: 3 of 4 likes and 1 of 4 dislikes at the higher, so 3 to 1 once the sides count alike
    const side = (count: number, high: number) => Array.from({ length: count }, (_, i) => (i < count * high ? 1 : 0));
    const curve = likeCurve(side(40_000, 0.75), side(4_000, 0.25))!;
    expect(curve(1)).toBeCloseTo(0.75, 2);
    expect(curve(0)).toBeCloseTo(0.25, 2);
  });

  it('is finite for a clean split, and absent where taste points the wrong way', () => {
    const [low, high] = [0, 1].map((from) => Array.from({ length: 20 }, (_, i) => from + i / 100));
    const curve = likeCurve(high!, low!)!;
    expect(curve(1.1)).toBeLessThan(1);
    expect(curve(1.1)).toBeGreaterThan(0.9);
    expect(likeCurve(low!, high!)).toBeUndefined();
  });
});
