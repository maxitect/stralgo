// SPEC §8.3: what a description says plainly, and so narrows a search by it. The meaning orders what is left
import { listed } from '../engine/concepts.js';
import { placed } from '../engine/placed.js';
import { universes } from '../engine/universes.js';

export type Facts = {
  type?: 'movie' | 'series';
  /** First and last year of release. */
  years?: [number, number];
  categories: string[];
  excluded: string[];
};

/** Lower case, no accents or apostrophes, runs of anything else as one space. */
export const plain = (text: string) =>
  text
    .normalize('NFD')
    .toLowerCase()
    .replace(/[\u0300-\u036f'’`]/g, '')
    .replace(/[^\p{L}\p{N}]+/gu, ' ')
    .trim();

// A universe's name is a title's name, which is for the ordinary search
const franchises = new Set(universes.map(({ slug }) => slug));
const ALIASES = { animated: 'animation', 'sci fi': 'science-fiction', 'romantic comedy': 'romcom' };
const names = [
  ...[...listed, ...placed].filter(({ slug }) => !franchises.has(slug)).map(({ slug, name }) => ({ slug, words: plain(name).split(' ') })),
  ...Object.entries(ALIASES).map(([name, slug]) => ({ slug, words: name.split(' ') })),
  // The longest first, so that "British sitcom" is not read as "sitcom"
].sort((a, b) => b.words.length - a.words.length);

// Names that say what kind of thing is meant wherever they stand. Another, such as "family" or "war", is as often what
// it is about, and narrows only before "film", "series" or another category
const KINDS = new Set(
  ('comedy drama thriller horror western documentary sitcom musicals mockumentary whodunnit anime romcom dark-comedy ' +
    'satire science-fiction animation british-comedy british-sitcom british-crime').split(' '),
);

const same = (typed: string, word: string) => {
  const forms = (one: string) => [one, `${one}s`, one.replace(/y$/, 'ies')];
  return forms(typed).includes(word) || forms(word).includes(typed);
};

const DECADES = ['thirties', 'forties', 'fifties', 'sixties', 'seventies', 'eighties', 'nineties'];

/** A year or a decade of release. "Set in" one says when the story happens. */
function readYears(text: string): Facts['years'] {
  const found = /(?<!set in )(?<!set in the )\b(?:((?:19|20)\d)0s|(\d)0s|((?:19|20)\d\d)|(thirties|forties|fifties|sixties|seventies|eighties|nineties))\b/.exec(text);
  if (!found) return undefined;
  const [, decade, short, year, spelled] = found;
  if (year) return [Number(year), Number(year)];
  const first = decade
    ? Number(decade) * 10
    : spelled
      ? 1930 + 10 * DECADES.indexOf(spelled)
      : Number(short) * 10 + (Number(short) < 3 ? 2000 : 1900);
  return [first, first + 9];
}

// "Show" and "series" are also what a plot does or is made of
const FILM = /\b(film|films|movie|movies)\b(?! (star|stars|crew|set|director|maker|makers|industry|studio|producer))/;
const SERIES = /\bseries\b(?! of\b)|\b(tv|television) shows?\b|\bshows?\b(?! (how|that|what|the|a|an|his|her|their|off|up|business|biz)\b)/;
// "His life is a television show" says what a title is about, not what it is
const SUBJECT = /\b(is|on|in|about) (a|an|the) (\w+ )?(film|movie|series|show)s?\b/g;
const TYPE_WORD = /^(film|films|movie|movies|series|show|shows)$/;

export function readFacts(text: string): Facts {
  const fold = plain(text);
  const words = fold.split(' ');
  const kind = fold.replace(SUBJECT, ' ');
  const [film, series] = [FILM.test(kind), SERIES.test(kind)];
  const found: { slug: string; from: number; to: number }[] = [];
  for (const { slug, words: name } of names) {
    for (let from = 0; from + name.length <= words.length; from++) {
      const to = from + name.length;
      const free = found.every((one) => one.to <= from || one.from >= to);
      if (free && name.every((word, at) => same(words[from + at]!, word))) found.push({ slug, from, to });
    }
  }
  const categories = new Set<string>();
  const excluded = new Set<string>();
  for (const { slug, from, to } of found) {
    const before = words.slice(Math.max(0, from - 2), from);
    if (before.some((word) => ['no', 'not', 'without', 'nothing'].includes(word))) excluded.add(slug);
    // "About a heist" says what it is about, which the meaning finds better than a list does
    else if (before.at(-1) === 'about' || (before[0] === 'about' && /^(a|an|the)$/.test(before[1] ?? ''))) continue;
    else if (KINDS.has(slug) || TYPE_WORD.test(words[to] ?? '') || found.some((one) => one.from === to)) categories.add(slug);
  }
  return {
    type: film === series ? undefined : film ? 'movie' : 'series',
    years: readYears(fold),
    categories: [...categories],
    excluded: [...excluded],
  };
}
