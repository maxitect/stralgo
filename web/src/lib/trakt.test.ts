import { describe, expect, it } from 'vitest';
import { traktWays } from './trakt';

const at = (address: string) => new URL(address);

describe('the ways of signing in to Trakt', () => {
  it('lead with the redirect, and keep the code beside it', () => {
    expect(traktWays(at('https://stralgo.example/outside/alex'), false)).toEqual(['redirect', 'code']);
    expect(traktWays(at('http://localhost:8080/outside/alex'), false)).toEqual(['redirect', 'code']);
  });

  it('lead with the code in the app installed on an iPhone', () => {
    expect(traktWays(at('https://stralgo.example/outside/alex'), true)).toEqual(['code', 'redirect']);
  });

  it('are the code alone over plain HTTP', () => {
    expect(traktWays(at('http://stralgo.example/outside/alex'), false)).toEqual(['code']);
  });
});
