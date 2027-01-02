/* global document, location, URLSearchParams, matchMedia */
// The system admin's pages (T154), all in one file: ?page=overview|households|results|jobs|backups|settings,
// state=well|failed|new, layout=a|b, theme=light|dark, menu (the phone's menu open). The households are invented
(() => {
  const params = new URLSearchParams(location.search);
  const theme = params.get('theme') ?? (matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light');
  document.documentElement.classList.toggle('dark', theme === 'dark');
  const state = params.get('state') ?? 'failed';
  const page = params.get('page') ?? 'overview';
  const b = params.get('layout') === 'b';
  const failed = state === 'failed';
  const fresh = state === 'new';
  const to = (name) => {
    const next = new URLSearchParams(params);
    next.set('page', name);
    next.delete('menu');
    return `system.html?${next}`;
  };

  const paths = {
    overview: 'M12 14a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM13.4 10.6 17 7M4.9 19a10 10 0 1 1 14.2 0z',
    households: 'M3 21h18M5 21V9l7-5 7 5v12M10 21v-6h4v6',
    results: 'M4 4v16h16M8 16v-3M12 16V8M16 16v-5',
    jobs: 'M12 7v5l3 2M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0z',
    backups: 'M4 4h16v5H4zM6 9v11h12V9M10 13h4',
    settings: 'M4 7h10M18 7h2M4 17h2M10 17h10M16 9a2 2 0 1 0 0-4 2 2 0 0 0 0 4zM8 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4z',
    bad: 'M12 9v4M12 17h.01M10.3 4 2.6 17.5A2 2 0 0 0 4.300 20.500h15.400a2 2 0 0 0 1.700-3L13.700 4a2 2 0 0 0-3.400 0z',
    good: 'M8.500 12.500l2.500 2.500 5-5.500M21 12a9 9 0 1 1-18 0 9 9 0 0 1 18 0z',
    menu: 'M4 7h16M4 12h16M4 17h16',
    back: 'M15 6l-6 6 6 6',
    out: 'M5 12h14',
  };
  const ico = (name, kind = '') => `<svg class="ico ${kind}" viewBox="0 0 24 24" aria-hidden="true"><path d="${paths[name]}"/></svg>`;
  const says = (ok, text) => `<span class="says ${ok ? '' : 'bad'}">${ico(ok ? 'good' : 'bad')}<span>${text}</span></span>`;

  const households = [
    { name: 'Alex and Sam', spent: 1.52, limit: null, rows: '2 Jan 2027', ok: true },
    ...(fresh
      ? []
      : [
          { name: 'Harbour flat', spent: failed ? 25 : 15.53, limit: 25, rows: failed ? '1 Jan 2027' : '2 Jan 2027', ok: !failed },
          { name: 'Orchard Road', spent: 4.1, limit: 10, rows: '2 Jan 2027', ok: true },
          { name: 'The lighthouse', spent: 0, limit: 0, rows: '2 Jan 2027', ok: true },
        ]),
  ];
  const usd = (amount) => `$${amount.toFixed(2)}`;
  const total = households.reduce((sum, { spent }) => sum + spent, 0);

  const needs = failed
    ? [
        ['jobs', '“Fetch ratings” failed', 'On 1 January at 22:03. New titles have no IMDb rating until it works, and the rest goes on. It is tried again at 05:45.', 'Run it again', 'Fetch ratings failed'],
        ['households', 'Harbour flat: “Make the rows” failed', 'On 1 January. The household keeps its rows of the day before. It is tried again with its next daily run.', 'See the household', 'Make the rows failed'],
        ['households', 'Harbour flat is at its limit', 'All $25.00 of this month is spent. No weekly picks or dossiers start for it until 1 February. Everything else goes on.', 'Change the limit', 'at its limit of $25.00'],
        ['settings', 'ANTHROPIC_API_KEY is not set', 'The weekly picks, the dossiers and the categories cannot run without it. It is set on the server.', 'See the keys', 'a key is missing'],
        ['backups', 'The last backup is 9 days old', 'Of 24 December. If the disk fails now, everything since then is lost.', 'Back up', 'the last is 9 days old'],
      ]
    : fresh
      ? [['backups', 'There is no backup yet', 'The first is made on Sunday at 07:00. Until then, everything is lost if the disk fails.', 'Back up', 'there is none yet']]
      : [];
  const count = (name) => needs.filter(([at]) => at === name).length;

  const pages = [
    ['overview', 'Overview', ''],
    ['households', 'Households', fresh ? '1, none invited' : `4, ${usd(total)} this month`],
    ['results', 'What works', fresh ? 'No result yet' : '5 people, 2 ways tested'],
    ['jobs', 'Jobs', fresh ? 'None run yet' : 'Next at 05:45'],
    ['backups', 'Backups', failed ? 'Last 24 December' : fresh ? 'None yet' : 'Last 27 December'],
    ['settings', 'Settings', 'English (en-GB)'],
  ];
  const mark = (n) => (n ? `<span class="mark">${ico('bad')}${n}<span class="sr"> need${n === 1 ? 's' : ''} you</span></span>` : '');
  const nav = pages
    .map(
      ([id, name, line]) =>
        `<li><a class="to" href="${to(id)}"${id === page ? ' aria-current="page"' : ''}>${ico(id)}<span class="grow">${name}${b && line ? `<small>${line}</small>` : ''}</span>${id === 'overview' ? '' : mark(count(id))}</a></li>`,
    )
    .join('');
  const bar = b
    ? page === 'overview'
      ? '<span class="name">System</span><button class="quiet phone-only">Sign out</button>'
      : `<a class="back phone-only" href="${to('overview')}">${ico('back')}Overview</a><span class="name">System</span>`
    : `<span class="name">System</span><button class="menu-button" aria-expanded="${params.has('menu')}">${ico('menu')}Menu ${mark(needs.length)}</button>`;
  const side = `<header class="side"><div class="bar">${bar}</div><div class="body" ${params.has('menu') ? '' : 'data-shut'}>
    <nav aria-label="System"><ul>${nav}</ul></nav>
    <div class="who"><span class="muted">root</span><button class="quiet">Sign out</button></div></div></header>`;

  const head = (title, about, action = '') => `<div class="head"><div class="row"><h1>${title}</h1>${action}</div><p class="muted">${about}</p></div>`;
  const words = ['Nothing needs you', 'One thing needs you', 'Two things need you', 'Three things need you', 'Four things need you', 'Five things need you'];
  const stateLine = `<div class="state">${ico(needs.length ? 'bad' : 'good', needs.length ? 'bad-ink' : '')}<div class="head"><h1>${needs.length ? words[needs.length] : 'All is well'}</h1><p class="muted">${
    needs.length
      ? `The server itself is running.${needs.length > 1 ? ' The most pressing is first.' : ''}`
      : 'No job failed, no household is at its limit, every key in use is set, and the last backup is 6 days old.'
  }</p></div></div>`;

  const figures = `<section class="part" aria-labelledby="now"><h2 id="now">As it stands</h2><div class="sheet-of figs">
    <a href="${to('households')}"><span>Households</span><b>${households.length}</b><span>${fresh ? 'None invited' : '1 more invited'}</span></a>
    <a href="${to('households')}"><span>Spent in January</span><b>${usd(total)}</b><span>By all households</span></a>
    <a href="${to('backups')}"><span>Last backup</span><b>${failed ? '24 Dec' : fresh ? 'None yet' : '27 Dec'}</b><span>${failed ? '9 days ago' : fresh ? 'First on Sunday' : '6 days ago'}</span></a>
    <a href="${to('jobs')}"><span>Next job</span><b>05:45</b><span>Fetch ratings</span></a>
  </div></section>`;

  const overviewA = () => `${stateLine}
    ${needs.length ? `<ul class="sheet-of needs">${needs.map(([at, what, means, act]) => `<li><div><h2>${what}</h2><p>${means}</p></div><a class="btn" href="${to(at)}">${act}</a></li>`).join('')}</ul>` : ''}
    ${figures}`;

  const checks = [
    ['households', 'Households', `${households.length} here. ${usd(total)} spent in January.`, 'Every job worked, and nobody is at a limit.'],
    ['jobs', 'Jobs', 'Next: Fetch ratings at 05:45.', fresh ? 'None has run yet.' : 'All worked at their last run.'],
    ['backups', 'Backups', failed ? 'Last: 24 December, 412 MB.' : fresh ? 'First: Sunday at 07:00.' : 'Last: 27 December, 412 MB.', 'There is a copy of the last 8 days.'],
    ['settings', 'Keys', 'Read when the server starts.', 'Every key in use is set.'],
  ];
  const overviewB = () => `${stateLine}
    <div class="sheet-of"><table class="checks"><thead><tr><th scope="col">Part</th><th scope="col">State</th><th scope="col">As it stands</th></tr></thead><tbody>
    ${checks
      .map(([at, name, stands, fine]) => {
        const own = needs.filter(([where]) => where === at);
        return `<tr><th scope="row"><a href="${to(at)}">${name}</a></th><td>${
          own.length ? `<ul>${own.map(([, what, means]) => `<li>${says(false, what)}<p class="small">${means}</p></li>`).join('')}</ul>` : says(true, fine)
        }</td><td class="small">${stands}</td></tr>`;
      })
      .join('')}
    <tr><th scope="row"><a href="${to('results')}">What works</a></th><td>${fresh ? 'No result yet.' : 'Results of 5 people in 2 households.'}</td><td class="small">2 ways are offered to households.</td></tr>
    </tbody></table></div>`;

  const meter = ({ spent, limit }) =>
    limit === null
      ? `<span><b>${usd(spent)}</b>, with no limit</span>`
      : limit === 0
        ? `<span><b>${usd(spent)}</b>. Its limit is $0, so nothing paid runs</span>`
        : `<span><b>${usd(spent)}</b> of ${usd(limit)}</span>${spent >= limit ? `${says(false, 'At its limit until 1 February')}` : ''}<div class="meter ${spent >= limit ? 'full' : ''}" aria-hidden="true"><i style="width:${Math.min(100, (100 * spent) / limit)}%"></i></div>`;

  const jobRows = [
    ['Look up titles', 'Worked', '2 Jan'], ['Make the rows', 'Failed', '1 Jan'], ['Pick this week’s titles', 'Left out, over the limit', '28 Dec'], ['Read the watch history', 'Worked', '2 Jan'], ['Rewrite the dossiers', 'Worked', '30 Dec'],
  ];
  const pageHouseholds = () => `${head('Households', 'Who uses this server and what each costs. You see how a household’s jobs end and the day, and no title, name or answer of theirs.', '<button class="btn primary">Invite a household</button>')}
    <div class="sheet-of"><table><thead><tr><th scope="col">Household</th><th scope="col">Spent in January</th><th scope="col">Its jobs</th><th scope="col">Latest rows</th><th scope="col"><span class="sr">Actions</span></th></tr></thead><tbody>
    ${households
      .map(
        (one, at) => `<tr><th scope="row"><b>${one.name}</b>${at ? '' : '<br><span class="muted">The first, which has no limit and cannot be removed</span>'}</th>
        <td class="num" data-label="Spent in January">${meter(one)}</td>
        <td data-label="Its jobs">${one.ok ? says(true, 'All worked') : says(false, 'Make the rows failed, 1 Jan')}</td>
        <td data-label="Latest rows">${one.rows}</td>
        <td><button class="quiet" aria-expanded="${!one.ok}">${one.ok ? 'Open' : 'Close'}<span class="sr"> ${one.name}</span></button></td></tr>
        ${
          one.ok
            ? ''
            : `<tr class="open-row"><td colspan="5"><div class="forms"><div class="part"><h3>How each of its jobs last ended</h3><ul class="keys">${jobRows
                .map(([name, how, day]) => `<li><span>${name}</span><span class="${how === 'Failed' ? 'bad-ink' : ''}">${how}, ${day}</span></li>`)
                .join('')}</ul><p class="muted">They are the household’s own: its admin can run one again on <i>Is it working?</i></p></div>
              <div class="part"><h3>Its limit</h3><p class="small">The most that its weekly picks and dossiers may cost in a month. A higher limit holds at once: what was left out starts at its next turn.</p>
              <label class="field small">Dollars a month, 0 for nothing paid<input type="number" value="25"></label><button class="btn primary">Save the limit</button>
              <h3>Remove it</h3><p class="small">Deletes everything of theirs for good. Tell its people first: they can take a copy on their Settings.</p><button class="btn danger">Remove Harbour flat</button></div></div></td></tr>`
        }`,
      )
      .join('')}
    </tbody></table></div>
    <section class="part" aria-labelledby="open-links"><h2 id="open-links">Invited</h2>${
      fresh
        ? '<p>Nobody yet. An invitation is a link that you send. Whoever opens it first is the admin of a household of their own here, and you pay for its AI features up to the limit that you set.</p>'
        : '<div class="sheet-of"><table><thead><tr><th scope="col">Household</th><th scope="col">Country</th><th scope="col">Limit</th><th scope="col">The link works until</th><th scope="col"><span class="sr">Actions</span></th></tr></thead><tbody><tr><th scope="row"><b>The ferry house</b></th><td data-label="Country">FR</td><td data-label="Limit">$25.00 a month</td><td data-label="The link works until">7 Jan 2027, 18:20</td><td><button class="quiet">Take the invitation back</button></td></tr></tbody></table></div>'
    }</section>
    ${
      fresh
        ? ''
        : `<section class="part" aria-labelledby="months"><h2 id="months">Earlier months</h2><div class="sheet-of"><table class="num"><thead><tr><th scope="col">Household</th>${['December', 'November', 'October'].map((m) => `<th scope="col" class="right">${m}</th>`).join('')}</tr></thead><tbody>
      ${[['Alex and Sam', 6.4, 5.92, 6.1], ['Harbour flat', 22.18, 19.4, 0], ['Orchard Road', 7.02, 0, 0], ['All', 35.6, 25.32, 6.1]].map(([name, ...m]) => `<tr><th scope="row"><b>${name}</b></th>${m.map((x, i) => `<td class="right" data-label="${['December', 'November', 'October'][i]}">${usd(x)}</td>`).join('')}</tr>`).join('')}</tbody></table></div></section>`
    }`;

  // Points of a share; the axis is the same for every line of a table
  const MOST = 12;
  const x = (points) => 50 + (48 * points) / MOST;
  const axis = ([low, mid, high, verdict]) => {
    const kind = { better: 'better', worse: 'worse' }[verdict] ?? 'unclear';
    return `<svg class="axis" role="img" aria-label="${mid > 0 ? '+' : ''}${mid} points, between ${low} and ${high}: ${verdict}" viewBox="0 0 100 30" preserveAspectRatio="none"><line class="zero" x1="50" x2="50" y1="0" y2="30" vector-effect="non-scaling-stroke"/><line class="span ${kind}" x1="${x(low)}" x2="${x(high)}" y1="15" y2="15" vector-effect="non-scaling-stroke"/><line class="${kind}" x1="${x(mid)}" x2="${x(mid)}" y1="15" y2="15" vector-effect="non-scaling-stroke" stroke-width="11" stroke-linecap="round"/>${kind === 'unclear' ? `<line stroke="var(--card)" x1="${x(mid)}" x2="${x(mid)}" y1="15" y2="15" vector-effect="non-scaling-stroke" stroke-width="6" stroke-linecap="round"/>` : ''}</svg>`;
  };
  const measured = [
    ['Liked above disliked', 'Alex and Sam', 'Person 1', '61.2%', '65.5%', [1.1, 4.3, 7.4, 'better']],
    ['', 'Alex and Sam', 'Person 2', '58.1%', '57.4%', [-4.2, -0.7, 2.9, 'no clear difference']],
    ['', 'Orchard Road', 'Person 1', '63.4%', '59.8%', [-6.8, -3.6, -0.5, 'worse']],
    ['Next 5 watches found in the first 100', 'Alex and Sam', 'Person 1', '20.0%', '23.3%', [-3.1, 3.3, 9.8, 'no clear difference']],
    ['', 'Orchard Road', 'Person 1', '25.0%', '20.0%', [-11.4, -5, 1.6, 'no clear difference']],
  ];
  const strategy = (name, about, offered, results, unavailable) => `<section class="sheet-of"><div class="pad"><div class="head"><h2>${name}</h2><p class="muted">${about}</p></div>
    <div class="forms"><label class="switch"><input type="checkbox" ${offered ? 'checked' : ''}><span><b>Offer to households</b><br><span class="small">Each finds it under Experimental in its Settings. It changes no row. If you hide it, nobody is asked about its picks any more.</span></span></label>
    <div class="part"><button class="btn" ${unavailable ? 'disabled' : ''}>Test for everyone</button><span class="small">${unavailable ?? 'Tests it on the answers of each household that shares its results, one after another, when the server is free. It costs nothing.'}</span></div></div></div>
    ${
      results
        ? `<div class="pad"><h3>Tested on their answers</h3><p class="small">Alex and Sam, 30 Dec 2026: 520 and 340 answers. Orchard Road, 31 Dec 2026: 160 answers, and too few of 1 person.</p></div>
      <table class="num"><thead><tr><th scope="col">What was measured</th><th scope="col">Whose answers</th><th scope="col" class="right">Engine</th><th scope="col" class="right">${name}</th><th scope="col"><span class="ends"><span>Worse</span><span>Same</span><span>Better</span></span></th><th scope="col">In words</th></tr></thead><tbody>
      ${measured.map(([what, who, person, engine, its, at]) => `<tr><th scope="row"><b>${what}</b></th><td data-label="Whose answers">${who}, ${person.toLowerCase()}</td><td class="right" data-label="Engine">${engine}</td><td class="right" data-label="${name}">${its}</td><td style="min-width:13rem">${axis(at)}</td><td><b>${at[3][0].toUpperCase() + at[3].slice(1)}</b></td></tr>`).join('')}
      </tbody></table><div class="pad"><a class="quiet" href="#">The other 6 figures</a><a class="quiet" href="#">Of 1 earlier version</a></div>`
        : '<div class="pad"><p>No result yet. It begins once a household shares its results and you ask for a test.</p></div>'
    }</section>`;
  const pageResults = () => `${head('What works', 'Whether another way of recommending does better than the one in use, so that you can decide what households are offered.')}
    <dl class="terms small"><dt>Engine</dt><dd>What ranks the titles and makes every row today. Everything here is compared with it.</dd><dt>Learner</dt><dd>A model that learns from one person’s answers. Households can try one, and it changes no row.</dd><dt>The line and the bar</dt><dd>The line is the engine. The dot is the difference, and the bar is how far it could be chance, in 19 of 20 cases. A bar that crosses the line shows no clear difference.</dd></dl>
    ${fresh ? '<p>Nothing is measured yet. 1 household shares its results.</p>' : '<p>These are the answers of 5 people in 2 households, which is few: they say what to try next, and prove nothing.</p>'}
    ${strategy('The linear model', 'A small learner that finds which titles a person likes from their answers.', true, !fresh)}
    ${strategy('TabPFN', 'A pretrained learner. It needs far more of the server than the linear one.', false, false, 'The learner service does not answer on this server.')}`;

  const jobs = [
    ['Fetch ratings', 'Downloads the IMDb ratings.', '05:45'], ['Fetch genres', 'Downloads the IMDb genres.', '05:50'], ['Fetch narrower genres', 'Asks Wikidata and Wikipedia about the titles, some every day.', '05:52'],
    ['Sort titles into categories', 'A model says which concepts and universes a title is about.', '05:55'], ['Look for new releases', 'Adds new and popular titles, and those of the people you love.', 'Sunday 06:00'], ['Back up', 'Saves a copy of the database.', 'Sunday 07:00'],
    ['Tidy old searches', 'Drops searches over a day old.', '08:55'], ['Fill in older titles', 'Fetches what titles and people stored earlier lack, and reads a part of the people again.', '09:00'],
  ];
  const pageJobs = () => `${head('Jobs', 'The work that the server does once for all households, by the clock of the first. Jobs of one household are on <a href="' + to('households') + '">Households</a>.', `<a class="quiet" href="${to('settings')}">Change the times</a>`)}
    <div class="sheet-of"><table><thead><tr><th scope="col">Job</th><th scope="col">Last run</th><th scope="col">Next run</th><th scope="col"><span class="sr">Actions</span></th></tr></thead><tbody>
    ${jobs
      .map(([name, about, next], at) => {
        const broke = failed && !at;
        return `<tr><th scope="row"><b>${name}</b><br><span class="muted">${about}</span></th><td class="stamp" data-label="Last run">${fresh ? 'Not run yet' : broke ? `${says(false, 'Failed 1 Jan 2027, 22:03')}<span class="small">The scheduler’s log says why.</span>` : says(true, `Worked ${next.startsWith('Sun') ? (failed && name === 'Back up' ? '24 Dec 2026, 03:00' : '27 Dec 2026, 07:00') : '2 Jan 2027, ' + next}`)}</td><td class="num stamp" data-label="Next run">${next}</td><td>${broke ? '<button class="btn">Run again</button>' : ''}</td></tr>`;
      })
      .join('')}</tbody></table></div>
    <section class="part" aria-labelledby="tmdb"><h2 id="tmdb">Age of TMDB’s data</h2><p>${fresh ? 'Nothing has been read from TMDB yet.' : 'The oldest was read 3 Sep 2026, 121 days ago.'} TMDB’s terms let nothing be kept for more than six months. The jobs read a part again each day, so that none gets 150 days old.</p></section>`;

  const pageBackups = () => `${head('Backups', 'A copy of the whole database, made each Sunday at 07:00. The last 8 are kept on the server.')}
    <div class="sheet-of pad"><h2>${failed ? says(false, 'The last backup is 9 days old') : fresh ? says(false, 'There is no backup yet') : says(true, 'The last backup is 6 days old')}</h2>
      <p>${failed ? 'Made 24 Dec 2026, 03:00, 412 MB. One should be made every week.' : fresh ? 'The first is made on Sunday, 3 January, at 07:00.' : 'Made 27 Dec 2026, 07:00, 412 MB.'}</p>
      <button class="btn primary">Back up now</button><p class="small">It starts within a minute and takes a few minutes. The page shows when it is done.</p></div>
    ${fresh ? '' : `<section class="sheet-of pad"><h2>Download the last one</h2><p>Keep a copy away from the server too: a broken disk takes both. The file holds every household: what each watched and answered, its dossiers, accounts and sessions, which these pages do not show. Keep it somewhere safe, and send it to nobody.</p>
      <label class="field small">Your password, again<input type="password"></label><button class="btn">Download the backup</button></section>`}`;

  const set = (title, about, form) => `<section class="set"><div class="about"><h2>${title}</h2><p class="small muted">${about}</p></div><div class="form">${form}</div></section>`;
  const keys = [['TMDB_API_KEY', 'Titles, people and posters, from TMDB', 1], ['GEMINI_API_KEY', 'Comparing titles, and the search by description', 1], ['ANTHROPIC_API_KEY', 'Weekly picks, dossiers, and the categories where Claude sorts them', !failed, 1], ['TYPESAFE_API_KEY', 'The categories where Jev sorts them', 0], ['VAPID_PUBLIC_KEY', 'Notifications on a phone', 1], ['VAPID_PRIVATE_KEY', 'Notifications on a phone', 1]];
  const pageSettings = () => `${head('Settings', 'What holds for every household. Each household’s admin has the rest in the household’s own Settings.')}
    <div class="sheet-of">
    ${set('Keys', 'What the server signs in with at other services. They are set in deploy/.env on the server and read when it starts. No page shows one.', `<ul class="keys">${keys.map(([name, use, is, needed]) => `<li><span><b>${name}</b><br><span class="small muted">${use}</span></span><span>${is ? says(true, 'Set') : needed ? says(false, 'Missing') : 'Not set, not in use'}</span></li>`).join('')}</ul>`)}
    ${set('Language', 'Titles are stored once, in this language, for every household. Those looked up from now on come in it, and those stored keep theirs.', '<label class="field small">Language, such as en-GB<input type="text" value="en-GB"></label><button class="btn primary">Save the language</button>')}
    ${set('Categories', 'A model says which genres, themes and universes each new title belongs to. Without it, rules decide. A choice holds from the next run and starts none.', `<div class="switch"><button class="btn primary" role="switch" aria-checked="true">On</button><span class="small">$1.84 spent this month. Last run worked 2 Jan 2027, 05:55. Next 3 Jan, 05:55.</span></div>
      <label class="choice on"><input type="radio" name="p" checked><span><b>Claude API</b><br><span class="small">A Claude model, with a reason for each category. About $2.60 for 1,000 titles in the first run, and $5.20 for new ones. Billed to the key.</span></span></label>
      <label class="choice"><input type="radio" name="p"><span><b>Claude Code</b><br><span class="small">The same model and reasons, for new titles only. Runs on the server, on the plan it is signed in with. Nothing is billed to the key.</span></span></label>
      <label class="choice"><input type="radio" name="p" disabled><span><b>Jev</b><br><span class="small">Faster, with a probability and no reason. About $0.36 for 1,000 titles. Cannot be chosen: TYPESAFE_API_KEY is not set in deploy/.env.</span></span></label>`)}
    ${set('Limits of the categories', 'The most that sorting may cost, for all households together. At the limit it stops, and goes on next month. Holds from the next run.', '<div class="times"><label>Dollars a run<input type="number" value="5"></label><label>Dollars a month<input type="number" value="10"></label></div><button class="btn primary">Save the limits</button>')}
    ${set('Times of the jobs', 'By the clock of the first household. The scheduler takes a new time within a minute. One that has passed today waits for its next turn.', `<div class="times">${jobs.map(([name, , at]) => `<label>${name}${at.startsWith('Sun') ? ' (Sundays)' : ''}<input type="time" value="${at.slice(-5)}"></label>`).join('')}</div><button class="btn primary">Save the times</button>`)}
    </div>`;

  const body = { overview: b ? overviewB : overviewA, households: pageHouseholds, results: pageResults, jobs: pageJobs, backups: pageBackups, settings: pageSettings }[page]();
  document.body.innerHTML = `<div class="sys ${b ? 'b' : ''}">${side}<main>${body}</main></div>`;
  document.querySelector('.menu-button')?.addEventListener('click', (event) => {
    const shut = document.querySelector('.side .body').toggleAttribute('data-shut');
    event.currentTarget.setAttribute('aria-expanded', String(!shut));
  });
})();
