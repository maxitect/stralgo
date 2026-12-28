import { describe, expect, it } from 'vitest';
import { appLink, webLink } from './stremio-links';

describe('the addresses of a title in Stremio', () => {
  it('names a film’s one video, and a series alone', () => {
    expect(appLink('movie', 'tt9900001')).toBe('stremio:///detail/movie/tt9900001/tt9900001');
    expect(appLink('series', 'tt9900002')).toBe('stremio:///detail/series/tt9900002');
    expect(webLink('movie', 'tt9900001')).toBe('https://web.stremio.com/#/detail/movie/tt9900001/tt9900001');
    expect(webLink('series', 'tt9900002')).toBe('https://web.stremio.com/#/detail/series/tt9900002');
  });
});
