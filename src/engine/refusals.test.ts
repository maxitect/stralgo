import { describe, expect, it } from 'vitest';
import { tellsStory } from './keywords.js';
import { offerFor, refusedGroups, type RefusalInputs } from './refusals.js';

type Opinion = RefusalInputs['answers'][number]['opinion'];

const at = (day: number) => new Date(Date.UTC(2026, 0, day));
const ids = (from: string, count: number) => Array.from({ length: count }, (_, i) => `${from}${i}`);
const say = (titleIds: string[], opinion: Opinion, day = 1) => titleIds.map((titleId) => ({ titleId, opinion, updatedAt: at(day) }));
// A viewer who takes most of what they are asked about elsewhere
const elsewhere = [...say(ids('yes', 80), 'interested'), ...say(ids('no', 20), 'not_interested')];

function find(given: Partial<RefusalInputs> & Pick<RefusalInputs, 'answers' | 'groups'>) {
  const askable = new Set([...given.groups.values()].flatMap((titleIds) => [...titleIds]));
  return refusedGroups({ said: [], never: new Set(), offers: [], askable, franchises: new Map(), ...given });
}
const one = (titleIds: string[]) => new Map([['bollywood', new Set(titleIds)]]);
const keys = (given: Parameters<typeof find>[0]) => find(given).map(({ key }) => key);

describe('what a viewer keeps turning down', () => {
  const group = ids('b', 30);

  it('is found at 14 of 14, with the counts to tell and the titles a never keeps out', () => {
    const answers = [...elsewhere, ...say(group.slice(0, 10), 'not_interested'), ...say(group.slice(10, 14), 'disliked')];
    expect(find({ answers, groups: one(group) })).toEqual([{ key: 'bollywood', refused: 14, asked: 14, titleIds: group }]);
  });

  it('is not found at 7 of 7', () => {
    expect(keys({ answers: [...elsewhere, ...say(group.slice(0, 7), 'not_interested')], groups: one(group) })).toEqual([]);
    expect(keys({ answers: [...elsewhere, ...say(group.slice(0, 8), 'not_interested')], groups: one(group) })).toEqual(['bollywood']);
  });

  it.each(['loved', 'favourite'] as const)('is not found where one title is %s', (opinion) => {
    const rest = [...say(group.slice(0, 14), 'not_interested'), ...say(['b14'], 'fine')];
    expect(keys({ answers: [...elsewhere, ...rest, ...say(['b15'], opinion)], groups: one(group) })).toEqual([]);
    const many = say(ids('b', 28), 'not_interested');
    expect(keys({ answers: [...elsewhere, ...many, ...say(['b28'], opinion)], groups: one(group) })).toEqual([]);
    expect(keys({ answers: [...elsewhere, ...many, ...say(['b28'], 'liked')], groups: one(group) })).toEqual(['bollywood']);
  });

  it('is not found at 9 of 10 for who turns down 9 of 10 everywhere, and is for who does not', () => {
    const inside = [...say(group.slice(0, 9), 'not_interested'), ...say(['b9'], 'interested')];
    const refuser = [...say(ids('no', 90), 'not_interested'), ...say(ids('yes', 10), 'interested')];
    expect(keys({ answers: [...refuser, ...inside], groups: one(group) })).toEqual([]);
    expect(keys({ answers: [...elsewhere, ...inside], groups: one(group) })).toEqual(['bollywood']);
  });

  it('is not found with nothing to compare it with', () => {
    expect(keys({ answers: say(group, 'not_interested'), groups: one(group) })).toEqual([]);
  });

  it('counts no skip, and a franchise once, against only where all of it is', () => {
    const seven = say(group.slice(0, 7), 'not_interested');
    expect(keys({ answers: [...elsewhere, ...seven, ...say(group.slice(7), 'skip')], groups: one(group) })).toEqual([]);
    const answers = [...elsewhere, ...say(group.slice(0, 10), 'not_interested')];
    const franchises = new Map(['b0', 'b1', 'b2', 'b3'].map((id) => [id, 5]));
    expect(keys({ answers, groups: one(group) })).toEqual(['bollywood']);
    expect(keys({ answers, groups: one(group), franchises })).toEqual([]);
    const nine = [...elsewhere, ...say(group.slice(0, 11), 'not_interested')];
    expect(keys({ answers: nine, groups: one(group), franchises })).toEqual(['bollywood']);
    const mixed = nine.map((answer) => (answer.titleId === 'b0' ? { ...answer, opinion: 'fine' as const } : answer));
    expect(keys({ answers: mixed, groups: one(group), franchises })).toEqual([]);
  });

  it('is offered as the most telling group', () => {
    const answers = [...elsewhere, ...say(group.slice(0, 14), 'not_interested')];
    const groups = new Map([
      ['romance', new Set([...group.slice(0, 14), ...ids('r', 400)])],
      ['drama', new Set([...group.slice(0, 14), ...ids('d', 900)])],
      ['bollywood', new Set(group)],
      // A few of them alone: it explains less
      ['keyword-1', new Set(group.slice(0, 8))],
    ]);
    expect(keys({ answers, groups })[0]).toBe('bollywood');
    expect(keys({ answers, groups })).toHaveLength(4);
  });

  describe('once the viewer has spoken', () => {
    const answers = [...elsewhere, ...say(group.slice(0, 14), 'not_interested')];
    const groups = new Map([
      ['bollywood', new Set(group)],
      ['indian-languages', new Set([...group, ...ids('i', 30)])],
      ['keyword-1', new Set(group)],
    ]);
    const said = (concept: string, answer: RefusalInputs['said'][number]['answer']) => [{ concept, answer }];

    it('leaves out what they answered, though not what they skipped', () => {
      for (const answer of ['never', 'less', 'fine', 'love', 'favourite'] as const) {
        expect(keys({ answers, groups, said: said('bollywood', answer) })).not.toContain('bollywood');
      }
      expect(keys({ answers, groups, said: said('bollywood', 'skip') })).toContain('bollywood');
    });

    it('leaves out the narrower of a wider one held back, and what a narrower answer took out of a wider one', () => {
      expect(keys({ answers, groups, said: said('indian-languages', 'less') })).toEqual(['keyword-1']);
      expect(keys({ answers, groups, said: said('indian-languages', 'fine') })).toContain('bollywood');
      expect(keys({ answers, groups, said: said('bollywood', 'love') })).toEqual(['keyword-1']);
    });

    it('takes no title for a reason that a never keeps out already', () => {
      expect(keys({ answers, groups, said: said('bollywood', 'never'), never: new Set(group) })).toEqual([]);
    });
  });

  describe('is told without nagging', () => {
    const answers = [...elsewhere, ...say(group.slice(0, 14), 'not_interested', 5)];
    const groups = new Map([
      ['bollywood', new Set(group)],
      ['keyword-1', new Set(group)],
      ['western', new Set(ids('w', 20))],
    ]);
    const offer = { offeredOn: '2026-01-06', concept: 'bollywood', rateAt: at(6), tastesAt: null, keptAt: null };

    it('once a day, on each page once, and the same on both', () => {
      const two = find({ answers: [...answers, ...say(ids('w', 9), 'not_interested')], groups });
      expect(two.length).toBeGreaterThan(1);
      expect(offerFor('rate', '2026-01-06', [], two)).toBe(two[0]);
      expect(offerFor('rate', '2026-01-06', [offer], two)).toBeUndefined();
      expect(offerFor('tastes', '2026-01-06', [{ ...offer, concept: 'western' }], two)?.key).toBe('western');
      expect(offerFor('tastes', '2026-01-06', [{ ...offer, tastesAt: at(6) }], two)).toBeUndefined();
      expect(offerFor('tastes', '2026-01-06', [{ ...offer, keptAt: at(6) }], two)).toBeUndefined();
      // Answered elsewhere since, so it fits no more, and no other takes its place that day
      expect(offerFor('tastes', '2026-01-06', [{ ...offer, concept: 'horror' }], two)).toBeUndefined();
      expect(offerFor('rate', '2026-01-07', [offer], two)).toBe(two[0]);
    });

    it('not again after "keep asking", nor by another name, until enough new answers fit', () => {
      const offers = [{ ...offer, keptAt: at(6) }];
      expect(keys({ answers, groups, offers })).toEqual([]);
      const seven = [...answers, ...say(group.slice(14, 21), 'not_interested', 8)];
      expect(keys({ answers: seven, groups, offers })).toEqual([]);
      const eight = [...answers, ...say(group.slice(14, 22), 'not_interested', 8)];
      expect(keys({ answers: eight, groups, offers })).toContain('bollywood');
      const liked = [...answers, ...say(group.slice(14, 22), 'liked', 8)];
      expect(keys({ answers: liked, groups, offers })).toEqual([]);
    });
  });
});

describe('the keywords that can be offered', () => {
  it('tell of the story, and are not what a category goes by', () => {
    for (const name of ['small town', 'time loop paradox', 'amnesia', 'island', '1980s']) expect(tellsStory(name)).toBe(true);
    for (const name of ['aftercreditsstinger', 'duringcreditsstinger', 'based on novel or book', 'sequel', 'woman director', 'short film']) {
      expect(tellsStory(name)).toBe(false);
    }
    for (const name of ['amused', 'heart warming', 'zombie', 'superhero']) expect(tellsStory(name)).toBe(false);
  });
});
