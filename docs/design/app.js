/* global document, location, window, URLSearchParams, matchMedia, mock */
// The mock-ups' shell: theme, header, tab bar, the loading, empty, error and offline states.
// Address options: theme=light|dark, state=loading|empty|error|offline, role=viewer, viewers=1|2|3, for=kim, safe=34
(() => {
  const params = new URLSearchParams(location.search);
  const theme = params.get('theme') ?? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  document.documentElement.classList.toggle('dark', theme === 'dark');
  const safe = Number(params.get('safe'));
  if (safe) document.documentElement.style.setProperty('--safe', `${safe}px`);

  const kept = ['theme', 'role', 'viewers', 'for', 'safe'];
  const keep = (href) => {
    const [path, query] = href.split('?');
    const next = new URLSearchParams(query);
    for (const key of kept) if (params.has(key) && !next.has(key)) next.set(key, params.get(key));
    return next.size ? `${path}?${next}` : path;
  };

  // The admin answering for a viewer with no account: that viewer's name and colour on every page, until "Back to yours"
  const other = params.get('for') === 'kim' ? 'Kim' : undefined;

  const icon = (d) => `<svg viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`;
  const tabs = [
    ['home.html', 'Home', 'M4 11 12 4l8 7v9h-5v-6H9v6H4z'],
    ['rate.html', 'Rate', 'm12 4 2.4 5 5.4.6-4 3.7 1.1 5.4L12 16l-4.9 2.7 1.1-5.4-4-3.7 5.4-.6z'],
    ['tastes.html', 'Tastes', 'M12 20s-8-5-8-11a4.5 4.5 0 0 1 8-2.8A4.5 4.5 0 0 1 20 9c0 6-8 11-8 11z'],
    ['more.html', 'More', 'M5 12h.01M12 12h.01M19 12h.01'],
  ];

  const states = {
    loading: () => '<h1 class="sr">Loading</h1><div class="skeleton" style="height:2rem;width:60%"></div><div class="skeleton" style="height:16rem"></div><div class="skeleton" style="height:3.25rem"></div><div class="skeleton" style="height:3.25rem"></div>',
    empty: (main) => `<div class="panel"><h1>${main.dataset.empty ?? 'Nothing here yet.'}</h1><p class="muted">${main.dataset.emptyWhy ?? 'This page fills up as the household watches and answers.'}</p><a class="btn" href="${keep('home.html')}">Back to Home</a></div>`,
    error: () => '<div class="alert bad" role="alert"><div><h1><b>This page did not load.</b></h1><p>The server did not answer. Your saved answers are safe. Check that it is running, then try again.</p></div></div><button class="btn primary" data-reload>Try again</button>',
    offline: () => '<div class="alert" role="status"><span><b>You are offline.</b> 2 answers are kept on this phone and are sent, in order, when you are back.</span></div>',
  };

  window.app = {
    params,
    theme,
    keep,
    me: other ?? 'Alex',
    viewers: ['Alex', 'Sam', 'Kim'].slice(0, other ? 3 : Number(params.get('viewers') ?? 2)),
    admin: params.get('role') !== 'viewer' && !other,
    /** Wraps the page's <main> in the header and, for signed-in pages, the tab bar. */
    shell({ tab, signedIn = true } = {}) {
      const main = document.querySelector('main');
      const shell = document.createElement('div');
      shell.className = main.classList.contains('rate') ? 'shell rate-shell' : 'shell';
      if (!signedIn) shell.style.paddingBottom = '1rem';
      main.before(shell);
      if (other) shell.style.setProperty('--viewer', 'var(--viewer-3)');
      const { me } = window.app;
      shell.innerHTML = `<header class="top"><span class="brand">Stralgo</span>${signedIn ? `<span class="me">${me} <span class="avatar" aria-hidden="true">${me[0]}</span></span>` : ''}</header>`;
      shell.append(main);
      if (signedIn) {
        shell.insertAdjacentHTML('beforeend', `<nav class="tabs" aria-label="Main">${tabs
          .map(([href, name, d]) => `<a href="${href}"${name === tab ? ' aria-current="page"' : ''}>${icon(d)}${name}</a>`)
          .join('')}</nav>`);
      }
      for (const art of document.querySelectorAll('[data-poster]')) art.innerHTML = mock.poster(art.dataset.poster);
      const state = states[params.get('state')];
      const offline = params.get('state') === 'offline';
      if (state && !offline) {
        if (params.get('state') === 'empty' && main.classList.contains('home')) {
          main.querySelector('.question').innerHTML = `<h1>${main.dataset.empty}</h1><p class="muted">${main.dataset.emptyWhy}</p>`;
        } else {
          main.className = 'page narrow';
          shell.classList.remove('rate-shell');
          main.innerHTML = state(main);
        }
      }
      for (const link of document.querySelectorAll('a[href]')) link.setAttribute('href', keep(link.getAttribute('href')));
      const back = new URLSearchParams(params);
      back.delete('for');
      back.delete('state');
      if (other) main.insertAdjacentHTML('beforebegin', `<div class="whose"><div class="alert" role="status"><span>You are answering for ${other}.</span><a class="quiet" href="accounts.html?${back}">Back to yours</a></div></div>`);
      if (offline) main.insertAdjacentHTML('afterbegin', `<div class="notices">${states.offline()}</div>`);
      document.addEventListener('click', (event) => event.target.closest('[data-reload]') && location.assign(keep(location.pathname)));
    },
    /** Opens and closes a <div class="sheet">, moving the focus in and back. */
    sheet(opener, sheet) {
      const close = () => {
        sheet.hidden = true;
        opener.focus();
      };
      opener.addEventListener('click', () => {
        sheet.hidden = false;
        sheet.querySelector('button').focus();
      });
      sheet.addEventListener('click', (event) => event.target.closest('[data-close]') && close());
      sheet.addEventListener('keydown', (event) => event.key === 'Escape' && close());
    },
  };
})();
