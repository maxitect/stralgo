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
    // Marks stay: in some scripts they tell one word from another
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
    .trim();

const REFUSING = new Set(['no', 'not', 'without', 'nothing']);
const BETWEEN = new Set(['a', 'an', 'the', 'any', 'from', 'by', 'with', 'in', 'about', 'too', 'very']);

/**
 * How the words before place `from` take what stands there: refused ("no", "not by", or "or" after what is `refused`
 * already, given as the places where that ends), as what it is about, as one of several that would do, or plainly.
 */
export function said(words: string[], from: number, refused: ReadonlySet<number> = new Set()): 'refused' | 'about' | 'either' | 'plainly' {
  let at = from - 1;
  while (at >= 0 && BETWEEN.has(words[at]!)) at -= 1;
  if (REFUSING.has(words[at] ?? '') || (/^n?or$/.test(words[at] ?? '') && refused.has(at))) return 'refused';
  if (words.slice(at + 1, from).includes('about')) return 'about';
  return words[at] === 'or' ? 'either' : 'plainly';
}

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

const YEAR = /^(?:((?:19|20)\d)0s|(\d)0s|((?:19|20)\d\d)|(thirties|forties|fifties|sixties|seventies|eighties|nineties))$/;

/**
 * A year or a decade of release: one that something is "from" or was "made in", or that stands before what `kinds`
 * says is a kind of title. Any other says when the story happens, as does one still to come.
 */
function readYears(words: string[], kinds: ReadonlySet<number>): Facts['years'] {
  for (const [place, word] of words.entries()) {
    const found = YEAR.exec(word);
    if (!found) continue;
    const before = words.slice(0, place).join(' ');
    const released = /\b(from|(made|released|out) in)( the)?( early| mid| late)?$/.test(before);
    if (said(words, place) === 'refused' || !(released || kinds.has(place + 1))) continue;
    const [, decade, short, year, spelled] = found;
    const first = year
      ? Number(year)
      : decade
        ? Number(decade) * 10
        : spelled
          ? 1930 + 10 * DECADES.indexOf(spelled)
          : Number(short) * 10 + (Number(short) < 3 ? 2000 : 1900);
    if (first <= new Date().getFullYear()) return [first, year ? first : first + 9];
  }
  return undefined;
}

// "Show" and "series" are also what a plot does or is made of
const FILM = /\b(film|films|movie|movies)\b(?! (star|stars|crew|set|director|maker|makers|industry|studio|producer))/;
const SERIES =
  /\bseries\b(?! of\b)|\b(tv|television) shows?\b|(?<!\b(quiz|game|talent|talk|puppet|freak|magic) )\bshows?(?= (about|with|where|from|set|like|in|by|for|and|on|no|or)\b|$)/;
// "His life is a television show" says what a title is about, not what it is
const SUBJECT = /\b(is|on|in|about) (a|an|the) (\w+ )?(film|movie|series|show)s?\b/g;
const REFUSED_TYPE = /\b(no|not|without) (a |an |any )?(film|movie|series|show)s?\b/g;
const TYPE_WORD = /^(film|films|movie|movies|series|show|shows)$/;

export function readFacts(text: string): Facts {
  const fold = plain(text);
  const words = fold.split(' ');
  const kind = fold.replace(SUBJECT, ' ').replace(REFUSED_TYPE, ' ');
  const [film, series] = [FILM.test(kind), SERIES.test(kind)];
  const found: { slug: string; from: number; to: number }[] = [];
  for (const { slug, words: name } of names) {
    for (let from = 0; from + name.length <= words.length; from++) {
      const to = from + name.length;
      const free = found.every((one) => one.to <= from || one.from >= to);
      if (free && name.every((word, at) => same(words[from + at]!, word))) found.push({ slug, from, to });
    }
  }
  found.sort((a, b) => a.from - b.from);
  const categories = new Set<string>();
  const excluded = new Set<string>();
  const refused = new Set<number>();
  let either = false;
  // Where a word for a kind of title stands
  const kinds = new Set(words.flatMap((word, at) => (TYPE_WORD.test(word) ? [at] : [])));
  for (const { slug, from, to } of found) {
    const how = said(words, from, refused);
    if (how === 'refused') {
      excluded.add(slug);
      refused.add(to);
      // "About a heist" says what it is about, which the meaning finds better than a list does
    } else if (how !== 'about' && (KINDS.has(slug) || TYPE_WORD.test(words[to] ?? '') || found.some((one) => one.from === to))) {
      categories.add(slug);
      kinds.add(from);
      either ||= how === 'either';
    }
  }
  return {
    type: film === series ? undefined : film ? 'movie' : 'series',
    years: readYears(words, kinds),
    // "A comedy or a thriller" asks for no title to be both
    categories: either ? [] : [...categories],
    excluded: [...excluded],
  };
}
