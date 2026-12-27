import { describe, expect, it } from 'vitest';
import { knownByFace } from './tastes.js';

const person = (titles: number, cast: number, behind: number, topBilled: number) => ({ titles, cast, behind, topBilled });

describe('known by face', () => {
  it('is an actor, billed high or not', () => {
    expect(knownByFace(person(20, 20, 0, 15))).toBe(true);
    expect(knownByFace(person(20, 20, 0, 0))).toBe(true);
  });

  it('is no director or creator, with a part here and there', () => {
    expect(knownByFace(person(10, 0, 10, 0))).toBe(false);
    expect(knownByFace(person(30, 4, 28, 2))).toBe(false);
  });

  it('is one who does both and is often billed high', () => {
    expect(knownByFace(person(30, 20, 20, 10))).toBe(true);
    expect(knownByFace(person(30, 20, 20, 9))).toBe(false);
    expect(knownByFace(person(0, 0, 0, 0))).toBe(false);
  });
});
