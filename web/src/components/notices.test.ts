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

  it('name Wikidata and Wikipedia with their licences', () => {
    for (const words of ['Wikidata</a>, under', '>CC0</a>', 'Wikipedia</a>, by its contributors, under', '>CC BY-SA 4.0</a>']) expect(html).toContain(words);
  });

  it('show the logo of TMDB', () => {
    expect(html).toMatch(/<img src="[^"]+" alt="TMDB"/);
  });
});
