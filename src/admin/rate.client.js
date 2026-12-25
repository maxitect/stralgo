/* global deck */
// The Rate page (SPEC §8.3): what its cards show and what is answered of each.
deck({
  storage: 'rate',
  subject: 'title',
  field: 'opinion',
  labels: {
    favourite: 'Seen: all-time favourite',
    liked: 'Seen: liked it',
    disliked: 'Seen: didn’t like it',
    interested: 'Never seen: want to watch',
    not_interested: 'Never seen: don’t want to',
    skip: 'Skipped',
  },
  prepare(card) {
    const image = new Image();
    image.referrerPolicy = 'no-referrer';
    image.alt = '';
    image.onerror = () => {
      const none = document.createElement('p');
      none.textContent = 'No poster';
      image.replaceWith(none);
    };
    image.src = card.poster;
    return { ...card, image };
  },
  draw(card) {
    document.querySelector('#poster').replaceChildren(card.image);
    document.querySelector('#name').textContent = card.name;
    const kind = card.type === 'series' ? 'Series' : 'Film';
    document.querySelector('#meta').textContent = [kind, card.year, card.genres.join(', ')].filter(Boolean).join(' · ');
  },
  unavailable: (card, answer) => card.played && (answer === 'interested' || answer === 'not_interested'),
  about: (card) => `${[card.year, card.type === 'series' ? 'Series' : 'Film'].filter(Boolean).join(' · ')}`,
});
