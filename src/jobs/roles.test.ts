import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { personSchema } from '../sources/tmdb.js';
import { params } from '../engine/params.js';
import { namedRoles, type Role, tallyRoles } from '../engine/roles.js';

const load = (name: string) => JSON.parse(readFileSync(`fixtures/roles/${name}.json`, 'utf8')) as unknown[];

// The lines expected of 40 public people, listed before their credits were read, and those credits as TMDB gave them
const expected = load('expected') as { name: string; set: 'tuning' | 'checking'; line: Role[]; harmless: Role[] }[];
const people = load('people').map((one) => personSchema.parse(one));

const lineOf = (i: number) => {
  const { combined_credits: credits, known_for_department: knownFor } = people[i]!;
  return namedRoles(tallyRoles([...credits.cast, ...credits.crew]), knownFor);
};

const movie = (id: number, votes: number, more: object = {}) => ({ id, media_type: 'movie' as const, vote_count: votes, genre_ids: [], ...more });
const many = (count: number, job: string | undefined, votes = 1000, from = 0) =>
  Array.from({ length: count }, (_, i) => movie(from + i, votes, job ? { job } : {}));

describe('the line of what a person does', () => {
  it.each(['tuning', 'checking'] as const)('is right for those of the %s half of the list', (set) => {
    const half = expected.flatMap((one, i) => (one.set === set ? [{ ...one, got: lineOf(i) }] : []));
    expect(half).toHaveLength(20);
    const first = half.filter(({ line, got }) => got[0] === line[0]);
    const clean = half.filter(({ line, harmless, got }) => got.every((role) => line.includes(role) || harmless.includes(role)));
    expect(first.length / half.length).toBeGreaterThanOrEqual(0.9 - (set === 'tuning' ? 0.05 : 0));
    expect(clean.length / half.length).toBeGreaterThanOrEqual(0.9);
  });

  it('says Ben Stiller is an actor and a director', () => {
    expect(lineOf(expected.findIndex(({ name }) => name === 'Ben Stiller'))).toEqual(['actor', 'director']);
  });

  it('counts no part as themselves, guest spot or talk show', () => {
    const credits = [
      movie(1, 9000, { character: 'Himself' }),
      movie(2, 9000, { character: 'Ray (uncredited)' }),
      movie(3, 9000, { order: params.guest_billing_order }),
      movie(4, 9000, { genre_ids: [10767] }),
      { ...movie(5, 9000, { episode_count: params.roles_series_min_episodes - 1 }), media_type: 'tv' as const },
      movie(6, 9000, { job: 'Executive Producer' }),
    ];
    expect(tallyRoles(credits)).toEqual([]);
  });

  it('counts a title once in a role, and a lesser part for less', () => {
    const credits = [movie(1, 1000, { job: 'Screenplay' }), movie(1, 1000, { job: 'Story' }), movie(2, 1000, { order: 40 })];
    expect(tallyRoles(credits)).toEqual([
      { role: 'writer', titles: 1, weight: 1000 },
      { role: 'actor', titles: 0, weight: 1000 * params.roles_lesser_part_weight },
    ]);
  });

  it('asks more of a further role, and most of a producer', () => {
    const acted = many(20, undefined);
    const line = (credits: ReturnType<typeof many>, knownFor: string | null = 'Acting') => namedRoles(tallyRoles(credits), knownFor);
    expect(line([...acted, ...many(params.roles_further_titles - 1, 'Director', 1000, 100)])).toEqual(['actor']);
    expect(line([...acted, ...many(params.roles_further_titles, 'Director', 1000, 100)])).toEqual(['actor', 'director']);
    expect(line([...acted, ...many(params.roles_further_titles, 'Producer', 1000, 100)])).toEqual(['actor']);
    expect(line([...acted, ...many(16, 'Producer', 1000, 100)])).toEqual(['actor', 'producer']);
  });

  it('lets the department settle a near tie and nothing more', () => {
    const tallies = (directed: number) => [
      { role: 'writer' as const, titles: 6, weight: 100 },
      { role: 'director' as const, titles: 6, weight: directed },
    ];
    expect(namedRoles(tallies(100 * params.roles_near_tie), 'Directing')[0]).toBe('director');
    expect(namedRoles(tallies(100 * params.roles_near_tie - 1), 'Directing')[0]).toBe('writer');
  });

  it('puts a producer first only where the department says so, or names no role the person has', () => {
    const tallies = [
      { role: 'producer' as const, titles: 34, weight: 1000 },
      { role: 'director' as const, titles: 15, weight: 100 },
    ];
    expect(namedRoles(tallies, 'Directing')).toEqual(['director', 'producer']);
    expect(namedRoles(tallies, 'Production')[0]).toBe('producer');
    expect(namedRoles(tallies, 'Writing')[0]).toBe('producer');
  });

  it('names nothing where nothing counts', () => {
    expect(namedRoles([], 'Acting')).toEqual([]);
    expect(namedRoles(tallyRoles([movie(1, 0)]), 'Acting')).toEqual([]);
  });
});
