/* global parseLine, pickEpisodes, matchTitle, hasStrayWords, buildImport */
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

function el(tag, props = {}, ...children) {
  const node = Object.assign(document.createElement(tag), props);
  node.append(...children);
  return node;
}

function renderRow(row) {
  const body = el('div');
  const item = el('li');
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
      fillRow(body, row);
      updateTotal();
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
  $('total').textContent = (parts.join(' and ') || 'Nothing to import yet')
    + (problems ? `. ${plural(problems, 'line')} left out.` : '');
  $('download').disabled = !entries.length;
  $('finish').hidden = !entries.length;
}

$('form').addEventListener('submit', async (event) => {
  event.preventDefault();
  const run = ++lastRun;
  const button = event.target.querySelector('button');
  button.textContent = 'Looking them up';
  const lines = $('notes').value.split('\n').map((l) => l.trim()).filter(Boolean);
  const found = await Promise.all(lines.map(readRow));
  if (run !== lastRun) return; // the list changed or was sent again meanwhile
  button.textContent = 'Look them up';
  rows = found;
  stale = false;
  $('shows').replaceChildren(...rows.map(renderRow));
  $('help').hidden = true;
  $('results').hidden = false;
  updateTotal();
  if (matchMedia('(max-width: 59.99rem)').matches) $('results').scrollIntoView();
});

$('notes').addEventListener('input', () => {
  lastRun++;
  $('form').querySelector('button').textContent = 'Look them up';
  if ($('results').hidden) return;
  stale = true;
  $('download').disabled = true;
  $('total').textContent = 'The list changed so look it up again';
});

$('download').addEventListener('click', () => {
  const file = new Blob([JSON.stringify(buildImport(readyItems()), null, 1)], { type: 'application/json' });
  const url = URL.createObjectURL(file);
  el('a', { href: url, download: 'trakt-import.json' }).click();
  setTimeout(() => URL.revokeObjectURL(url), 10000);
});
