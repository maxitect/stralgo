import { describe, expect, it } from 'vitest';
import { readFacts } from './description-facts.js';

const facts = (text: string) => readFacts(text);

describe('what a description says plainly', () => {
  it('reads a film or a series, and neither where both or a plot’s own "series of" are said', () => {
    expect(facts('a series about two doctors').type).toBe('series');
    expect(facts('a quiet film about bees').type).toBe('movie');
    expect(facts('a film or a series about bees').type).toBeUndefined();
    expect(facts('a series of murders shows how a film star fell').type).toBeUndefined();
    expect(facts('his whole life is a television show').type).toBeUndefined();
    expect(facts('a show about two doctors').type).toBe('series');
    expect(facts('a poor boy wins a quiz show').type).toBeUndefined();
    expect(facts('the host of a show loses his mind').type).toBeUndefined();
    expect(facts('something short, not a series').type).toBeUndefined();
  });

  it('reads a year or a decade of release, but not when the story is set', () => {
    expect(facts('a thriller from the 90s').years).toEqual([1990, 1999]);
    expect(facts('from the 2010s').years).toEqual([2010, 2019]);
    expect(facts('an eighties comedy').years).toEqual([1980, 1989]);
    expect(facts('that one from 2004').years).toEqual([2004, 2004]);
    expect(facts('a 1990s science fiction film').years).toEqual([1990, 1999]);
    expect(facts('a comedy made in 1999').years).toEqual([1999, 1999]);
    for (const plot of ['spies set in the 1960s', 'a ship that sinks in 1912', 'a 1950s housewife', 'a machine from 2999', 'not from the 90s']) {
      expect(facts(plot).years, plot).toBeUndefined();
    }
  });

  it('narrows by a category named as a kind, the longest name first', () => {
    expect(facts('a heist film with a twist').categories).toEqual(['heist']);
    expect(facts('a funny British sitcom').categories).toEqual(['british-sitcom']);
    expect(facts('a family series').categories).toEqual(['family']);
    expect(facts('an animated western').categories.sort()).toEqual(['animation', 'western']);
    expect(facts('sci-fi with a detective').categories).toEqual(['science-fiction']);
  });

  it('leaves what a title is about to the meaning', () => {
    expect(facts('a funny British series about a family').categories).toEqual([]);
    expect(facts('a film about a heist').categories).toEqual([]);
    expect(facts('a poor family cons its way into a house').categories).toEqual([]);
    expect(facts('a man who saw the dunes').categories).toEqual([]);
  });

  it('leaves out a category said with "no" or "not"', () => {
    expect(facts('something scary, no zombies')).toMatchObject({ categories: [], excluded: ['zombies'] });
    expect(facts('a comedy that is not a romantic comedy')).toMatchObject({ categories: ['comedy'], excluded: ['romcom'] });
    expect(facts('without horror').excluded).toEqual(['horror']);
    expect(facts('no horror or comedy')).toMatchObject({ categories: [], excluded: ['horror', 'comedy'] });
  });

  it('does not ask for one title to be both of two that would do', () => {
    expect(facts('a comedy or a thriller').categories).toEqual([]);
    expect(facts('a comedy or a thriller, no horror').excluded).toEqual(['horror']);
  });

  it('refuses only what the "no" stands before', () => {
    expect(facts('a heist film, no violence, comedy')).toMatchObject({ categories: ['heist', 'comedy'], excluded: [] });
    expect(facts('a man with no name, western')).toMatchObject({ categories: ['western'], excluded: [] });
  });
});
