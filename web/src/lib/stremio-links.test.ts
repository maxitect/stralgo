import { describe, expect, it } from 'vitest';
import { appLink, installLink, webLink } from './stremio-links';

describe('the addresses of a title in Stremio', () => {
  it('names a film’s one video, and a series alone', () => {
    expect(appLink('movie', 'tt9900001')).toBe('stremio:///detail/movie/tt9900001/tt9900001');
    expect(appLink('series', 'tt9900002')).toBe('stremio:///detail/series/tt9900002');
    expect(webLink('movie', 'tt9900001')).toBe('https://web.stremio.com/#/detail/movie/tt9900001/tt9900001');
    expect(webLink('series', 'tt9900002')).toBe('https://web.stremio.com/#/detail/series/tt9900002');
  });
});

describe('the link that installs an addon', () => {
  const path = `/${'a'.repeat(64)}/manifest.json`;

  it.each(['addon.example', 'addon.example:8443', '192.0.2.7'])('keeps the host, port and path of https://%s', (host) => {
    expect(installLink(`https://${host}${path}`)).toBe(`stremio://${host}${path}`);
  });

  it.each(['http://localhost:8080', 'http://192.0.2.7:8080', 'http://addon.example'])('is none for %s, which the app would call over HTTPS', (origin) => {
    expect(installLink(`${origin}${path}`)).toBeUndefined();
  });
});
