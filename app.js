/* global parseLine, pickEpisodes, matchTitle, hasStrayWords, buildImport */
/* global el, play, appear, shake, swapText, glide, onSight, trackMouse, dissolve, confetti, toast */
const CINEMETA = 'https://v3-cinemeta.strem.io';
const OFFLINE = "Couldn't reach the show database. Check your connection and try again.";

const $ = (id) => document.getElementById(id);
const responses = new Map();
let rows = [];
let lastRun = 0;
let stale = false; // the notes changed after the last lookup

function getJson(url) {
  if (!responses.has(url)) {
    const request = fetch(url).then((r) => {
      if (!r.ok) throw new Error(`${r.status} ${url}`);
      return r.json();
    });
    request.catch(() => responses.delete(url)); // a failed request can be tried again
    responses.set(url, request);
  }
  return responses.get(url);
}

async function readRow(line) {
  const row = { line, parsed: parseLine(line), candidates: [], choice: -1 };
  if (row.parsed.error) return { ...row, error: row.parsed.error };
  try {
    const query = encodeURIComponent(row.parsed.title);
    const types = row.parsed.ranges ? ['series'] : ['series', 'movie']; // a line with episodes is always a show
    const found = await Promise.all(types.map((t) => getJson(`${CINEMETA}/catalog/${t}/top/search=${query}.json`)));
    row.candidates = found.flatMap((list) => list.metas ?? []);
  } catch {
    return { ...row, error: OFFLINE };
  }
  const { exact, mixed } = matchTitle(row.parsed, row.candidates);
  if (!exact.length && hasStrayWords(row.parsed.title)) {
    return { ...row, candidates: [], error: `Nothing is called "${row.parsed.title}". Write the seasons like "S1, S2 until E6".` };
  }
  row.candidates = [...exact, ...row.candidates.filter((c) => !exact.includes(c))];
  row.choice = exact.length && !mixed ? 0 : -1;
  row.mixed = mixed;
  row.ambiguous = exact.length !== 1; // same-named shows such as The Office get a choice too
  await loadEpisodes(row);
  return row;
}

async function loadEpisodes(row) {
  const { choice } = row;
  const show = row.candidates[choice];
  row.error = 'Loading the episodes'; // keeps the old show out of the file meanwhile
  let result;
  if (!row.candidates.length) {
    result = { error: `Nothing found for "${row.parsed.title}".` };
  } else if (!show) {
    result = { error: row.mixed
      ? `"${row.parsed.title}" is both a show and a movie. Pick the one you watched.`
      : `No exact match for "${row.parsed.title}". Pick it from the list or fix the line.` };
  } else if (show.type === 'movie') {
    result = { isMovie: true };
  } else {
    try {
      const { meta } = await getJson(`${CINEMETA}/meta/series/${show.id}.json`);
      const episodes = (meta?.videos ?? []).map((v) => ({ season: v.season, episode: v.episode, released: v.released }));
      result = { episodes, ...pickEpisodes(row.parsed.ranges, episodes) };
    } catch {
      result = { error: OFFLINE };
    }
  }
  if (row.choice !== choice) return; // another show was picked while this one loaded
  Object.assign(row, { episodes: [], picked: [], isMovie: false, error: null }, result);
}

function renderRow(row) {
  const body = el('div');
  const item = el('li');
  item.dataset.key = row.line;
  if (row.ambiguous && row.candidates.length) {
    const select = el('select', { ariaLabel: `Title for "${row.line}"` },
      ...(row.choice === -1 ? [el('option', { value: -1, textContent: 'Pick one' })] : []),
      ...row.candidates.map((c, i) => el('option', { value: i, textContent: `${c.name} (${c.releaseInfo ?? 'no year'} ${c.type === 'movie' ? 'movie' : 'show'})` })));
    select.value = row.choice;
    select.addEventListener('change', async () => {
      row.choice = Number(select.value);
      const loading = loadEpisodes(row);
      updateTotal();
      await loading;
      glide($('results'), () => {
        fillRow(body, row);
        updateTotal();
      });
      settle(item);
    });
    item.append(body, select);
  } else {
    item.append(body);
  }
  fillRow(body, row);
  return item;
}

function fillRow(body, row) {
  const show = row.candidates[row.choice];
  const heading = show
    ? el('h3', {}, show.name, ' ', el('span', { className: 'year', textContent: show.releaseInfo ?? '' }))
    : el('h3', { textContent: row.line });
  body.replaceChildren(heading);
  if (row.error) {
    body.append(el('p', { className: 'problem', textContent: row.error }));
    return;
  }
  if (row.isMovie) body.append(el('p', { className: 'movie', textContent: 'Movie' }));
  const picked = new Set(row.picked.map((e) => `${e.season}:${e.episode}`));
  for (const season of new Set(row.picked.map((e) => e.season))) {
    const all = row.episodes.filter((e) => e.season === season).sort((a, b) => a.episode - b.episode);
    const isOn = (e) => picked.has(`${season}:${e.episode}`);
    const ticks = el('span', { className: 'ticks', ariaHidden: 'true' },
      ...all.map((e) => el('i', { className: isOn(e) ? 'on' : '' })));
    body.append(el('p', { className: 'season' },
      el('b', { textContent: `S${season}` }), ticks,
      el('small', { textContent: `${all.filter(isOn).length} of ${all.length} episodes` })));
  }
}

/** Fills the episode blocks one after another and shakes a message about a line that was left out. */
function settle(item, delay = 0) {
  item.querySelectorAll('.on').forEach((tick, i, { length }) => play(tick,
    [{ clipPath: 'inset(100% 0 0)' }, { clipPath: 'inset(0)' }],
    { pseudoElement: '::before', delay: delay + i * Math.min(22, 420 / length), duration: 160, fill: 'backwards' }));
  item.querySelectorAll('.problem').forEach((problem) => shake(problem, delay + 120));
}

function skeletonRow(line) {
  const item = el('li', { className: 'skeleton', ariaHidden: 'true' }, el('i'), el('i'), el('i'));
  item.dataset.key = line;
  return item;
}

function showResults() {
  $('help').hidden = true;
  $('results').hidden = false;
  if (matchMedia('(max-width: 59.99rem)').matches) $('results').scrollIntoView();
}

/** Rows that are already there stay until the answer comes and new lines get a skeleton. */
function startWaiting(lines) {
  document.body.classList.add('looking');
  swapText($('lookup-text'), 'Looking them up');
  swapText($('total'), 'Looking them up');
  glide($('results'), () => {
    const old = new Map([...$('shows').querySelectorAll('li:not([inert])')].map((item) => [item.dataset.key, item]));
    $('shows').replaceChildren(...lines.map((line) => old.get(line) ?? skeletonRow(line)));
  });
  showResults();
}

function stopWaiting() {
  document.body.classList.remove('looking');
  swapText($('lookup-text'), 'Look them up');
}

const readyItems = () => rows.filter((r) => !r.error)
  .map((r) => ({ imdbId: r.candidates[r.choice].id, isMovie: r.isMovie, picked: r.picked }));

const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`;

function updateTotal() {
  if (stale) return;
  const entries = buildImport(readyItems());
  const episodes = entries.filter((e) => e.type === 'episode');
  const movies = entries.length - episodes.length;
  const parts = [];
  if (episodes.length) parts.push(`${plural(episodes.length, 'episode')} from ${plural(new Set(episodes.map((e) => e.imdb_id)).size, 'show')}`);
  if (movies) parts.push(plural(movies, 'movie'));
  const problems = rows.filter((r) => r.error).length;
  swapText($('total'), (parts.join(' and ') || 'Nothing to import yet')
    + (problems ? `. ${plural(problems, 'line')} left out.` : ''));
  $('download').disabled = !entries.length;
  $('finish').hidden = !entries.length;
}

$('form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const run = ++lastRun;
  const lines = $('notes').value.split('\n').map((l) => l.trim()).filter(Boolean);
  // titles that were looked up before are ready sooner than this
  const waiting = setTimeout(() => run === lastRun && startWaiting(lines), 80);
  const found = await Promise.all(lines.map(readRow));
  clearTimeout(waiting);
  if (run !== lastRun) return; // the list changed or was sent again meanwhile
  stopWaiting();
  rows = found;
  stale = false;
  const fresh = glide($('results'), () => {
    $('shows').replaceChildren(...rows.map(renderRow));
    showResults();
    updateTotal();
  });
  fresh.forEach((item, i) => {
    const delay = Math.min(i * 25, 150);
    appear(item, delay);
    settle(item, delay);
  });
});

$('notes').addEventListener('input', () => {
  lastRun++;
  stopWaiting();
  if ($('results').hidden) return;
  if (!rows.length) { // the first lookup was interrupted
    $('results').hidden = true;
    $('help').hidden = false;
    return;
  }
  $('shows').querySelectorAll('.skeleton').forEach((item) => item.remove());
  stale = true;
  $('download').disabled = true;
  swapText($('total'), 'The list changed so look it up again');
});

$('notes').addEventListener('invalid', () => shake($('form')));
$('clear').addEventListener('click', () => dissolve($('notes')));

let doneTimer;
$('download').addEventListener('click', () => {
  const file = new Blob([JSON.stringify(buildImport(readyItems()), null, 1)], { type: 'application/json' });
  const url = URL.createObjectURL(file);
  el('a', { href: url, download: 'trakt-import.json' }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
  $('download').classList.add('done');
  clearTimeout(doneTimer);
  doneTimer = setTimeout(() => $('download').classList.remove('done'), 3000);
  toast('Your download has started');
  confetti($('download'));
});

trackMouse($('form'));
trackMouse(document.querySelector('header'), document.documentElement);

// the examples get written on their lines and the wrong ones get struck out
onSight(document.querySelectorAll('#help dl > div'), (row, i) => {
  const [wrong, right] = row.children;
  const delay = 150 + i * 45;
  play(wrong, [{ clipPath: 'inset(0 100% 0 0)' }, { clipPath: 'inset(0)' }], { delay, duration: 350, fill: 'backwards' });
  appear(right, delay + 200);
  const strike = wrong.querySelector('s');
  if (strike) play(strike, [{ transform: 'scaleX(0)' }, { transform: 'none' }], { pseudoElement: '::after', delay: delay + 300, fill: 'backwards' });
});
