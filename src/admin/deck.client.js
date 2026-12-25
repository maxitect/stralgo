/* exported deck */
// The Rate and Tastes pages (SPEC §8.3). One tap moves on at once; answers are saved behind it, in order, until each
// is stored. A `title` here is whatever a card is about: its id on the page that shows it.
function deck({ storage, subject, field, labels, prepare, draw, unavailable, about }) {
  // A second tap sooner than this was not meant: nobody has read the next card yet
  const MIN_GAP_MS = 350;
  const REFILL_BELOW = 12;
  const REQUEST_TIMEOUT_MS = 8000;
  const RETRY_LIMIT_MS = 15000;
  const STALE_MS = 5 * 60 * 1000;

  const initial = JSON.parse(document.getElementById('initial').textContent);
  const slug = initial.slug;
  const prefix = `${storage}:${slug}:`;
  const $ = (selector) => document.querySelector(selector);
  const make = (tag, text) => {
    const element = document.createElement(tag);
    if (text !== undefined) element.textContent = text;
    return element;
  };

  const names = [...document.querySelectorAll('[data-list]')].map((button) => button.dataset.list);
  const lists = Object.fromEntries(names.map((name) => [name, { queue: [] }]));
  let current = names[0];
  let stored = initial.answered;
  const answered = new Set();
  const undoable = [];
  // Kept on the phone until the server has them, so that a closed tab loses nothing
  const outbox = [];
  let sending = false;
  let failures = 0;
  let lost = false;
  // 401: the session is over. 403: whoever signed in since is not this page's viewer. The answers wait
  let shutOut = 0;
  let unstored = false;
  let leaving = false;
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
    if (shutOut === 401) text = count ? `Signed out. Sign in to save ${answers}.` : 'Signed out. Sign in to go on.';
    else if (shutOut === 403) text = count ? `Not signed in as this viewer. ${answers} waiting.` : 'Not signed in as this viewer.';
    else if (lost && count) text = `This address no longer works. ${answers} not saved. Open the new address on this phone.`;
    else if (failures && count) text = `${answers} not saved yet. Trying again.`;
    else if (count > 5) text = `Saving ${answers}…`;
    if (refused.length) text += ` Could not save ${refused.join(', ')}. Answer again from a fresh page.`;
    status.hidden = !text;
    status.replaceChildren(make('span', text.trim()));
    if (shutOut) {
      const signIn = make('button', 'Sign in');
      signIn.type = 'button';
      signIn.onclick = () => {
        // The phone keeps the answers, so nothing is lost by leaving
        leaving = !unstored;
        location.assign(`/sign-in?${new URLSearchParams({ next: location.pathname })}`);
      };
      status.append(signIn);
    } else if (failures && count) {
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
      unstored = true;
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
          body: JSON.stringify({ [subject]: title, [field]: opinion, at }),
          keepalive: true,
        });
        stored = reply.answered;
        forget();
        failures = 0;
        lost = false;
        shutOut = 0;
      } catch (error) {
        // The server will never take this one, so it must not hold up the rest
        if (error.status === 400) {
          refused.push(name);
          answered.delete(title);
          forget();
          continue;
        }
        lost = error.status === 404;
        shutOut = error.status === 401 || error.status === 403 ? error.status : 0;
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
      shutOut = 0;
      renderCount();
      renderStatus();
      if (name === current) show();
      else refill(name);
    } catch (error) {
      list.failures = (list.failures ?? 0) + 1;
      lost ||= error.status === 404;
      if (error.status === 401 || error.status === 403) {
        shutOut = error.status;
        renderStatus();
      }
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
    for (const button of document.querySelectorAll('[data-answer]')) {
      button.disabled = !card || unavailable(card, button.dataset.answer);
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
    draw(card);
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
  for (const button of document.querySelectorAll('[data-answer]')) {
    tapped(button, () => lists[current].queue.length && answer(button.dataset.answer));
  }
  tapped($('#undo'), () => undoable.length && undo());
  for (const button of document.querySelectorAll('[data-list]')) {
    button.addEventListener('click', () => choose(button.dataset.list));
  }

  /** An answer given from a list, where the card may have none yet. */
  function set(card, opinion) {
    const delta = card.opinion ? 0 : 1;
    card.opinion = opinion;
    answered.add(card.id);
    for (const list of Object.values(lists)) list.queue = list.queue.filter(({ id }) => id !== card.id);
    send(card, opinion, delta);
    show();
    refill(current);
  }

  function row(card) {
    const item = make('li');
    const text = make('span');
    text.append(make('strong', card.name), ` ${about(card)}`);
    const select = make('select');
    select.setAttribute('aria-label', card.name);
    if (!card.opinion) {
      const none = make('option', 'Not asked yet');
      none.value = '';
      none.disabled = true;
      select.append(none);
    }
    for (const [value, label] of Object.entries(labels)) {
      if (value !== card.opinion && unavailable(card, value)) continue;
      const option = make('option', label);
      option.value = value;
      select.append(option);
    }
    select.value = card.opinion ?? '';
    select.onchange = () => set(card, select.value);
    item.append(text, select);
    return item;
  }

  /** Fills the list of an overlay with the cards of an address, each with its answer as it stands on this phone. */
  async function fill(sheet, path, { empty, failed, keep }) {
    const list = sheet.querySelector('ul');
    sheet.hidden = false;
    list.replaceChildren(make('li', 'Loading…'));
    // An answer can be saved while the list is on its way, after the server read it
    const before = [...outbox];
    try {
      const cards = await request(path);
      // What was not saved then, or is not now, is newer than what the server sent
      const unsaved = new Map([...before, ...outbox].map(({ title, opinion }) => [title, opinion]));
      const rows = cards
        .map((card) => ({ ...card, opinion: unsaved.has(card.id) ? unsaved.get(card.id) : card[field] }))
        .filter(keep);
      list.replaceChildren(...(rows.length ? rows.map(row) : [make('li', empty)]));
    } catch {
      list.replaceChildren(make('li', failed));
    }
  }
  const history = $('#history');
  $('#open-history').addEventListener('click', () =>
    fill(history, `${slug}/answers`, {
      empty: 'No answers yet.',
      failed: 'Can’t load your answers. Close this and try again.',
      keep: ({ opinion }) => opinion,
    }),
  );
  $('#close-history').addEventListener('click', () => (history.hidden = true));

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
    if (outbox.length && !leaving) event.preventDefault();
  });

  add(names[0], initial.questions);
  renderCount();
  renderStatus();
  choose(names[0]);
  names.slice(1).forEach(refill);
  pump();
  return { fill, slug };
}
