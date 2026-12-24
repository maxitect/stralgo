/* global deck */
// The Tastes page (SPEC §8.3): what its cards show, and the search for a person who was not asked about.
(() => {
  const $ = (selector) => document.querySelector(selector);
  const page = deck({
    storage: 'tastes',
    subject: 'subject',
    field: 'answer',
    labels: { love: 'Love', fine: 'Fine', less: 'Less', never: 'Never', skip: 'Don’t know' },
    prepare(card) {
      const images = card.posters.map((source) => {
        const image = new Image();
        image.referrerPolicy = 'no-referrer';
        image.alt = '';
        image.onerror = () => image.remove();
        image.src = source;
        return image;
      });
      return { ...card, images };
    },
    draw(card) {
      $('#poster').classList.add('row');
      $('#poster').replaceChildren(...card.images);
      $('#name').textContent = card.name;
      const more = document.createElement('span');
      more.id = 'more';
      more.textContent = card.titles.join(', ');
      // Within the line that the page clears when a tab has no card
      $('#meta').replaceChildren(card.meta, more);
    },
    unavailable: () => false,
    about: (card) => [card.meta, card.titles.join(', ')].filter(Boolean).join(' · '),
  });

  const search = $('#search');
  $('#open-search').addEventListener('click', () => {
    search.hidden = false;
    search.querySelector('input').focus();
  });
  $('#close-search').addEventListener('click', () => (search.hidden = true));
  search.querySelector('form').addEventListener('submit', (event) => {
    event.preventDefault();
    const query = search.querySelector('input').value.trim();
    if (!query) return;
    page.fill(search, `${page.slug}/search?q=${encodeURIComponent(query)}`, {
      empty: 'No one by that name. Only the people of titles in the catalogue are listed.',
      failed: 'Can’t search now. Try again.',
      keep: () => true,
    });
  });
})();
