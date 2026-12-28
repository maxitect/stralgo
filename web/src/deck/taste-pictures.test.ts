import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { preloadTastes, TastePictures } from './taste-pictures';

const posters = ['/a.jpg', '/b.jpg', '/c.jpg'];
const card = (photo?: string) => ({ name: 'Robin Invented', titles: ['A', 'B', 'C'], posters, photo });
const shown = (of: ReturnType<typeof card>) =>
  [...renderToStaticMarkup(createElement(TastePictures, { card: of })).matchAll(/<img[^>]* src="([^"]+)"/g)].map(([, src]) => src);

/** Every picture asked for, and whether it then fails. */
function images(fails: (source: string) => boolean) {
  const asked: string[] = [];
  vi.stubGlobal(
    'Image',
    class {
      onload?: () => void;
      onerror?: () => void;
      set src(source: string) {
        asked.push(source);
        queueMicrotask(() => (fails(source) ? this.onerror!() : this.onload!()));
      }
    },
  );
  return asked;
}
afterEach(() => vi.unstubAllGlobals());

describe('the pictures of a taste card', () => {
  it('are the posters of a person with no photo', () => {
    expect(shown(card())).toEqual(posters);
  });

  it('are the photo alone, with the name as its text', () => {
    expect(shown(card('/robin.jpg'))).toEqual(['/robin.jpg']);
    expect(renderToStaticMarkup(createElement(TastePictures, { card: card('/robin.jpg') }))).toContain('alt="Robin Invented"');
  });

  it('are the posters where the photo does not load', async () => {
    const asked = images((source) => source === '/broken.jpg');
    const broken = card('/broken.jpg');
    preloadTastes(broken);
    await vi.waitFor(() => expect([...asked].sort()).toEqual([...posters, '/broken.jpg'].sort()));
    expect(asked[0]).toBe('/broken.jpg');
    expect(shown(broken)).toEqual(posters);
  });
});
