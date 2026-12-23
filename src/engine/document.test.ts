import { describe, expect, it } from 'vitest';
import { buildDocument, type DocumentTitle } from './document.js';

// Invented titles
const film: DocumentTitle = {
  type: 'movie',
  name: 'The Glass Lighthouse',
  year: 2019,
  genres: ['Drama', 'Mystery'],
  keywords: ['lighthouse keeper', 'small town'],
  tagline: 'Some lights lead nowhere.',
  overview: 'A keeper finds letters\nin the lamp room.',
  cast: ['Ada Quill', 'Bram Hollis'],
  directors: ['Cleo Marsh'],
  creators: [],
  countries: ['GB', 'IE'],
  networks: [],
};

const series: DocumentTitle = {
  type: 'series',
  name: 'Harbour Nine',
  year: 2021,
  genres: ['Crime'],
  keywords: ['detective'],
  tagline: 'Nobody leaves the docks.',
  overview: 'A port inspector counts one crate too many.',
  cast: ['Dev Ansel'],
  directors: [],
  creators: ['Ines Torr', 'Jo Vale'],
  countries: ['NO'],
  networks: ['Northline'],
};

describe('buildDocument', () => {
  it('renders a film', () => {
    expect(buildDocument(film).split('\n')).toEqual([
      'The Glass Lighthouse (2019) · movie',
      'Genres: Drama, Mystery',
      'Keywords: lighthouse keeper, small town',
      'Overview: Some lights lead nowhere. A keeper finds letters in the lamp room.',
      'Cast: Ada Quill, Bram Hollis · Directed by: Cleo Marsh',
      'Country: GB, IE',
    ]);
  });

  it('renders a series', () => {
    expect(buildDocument(series).split('\n')).toEqual([
      'Harbour Nine (2021) · series',
      'Genres: Crime',
      'Keywords: detective',
      'Overview: Nobody leaves the docks. A port inspector counts one crate too many.',
      'Cast: Dev Ansel · Created by: Ines Torr, Jo Vale',
      'Country: NO · Network: Northline',
    ]);
  });

  it('drops the labels of missing fields', () => {
    const bare = { ...series, keywords: [], cast: [], tagline: null, networks: [], year: null };
    expect(buildDocument(bare).split('\n')).toEqual([
      'Harbour Nine · series',
      'Genres: Crime',
      'Overview: A port inspector counts one crate too many.',
      'Created by: Ines Torr, Jo Vale',
      'Country: NO',
    ]);
  });

  it('leaves out empty lines altogether', () => {
    const empty = {
      ...film,
      genres: [],
      keywords: [],
      tagline: '',
      overview: null,
      cast: [],
      directors: [],
      countries: [],
    };
    expect(buildDocument(empty)).toBe('The Glass Lighthouse (2019) · movie');
  });

  it('does not depend on the order of the lists, except the billed cast', () => {
    const jumbled = {
      ...series,
      genres: ['Mystery', 'Crime'],
      keywords: ['port', 'detective'],
      cast: ['Rae Ansel', 'Dev Ansel'],
      creators: ['Jo Vale', 'Ines Torr'],
      countries: ['SE', 'NO'],
      networks: ['Southline', 'Northline'],
    };
    expect(buildDocument(jumbled).split('\n')).toEqual([
      'Harbour Nine (2021) · series',
      'Genres: Crime, Mystery',
      'Keywords: detective, port',
      'Overview: Nobody leaves the docks. A port inspector counts one crate too many.',
      'Cast: Rae Ansel, Dev Ansel · Created by: Ines Torr, Jo Vale',
      'Country: NO, SE · Network: Northline, Southline',
    ]);
    expect(buildDocument({ ...film, directors: ['Cleo Marsh', 'Abe Finn'] })).toContain('Directed by: Abe Finn, Cleo Marsh');
  });

  it('collapses whitespace in names and leaves out blank ones', () => {
    const spaced = { ...film, name: ' The Glass\nLighthouse ', keywords: ['small  town', ' '] };
    expect(buildDocument(spaced).split('\n').slice(0, 3)).toEqual([
      'The Glass Lighthouse (2019) · movie',
      'Genres: Drama, Mystery',
      'Keywords: small town',
    ]);
  });
});
