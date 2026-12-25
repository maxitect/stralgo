// SPEC §8.3: how a code-listed set of titles is found. TMDB's genres and collections and its keywords' ids are its own,
// whose names follow the language. Keywords and overviews are English. IMDb names its genres.

export type Marks = {
  /** Any one of these makes a title a member. */
  genres?: readonly number[];
  imdb?: readonly string[];
  keywords?: readonly string[];
  keywordIds?: readonly number[];
  collections?: readonly number[];
  /** Sets of genres that make a member only when a title has all of one, and no TMDB genre of its `without`. */
  together?: readonly { genres: readonly number[]; imdb: readonly string[]; without?: readonly number[] }[];
  /**
   * Keywords and IMDb genres that say something occurs, not that the title is about it. Each counts once, and so does
   * a name or overview that matches `about`: `concept_min_evidence` of them make a member.
   */
  loose?: readonly string[];
  looseImdb?: readonly string[];
  /** IMDb genres that count as one more loose mark, but only beside a loose keyword. */
  besideImdb?: readonly string[];
  about?: RegExp;
  /** Takes `concept_min_evidence_strict` loose marks instead. */
  strict?: boolean;
  /** A member has one of these TMDB or IMDb genres. */
  within?: { genres?: readonly number[]; imdb?: readonly string[] };
  /** A title with one of these keywords or genres is no member. */
  without?: { genres?: readonly number[]; keywords?: readonly string[] };
};

export const listedSet = (slug: string, name: string, marks: Marks) => ({
  slug,
  name,
  genres: [],
  imdb: [],
  keywords: [],
  keywordIds: [],
  collections: [],
  loose: [],
  looseImdb: [],
  besideImdb: [],
  together: [],
  ...marks,
});

export type Listed = ReturnType<typeof listedSet>;
