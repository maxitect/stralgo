// The Rate page (SPEC §8.3). One tap moves on at once; answers are saved behind it, in order, until each is stored.
(() => {
  // A second tap sooner than this was not meant: nobody has read the next title yet
  const MIN_GAP_MS = 350;
  const REFILL_BELOW = 12;
  const REQUEST_TIMEOUT_MS = 8000;
  const RETRY_LIMIT_MS = 15000;
  const STALE_MS = 5 * 60 * 1000;
  const LABELS = {
    favourite: 'Seen: all-time favourite',
    liked: 'Seen: liked it',
    disliked: 'Seen: didn’t like it',
    interested: 'Never seen: want to watch',
    not_interested: 'Never seen: don’t want to',
    skip: 'Skipped',
  };

  const initial = JSON.parse(document.getElementById('initial').textContent);
  const slug = initial.slug;
  const prefix = `rate:${slug}:`;
  const $ = (selector) => document.querySelector(selector);
  const make = (tag, text) => {
    const element = document.createElement(tag);
    if (text !== undefined) element.textContent = text;
    return element;
  };

  const lists = { discover: { queue: [] }, library: { queue: [] } };
  let current = 'discover';
  let stored = initial.answered;
  const answered = new Set();
  const undoable = [];
  // Kept on the phone until the server has them, so that a closed tab loses nothing
  const outbox = [];
  let sending = false;
  let failures = 0;
  let lost = false;
  const refused = [];
  let retry;
  // Times are the server's, so that a phone's wrong clock cannot put an answer out of order
  const offset = initial.now - Date.now();
  let lastAt = 0;

  try {
    for (const key of Object.keys(localStorage)) {
      if (key.startsWith(prefix)) outbox.push({ ...JSON.parse(localStorage.getItem(key)), key });
    }
    outbox.sort((a, b) => a.at - b.at);
    for (const { title, opinion } of outbox) {
      if (opinion) answered.add(title);
      else answered.delete(title);
    }
    lastAt = outbox.at(-1)?.at ?? 0;
  } catch {
    // Without storage, answers are held in memory alone
  }

  async function request(path, options) {
    const abort = new AbortController();
    const timer = setTimeout(() => abort.abort(), REQUEST_TIMEOUT_MS);
    try {
      const response = await fetch(path, { ...options, signal: abort.signal });
      if (!response.ok) throw Object.assign(new Error('Request failed'), { status: response.status });
      return await response.json();
    } finally {
      clearTimeout(timer);
    }
  }

  function renderStatus() {
    const count = outbox.length;
    const answers = count === 1 ? '1 answer' : `${count} answers`;
    const status = $('#status');
    let text = '';
    if (lost && count) text = `This address no longer works. ${answers} not saved. Open the new address on this phone.`;
    else if (failures && count) text = `${answers} not saved yet. Trying again.`;
    else if (count > 5) text = `Saving ${answers}…`;
    if (refused.length) text += ` Could not save ${refused.join(', ')}. Answer again from a fresh page.`;
    status.hidden = !text;
    status.replaceChildren(make('span', text.trim()));
    if (failures && count) {
      const now = make('button', 'Retry now');
      now.type = 'button';
      now.onclick = () => pump();
      status.append(now);
    }
  }

  function renderCount() {
    $('#count').textContent = `${stored + outbox.reduce((sum, { delta }) => sum + delta, 0)} answered`;
  }

  function send({ id: title, name }, opinion, delta) {
    lastAt = Math.max(Date.now() + offset, lastAt + 1);
    const entry = { title, name, opinion, at: lastAt, delta, key: `${prefix}${lastAt}-${Math.random().toString(36).slice(2)}` };
    try {
      localStorage.setItem(entry.key, JSON.stringify(entry));
    } catch {
      // Held in memory
    }
    outbox.push(entry);
    renderCount();
    renderStatus();
    pump();
  }

  function forget() {
    const { key } = outbox.shift();
    try {
      localStorage.removeItem(key);
    } catch {
      // Sent again after a reload, which changes nothing
    }
  }

  async function pump() {
    if (sending) return;
    sending = true;
    clearTimeout(retry);
    while (outbox.length) {
      const { title, name, opinion, at } = outbox[0];
      try {
        const reply = await request(slug, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ title, opinion, at }),
          keepalive: true,
        });
        stored = reply.answered;
        forget();
        failures = 0;
        lost = false;
      } catch (error) {
        // The server will never take this one, so it must not hold up the rest
        if (error.status === 400) {
          refused.push(name);
          answered.delete(title);
          forget();
          continue;
        }
        lost = error.status === 404;
        failures += 1;
        retry = setTimeout(pump, Math.min(1000 * 2 ** (failures - 1), RETRY_LIMIT_MS));
        break;
      } finally {
        renderCount();
        renderStatus();
      }
    }
    sending = false;
  }

  function prepare(card) {
    const image = new Image();
    image.referrerPolicy = 'no-referrer';
    image.alt = '';
    image.onerror = () => image.replaceWith(make('p', 'No poster'));
    image.src = card.poster;
    return { ...card, image };
  }

  function add(name, cards) {
    const { queue } = lists[name];
    const queued = new Set(queue.map(({ id }) => id));
    const fresh = cards.filter(({ id }) => !answered.has(id) && !queued.has(id));
    queue.push(...fresh.map(prepare));
    return fresh.length;
  }

  async function refill(name) {
    const list = lists[name];
    if (list.loading || list.end || list.queue.length >= REFILL_BELOW) return;
    list.loading = true;
    // The last word on each title, so that one whose answer is being undone is not held back
    const unsaved = new Map(outbox.map(({ title, opinion }) => [title, opinion]));
    const held = [...list.queue.map(({ id }) => id), ...[...unsaved].filter(([, opinion]) => opinion).map(([title]) => title)];
    try {
      const reply = await request(`${slug}/questions?list=${name}&held=${[...new Set(held)].join()}`);
      if (!outbox.length) stored = reply.answered;
      list.end = !add(name, reply.questions);
      list.failures = 0;
      list.loading = false;
      renderCount();
      if (name === current) show();
      else refill(name);
    } catch (error) {
      list.failures = (list.failures ?? 0) + 1;
      lost ||= error.status === 404;
      setTimeout(() => {
        list.loading = false;
        refill(name);
      }, Math.min(1000 * 2 ** (list.failures - 1), RETRY_LIMIT_MS));
      if (name === current) show();
    }
  }

  let shown;
  function show() {
    const list = lists[current];
    const card = list.queue[0];
    $('#undo').disabled = !undoable.length;
    for (const button of document.querySelectorAll('[data-opinion]')) {
      const unseen = button.dataset.opinion === 'interested' || button.dataset.opinion === 'not_interested';
      button.disabled = !card || (card.played && unseen);
    }
    if (!card) {
      shown = undefined;
      $('#poster').replaceChildren();
      $('#name').textContent = list.end ? 'No more questions here' : list.failures ? 'Can’t reach the server' : 'Loading…';
      $('#meta').textContent = list.end ? 'Come back later for more.' : list.failures ? 'Trying again.' : ' ';
      return;
    }
    if (shown === card) return;
    shown = card;
    $('#poster').replaceChildren(card.image);
    $('#name').textContent = card.name;
    const kind = card.type === 'series' ? 'Series' : 'Film';
    $('#meta').textContent = [kind, card.year, card.genres.join(', ')].filter(Boolean).join(' · ');
  }

  function answer(opinion) {
    const card = lists[current].queue.shift();
    answered.add(card.id);
    undoable.push({ card, list: current });
    send(card, opinion, 1);
    show();
    refill(current);
  }

  function undo() {
    const { card, list } = undoable.pop();
    answered.delete(card.id);
    lists[list].queue.unshift(card);
    send(card, null, -1);
    choose(list);
  }

  function choose(name) {
    current = name;
    for (const button of document.querySelectorAll('[data-list]')) {
      button.setAttribute('aria-pressed', String(button.dataset.list === name));
    }
    show();
    refill(name);
  }

  // An answer belongs to the title on screen when the finger went down
  let lastTap = -Infinity;
  const tapped = (button, act) => {
    // Kept until the next finger: with two on one button, the second click must not pass unchecked
    let down;
    button.addEventListener('pointerdown', () => (down = shown?.id ?? null));
    button.addEventListener('click', (event) => {
      // `detail` is 0 for a key press, which has no finger
      if (event.detail && down !== undefined && down !== (shown?.id ?? null)) return;
      if (event.timeStamp - lastTap < MIN_GAP_MS) return;
      lastTap = event.timeStamp;
      act();
    });
  };
  for (const button of document.querySelectorAll('[data-opinion]')) {
    tapped(button, () => lists[current].queue.length && answer(button.dataset.opinion));
  }
  tapped($('#undo'), () => undoable.length && undo());
  for (const button of document.querySelectorAll('[data-list]')) {
    button.addEventListener('click', () => choose(button.dataset.list));
  }

  function row(card) {
    const item = make('li');
    const about = make('span');
    about.append(make('strong', card.name), ` ${[card.year, card.type === 'series' ? 'Series' : 'Film'].filter(Boolean).join(' · ')}`);
    const select = make('select');
    select.setAttribute('aria-label', card.name);
    const unseen = ['interested', 'not_interested'];
    for (const [value, label] of Object.entries(LABELS)) {
      if (card.played && unseen.includes(value) && value !== card.opinion) continue;
      const option = make('option', label);
      option.value = value;
      select.append(option);
    }
    select.value = card.opinion;
    select.onchange = () => send(card, select.value, 0);
    item.append(about, select);
    return item;
  }

  async function openHistory() {
    const history = $('#history');
    const list = history.querySelector('ul');
    history.hidden = false;
    list.replaceChildren(make('li', 'Loading…'));
    // An answer can be saved while the list is on its way, after the server read it
    const before = [...outbox];
    try {
      const cards = await request(`${slug}/answers`);
      // What was not saved then, or is not now, is newer than what the server sent
      const unsaved = new Map([...before, ...outbox].map(({ title, opinion }) => [title, opinion]));
      const rows = cards
        .map((card) => ({ ...card, opinion: unsaved.has(card.id) ? unsaved.get(card.id) : card.opinion }))
        .filter(({ opinion }) => opinion);
      list.replaceChildren(...(rows.length ? rows.map(row) : [make('li', 'No answers yet.')]));
    } catch {
      list.replaceChildren(make('li', 'Can’t load your answers. Close this and try again.'));
    }
  }
  $('#open-history').addEventListener('click', openHistory);
  $('#close-history').addEventListener('click', () => ($('#history').hidden = true));

  // A page left open goes stale: another phone may have answered. The title on screen stays
  let hiddenAt;
  function refresh() {
    for (const [name, list] of Object.entries(lists)) {
      list.queue.length = Math.min(list.queue.length, 1);
      list.end = false;
      if (name === current) refill(name);
    }
    show();
  }
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') hiddenAt = Date.now();
    else {
      pump();
      if (hiddenAt && Date.now() - hiddenAt > STALE_MS) refresh();
    }
  });
  addEventListener('online', () => pump());
  addEventListener('beforeunload', (event) => {
    if (outbox.length) event.preventDefault();
  });

  add('discover', initial.questions);
  renderCount();
  renderStatus();
  choose('discover');
  refill('library');
  pump();
})();
