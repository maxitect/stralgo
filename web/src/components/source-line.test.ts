import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it } from 'vitest';
import { SourceLine } from './source-line';

describe('the licence line on the About page', () => {
  const html = renderToStaticMarkup(createElement(SourceLine, { url: 'https://example.org/fork' }));

  it('names the licence', () => {
    expect(html).toContain('GNU Affero General Public License, version 3');
  });

  it('links to the source in a new tab, telling it nothing of this page', () => {
    for (const words of ['href="https://example.org/fork"', 'referrerPolicy="no-referrer"', 'rel="noreferrer"', 'target="_blank"'])
      expect(html).toContain(words);
  });
});
