/* global document, location, window, URLSearchParams */
// Shared by the mock-ups: synthetic titles, drawn posters, and the theme switch (?theme=light|dark)
(() => {
  const theme = new URLSearchParams(location.search).get('theme');
  if (theme) document.documentElement.dataset.theme = theme;

  const titles = {
    aquarium: { name: 'Night Shift at the Aquarium', kind: 'Series', year: 2023, genres: 'Mystery, comedy', sky: '#0d3b52', land: '#1f7a8c', sun: '#f2c14e', motif: 'waves' },
    ledger: { name: 'The Lighthouse Ledger', kind: 'Film', year: 2019, genres: 'Drama', sky: '#e8d8c3', land: '#2f4858', sun: '#c8553d', motif: 'beam' },
    comets: { name: 'Paper Comets', kind: 'Film', year: 2021, genres: 'Animation, family', sky: '#2b2a5e', land: '#e86a92', sun: '#ffe08a', motif: 'comets' },
    orchard: { name: 'The Quiet Orchard', kind: 'Film', year: 2016, genres: 'Romance, drama', sky: '#f3e3a5', land: '#3d6b45', sun: '#d1495b', motif: 'trees' },
    harbour: { name: 'Harbour Nine', kind: 'Series', year: 2022, genres: 'Crime, thriller', sky: '#26232f', land: '#8c2f39', sun: '#e9e4d0', motif: 'towers' },
    salt: { name: 'Salt Road Summer', kind: 'Film', year: 2024, genres: 'Adventure', sky: '#f4a259', land: '#5b3758', sun: '#fdf0d5', motif: 'road' },
  };

  const motifs = {
    waves: (t) => [0, 1, 2, 3].map((i) => `<path d="M-10 ${170 + i * 30} q 30 -22 60 0 t 60 0 t 60 0 t 60 0 V300 H-10Z" fill="${t.land}" opacity="${0.4 + i * 0.2}"/>`).join('') + `<circle cx="140" cy="80" r="30" fill="${t.sun}"/><path d="M45 110 q 22 -18 46 0 q -24 18 -46 0 l -16 12 v -24 Z" fill="${t.sun}"/>`,
    beam: (t) => `<path d="M112 92 L-20 30 V140Z" fill="${t.sun}" opacity=".55"/><path d="M104 96 h26 l10 130 h-46Z" fill="${t.land}"/><rect x="106" y="76" width="22" height="22" fill="${t.sun}"/><path d="M0 222 q 100 -30 200 6 V300 H0Z" fill="${t.land}"/>`,
    comets: (t) => [[60, 70], [140, 120], [80, 175]].map(([x, y]) => `<path d="M${x} ${y} l 70 -55" stroke="${t.land}" stroke-width="10" stroke-linecap="round"/><circle cx="${x}" cy="${y}" r="13" fill="${t.sun}"/>`).join('') + `<path d="M0 250 l 60 -30 50 24 90 -40 V300 H0Z" fill="${t.land}"/>`,
    trees: (t) => `<circle cx="150" cy="66" r="24" fill="${t.sun}"/>` + [[40, 170, 38], [105, 150, 48], [170, 180, 34]].map(([x, y, r]) => `<rect x="${x - 4}" y="${y}" width="8" height="70" fill="${t.land}"/><circle cx="${x}" cy="${y}" r="${r}" fill="${t.land}"/><circle cx="${x + 10}" cy="${y - 8}" r="5" fill="${t.sun}"/>`).join('') + `<rect y="232" width="200" height="68" fill="${t.land}"/>`,
    towers: (t) => `<circle cx="100" cy="100" r="54" fill="${t.sun}"/>` + [[10, 130], [48, 90], [92, 150], [128, 110], [166, 140]].map(([x, y]) => `<rect x="${x}" y="${y}" width="30" height="180" fill="${t.land}"/><rect x="${x + 8}" y="${y + 14}" width="6" height="9" fill="${t.sun}"/>`).join(''),
    road: (t) => `<circle cx="100" cy="132" r="58" fill="${t.sun}"/><rect y="150" width="200" height="150" fill="${t.land}"/><path d="M92 150 h16 l 62 150 h-140Z" fill="${t.sun}" opacity=".85"/><path d="M99 170 v14 m0 22 v24 m0 30 v34" stroke="${t.land}" stroke-width="5"/>`,
  };

  const poster = (id) => {
    const t = titles[id];
    return `<svg class="poster" viewBox="0 0 200 300" preserveAspectRatio="xMidYMid slice" role="img" aria-label="Poster of ${t.name}"><rect width="200" height="300" fill="${t.sky}"/>${motifs[t.motif](t)}</svg>`;
  };

  window.mock = { titles, poster };
})();
