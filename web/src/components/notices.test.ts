import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { Notices } from './notices';

describe('the notices on the About page', () => {
  const html = renderToStaticMarkup(createElement(Notices));

  it('are in the words that TMDB and IMDb give', () => {
    expect(html).toContain(
      'This product uses TMDB and the TMDB APIs but is not endorsed, certified, or otherwise approved by TMDB.',
    );
    expect(html).toContain('Information courtesy of IMDb (https://www.imdb.com). Used with permission.');
  });

  it('show the logo of TMDB', () => {
    expect(html).toMatch(/<img src="[^"]+" alt="TMDB"/);
  });
});
